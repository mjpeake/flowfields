import Config from "./config";
import { vec2 } from "gl-matrix";
import { GetCellSize, GetNoise, SetDirection } from "./noise";
import { retintHistory } from "./historyPalette";
import TraceFlow, { FlowPath } from "./flow";
import Draw, { DrawOptions, FlowController } from "./draw";

export type ContinuousStyle = "streams" | "silk" | "ink" | "advection";

interface Particle {
    position: vec2;
    direction: vec2;
    layer: number;
    speed: number;
    remaining: number;
}

interface Strand {
    path: FlowPath;
    layer: number;
    start: number;
    travel: number;
    tail: number;
}

// Trace equally spaced points from the native path, including interpolated
// moving heads and tails rather than a moving mask over a finished raster.
function strokeRange(
    ctx: CanvasRenderingContext2D, path: FlowPath, from: number, to: number,
    opacity: number, config: Config, stride = 1, cap: CanvasLineCap = "round"
) {
    const points = path.points;
    const length = points.length / 2 - 1;
    from = Math.max(0, Math.min(length, from));
    to = Math.max(0, Math.min(length, to));
    if (to <= from || opacity <= 0) return;
    const start = Math.floor(from), end = Math.floor(to);
    const firstFraction = from - start;
    const x = (n: number) => points[2 * n];
    const y = (n: number) => points[2 * n + 1];
    ctx.lineCap = cap;
    ctx.lineJoin = "round";
    ctx.lineWidth = config.flowWidth;
    ctx.strokeStyle = path.color;
    ctx.globalAlpha = config.flowIntensity * opacity;
    ctx.beginPath();
    ctx.moveTo(x(start) + (x(start + 1) - x(start)) * firstFraction,
        y(start) + (y(start + 1) - y(start)) * firstFraction);
    for (let n = start + 1; n <= end; n += stride) ctx.lineTo(x(n), y(n));
    if (end > start && (end - start - 1) % stride) ctx.lineTo(x(end), y(end));
    const finalFraction = to - end;
    if (finalFraction > 0 && end < length) {
        ctx.lineTo(x(end) + (x(end + 1) - x(end)) * finalFraction,
            y(end) + (y(end + 1) - y(end)) * finalFraction);
    }
    ctx.stroke();
}

export default function ContinuousDraw(
    canvas: HTMLCanvasElement, config: Config, options: DrawOptions, style: ContinuousStyle
): FlowController | undefined {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (options.reducedMotion ?? media.matches) {
        // Generate one native finished composition with no animated motion.
        const still = new Config({
            ...config,
            drawDuration: 0,
        });
        return Draw(canvas, still, { ...options, reducedMotion: true });
    }

    let strands: Strand[] = [];
    let particles: Particle[] = [];
    let cellSize = 1;
    let nextDecay = 0;
    const decayInterval = .5;
    let retiring: Strand[] = [];
    let retirementCapacity = 0;
    let elapsed = 0;
    let raf = 0;
    let last: number | undefined;
    let lastPaint = -Infinity;
    let lastPaintElapsed = 0;
    let paused = options.paused ?? false;
    let destroyed = false;
    let targetCount = 0;
    let shortEdge = 1;
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    // Tune opt-in motion independently of the standalone progressive mode.
    // Bound both controls so invalid settings cannot exhaust the frame budget.
    const bounded = (value: number | undefined, fallback: number, min: number, max: number) =>
        value !== undefined && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
    const speedScale = bounded(options.continuousSpeed, 1, .25, 2);
    const densityScale = bounded(options.continuousDensity, 1, .5, 4);
    const warmup = bounded(options.continuousWarmup, style === "advection" ? .45 : 0, 0, 1);
    const tailScale = bounded(options.continuousTailScale, 1, .5, 2.5);
    const evolution = bounded(options.continuousEvolution, style === "advection" ? .035 : .45, 0, 1);
    const turns = bounded(options.continuousTurns, style === "advection" ? 1.65 : 2.15, .5, 3);
    const persistence = style === "advection" ? bounded(options.continuousPersistence, 12, 1, 20) : style === "streams" ? bounded(options.continuousPersistence, 0, 0, 20) : 0;
    // Hosts with a matching CSS artwork background can draw the exact same
    // transparent history directly into the output canvas, avoiding a full
    // backing buffer and its clear/fill/composite on every frame.
    const direct = style === "advection" && options.continuousDirectCanvas === true;
    const persistentCanvas = persistence > 0 ? (direct ? canvas : document.createElement("canvas")) : undefined;
    const persistentContext = direct ? ctx : persistentCanvas?.getContext("2d");
    const overlapBirths = style === "streams" && densityScale >= 2;
    const replacementTailFraction = .30;

    function resetParticle(particle: Particle, width: number, height: number) {
        // Keep the same random draw order and Float32 coordinate rounding.
        vec2.set(particle.position, Math.random() * width, Math.random() * height);
        particle.speed = shortEdge * .105 * speedScale * (.85 + .30 * Math.random());
        particle.remaining = 9 + 13 * Math.random();
    }

    function spawnParticle(layer: number): Particle {
        const particle = { position: vec2.create(), direction: vec2.create(), layer, speed: 0, remaining: 0 };
        resetParticle(particle, canvas.width, canvas.height);
        return particle;
    }

    function advectFrame(previous: number, time: number) {
        if (!persistentContext) return;
        const dt = Math.max(0, time - previous);
        if (!dt) return;
        // Decay at a modest fixed interval so alpha survives 8-bit quantisation.
        if (time >= nextDecay) {
            const periods = Math.floor((time - nextDecay) / decayInterval) + 1;
            // Multiplicatively retain history alpha without repeatedly
            // blending the palette background into individual trace colors.
            persistentContext.globalCompositeOperation = "destination-in";
            persistentContext.globalAlpha = Math.exp(-periods * decayInterval / persistence);
            persistentContext.fillStyle = "#000000";
            persistentContext.fillRect(0, 0, canvas.width, canvas.height);
            persistentContext.globalCompositeOperation = "source-over";
            nextDecay += periods * decayInterval;
        }
        persistentContext.lineWidth = config.flowWidth;
        persistentContext.globalAlpha = config.flowIntensity;
        const colors = Array.isArray(config.color) ? config.color : [config.color];
        const width = canvas.width, height = canvas.height;
        let lastColor: string | undefined;
        for (let i = 0; i < particles.length; i++) {
            const p = particles[i];
            const duration = Math.min(dt, p.remaining);
            const steps = Math.max(1, Math.ceil(duration * p.speed));
            const step = duration * p.speed / steps;
            const layer = p.layer * config.layerStep;
            const color = colors[p.layer % colors.length];
            if (lastColor !== color) {
                persistentContext.strokeStyle = color;
                lastColor = color;
            }
            persistentContext.beginPath();
            persistentContext.moveTo(p.position[0], p.position[1]);
            for (let n = 0; n < steps; n++) {
                const z = layer + (previous + duration * n / steps) * evolution;
                SetDirection(p.direction, GetNoise(config, p.position, cellSize, z), turns);
                vec2.scaleAndAdd(p.position, p.position, p.direction, step);
                persistentContext.lineTo(p.position[0], p.position[1]);
            }
            persistentContext.stroke();
            p.remaining -= duration;
            if (p.remaining <= 0 || p.position[0] < -4 || p.position[0] > width + 4 ||
                p.position[1] < -4 || p.position[1] > height + 4) {
                resetParticle(p, width, height);
            }
        }
        persistentContext.globalAlpha = 1;
    }

    function spawn(layer: number, start: number): Strand {
        // Preserve the native Perlin vector field and path integrator. Reject
        // only very short edge-clipped traces to keep births visually legible.
        // New particles sample a gradually changing z slice; living strands
        // preserve their existing trajectories and naturally dissolve before
        // being replaced in the evolving field.
        const offset = elapsed * evolution;
        let path = TraceFlow(config, canvas, layer, offset, turns);
        for (let attempt = 0; attempt < 3 && path.points.length / 2 < shortEdge * .14; attempt++) {
            path = TraceFlow(config, canvas, layer, offset, turns);
        }
        const length = path.points.length / 2 - 1;
        const velocity = shortEdge * (style === "silk" ? .14 : .105) * (.85 + Math.random() * .30) * speedScale;
        const travel = Math.max(.85, length / velocity);
        // Streams have a motion-defined trailing window. Silk paths build and
        // dissolve gently as whole strands, overlapping new births.
        const tail = (style === "silk" ? 3.5 + Math.random() * 2.5 : 5.2 + Math.random() * 3.6) * tailScale;
        return { path, layer, start, travel, tail };
    }

    function drawStrand(strand: Strand) {
        const age = elapsed - strand.start;
        if (age <= 0) return;
        const length = strand.path.points.length / 2 - 1;
        if (style === "silk") {
            const head = Math.min(1, age / strand.travel) * length;
            const fade = Math.max(0, Math.min(1, 1 - (age - strand.travel) / strand.tail));
            strokeRange(ctx!, strand.path, 0, head, fade * fade * (3 - 2 * fade), config);
            return;
        }

        // Divide the visible moving trail into softly weighted ranges.
        // The oldest segment approaches transparent; the head stays vivid.
        const head = age / strand.travel * length;
        const tailStart = (age - strand.tail) / strand.travel * length;
        // At high densities trade redundant 1px samples and subdivisions
        // for many more independently evolving native trajectories.
        const steps = densityScale >= 3.5 ? 3 : densityScale >= 2 ? 4 : 6;
        const stride = densityScale >= 3.5 ? 3 : densityScale >= 2 ? 2 : 1;
        const step = (head - tailStart) / steps;
        for (let segment = 0; segment < steps; segment++) {
            const from = tailStart + step * segment;
            const to = tailStart + step * (segment + 1);
            const alpha = (segment + 1) / steps;
            strokeRange(ctx!, strand.path, from, to, Math.pow(alpha, 1.25), config, stride);
        }
    }

    function paint() {
        if (direct) return;
        ctx!.globalAlpha = 1;
        ctx!.clearRect(0, 0, canvas.width, canvas.height);
        ctx!.fillStyle = config.backgroundColor;
        ctx!.fillRect(0, 0, canvas.width, canvas.height);
        if (persistentCanvas && persistentContext) ctx!.drawImage(persistentCanvas, 0, 0);
        if (style === "advection") return;
        for (const strand of retiring) drawStrand(strand);
        for (const strand of strands) drawStrand(strand);
        ctx!.globalAlpha = 1;
    }

    function persistentFrame(previous: number) {
        if (!persistentContext) return;
        // Fade only transparent history pixels, never repeatedly blend a
        // coloured background into them. New native path segments accumulate
        // naturally with source-over alpha, preserving the authored inks.
        const dt = Math.max(0, elapsed - previous);
        persistentContext.globalCompositeOperation = "destination-out";
        persistentContext.globalAlpha = 1 - Math.exp(-dt / persistence);
        persistentContext.fillStyle = "#000000";
        persistentContext.fillRect(0, 0, canvas.width, canvas.height);
        persistentContext.globalCompositeOperation = "source-over";
        for (const strand of strands) {
            const length = strand.path.points.length / 2 - 1;
            const from = (previous - strand.start) / strand.travel * length;
            const to = (elapsed - strand.start) / strand.travel * length;
            strokeRange(persistentContext, strand.path, from, to, .32, config, 3, "butt");
        }
        persistentContext.globalAlpha = 1;
    }

    function prewarmHistory(strand: Strand) {
        if (!persistentContext) return;
        const age = -strand.start;
        const start = Math.max(0, age - persistence * 2);
        const end = Math.min(age, strand.travel);
        if (end <= start) return;
        const length = strand.path.points.length / 2 - 1;
        // Native history predating the first visible frame, weighted by age.
        // This seeds a coherent field without using a static overlay or mask.
        const segments = 2;
        for (let index = 0; index < segments; index++) {
            const from = start + (end - start) * index / segments;
            const to = start + (end - start) * (index + 1) / segments;
            const alpha = .32 * Math.exp(-(age - (from + to) / 2) / persistence);
            strokeRange(persistentContext, strand.path, from / strand.travel * length,
                to / strand.travel * length, alpha, config, 3, "butt");
        }
        persistentContext.globalAlpha = 1;
    }

    function inkFrame(previous: number) {
        // Real travelled pixels persist and exponentially decay; no raster
        // mask or arbitrary opacity change of a static finished composition.
        ctx!.globalAlpha = 1 - Math.exp(-(elapsed - previous) / 2.2);
        ctx!.fillStyle = config.backgroundColor;
        ctx!.fillRect(0, 0, canvas.width, canvas.height);
        for (const strand of strands) {
            const length = strand.path.points.length / 2 - 1;
            const from = (previous - strand.start) / strand.travel * length;
            const to = (elapsed - strand.start) / strand.travel * length;
            strokeRange(ctx!, strand.path, from, to, 1, config);
        }
        ctx!.globalAlpha = 1;
    }

    function cancel() {
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        last = undefined;
    }

    function request() {
        if (!raf && !paused && !destroyed && !document.hidden && (strands.length || particles.length)) {
            raf = requestAnimationFrame(frame);
        }
    }

    function frame(timestamp: number) {
        raf = 0;
        if (paused || destroyed || document.hidden) return;
        if (last !== undefined) elapsed += Math.min(.25, Math.max(0, timestamp - last) / 1000);
        last = timestamp;
        // Bound the render rate independently of the elapsed-time geometry,
        // preserving speed at 30, 60 or 120+ Hz without painting redundant frames.
        if (timestamp - lastPaint >= 1000 / 30 - 0.5) {
            lastPaint = timestamp;
            if (style === "advection") {
                advectFrame(lastPaintElapsed, elapsed);
                paint();
                lastPaintElapsed = elapsed;
                request();
                return;
            }
            if (style === "ink") inkFrame(lastPaintElapsed);
            if (persistentContext) persistentFrame(lastPaintElapsed);
            retiring = retiring.filter(strand => elapsed - strand.start < strand.travel + strand.tail);
            for (let i = 0; i < strands.length; i++) {
                const old = strands[i];
                const age = elapsed - old.start;
                const ended = age >= old.travel + (style === "ink" ? 0 : old.tail);
                const canOverlap = overlapBirths && age >= old.travel + old.tail * replacementTailFraction
                    && retiring.length < retirementCapacity;
                if (ended || canOverlap) {
                    // A fresh native path begins while the old tail is still
                    // dissolving; never hard-cut a visible retiring strand.
                    if (!ended) retiring.push(old);
                    strands[i] = spawn(old.layer, elapsed);
                }
            }
            if (style !== "ink") paint();
            lastPaintElapsed = elapsed;
        }
        request();
    }

    function setup(force = false) {
        if (destroyed) return;
        const box = canvas.getBoundingClientRect();
        const width = Math.floor(box.width), height = Math.floor(box.height);
        if (width < 1 || height < 1) return;
        if (!force && (strands.length || particles.length) && canvas.width === width && canvas.height === height) return;
        cancel();
        canvas.width = width;
        canvas.height = height;
        elapsed = 0;
        lastPaint = -Infinity;
        lastPaintElapsed = 0;
        shortEdge = Math.min(width, height);
        const layers = Math.max(1, config.layerCount + 1);
        const areaFactor = Math.sqrt(width * height / (1280 * 720));
        // Bound the visible work on large devices rather than accumulating
        // a dense opaque tangle of lines.
        const baseCount = Math.min(400, Math.max(100, Math.round((style === "silk" ? 330 : style === "ink" ? 360 : 300) * areaFactor)));
        // CSS viewport pixels drive the density, not physical DPR. Keep
        // very large canvases bounded while allowing more strands at typical
        // desktop and mobile sizes.
        const cap = densityScale >= 3.5 ? (shortEdge < 500 ? 820 : 1200) : 960;
        const desired = Math.min(cap, Math.round(baseCount * densityScale));
        targetCount = overlapBirths ? Math.min(Math.round(cap * .75), desired) : desired;
        retirementCapacity = overlapBirths ? Math.min(cap - targetCount, Math.round(targetCount * .38)) : 0;
        strands = [];
        retiring = [];
        particles = [];
        if (persistentCanvas && persistentContext) {
            if (!direct) {
                persistentCanvas.width = width;
                persistentCanvas.height = height;
            }
            persistentContext.clearRect(0, 0, width, height);
        }
        if (style === "advection") {
            if (persistentContext) {
                persistentContext.lineCap = "butt";
                persistentContext.lineJoin = "round";
            }
            cellSize = GetCellSize(canvas, config);
            const count = Math.min(shortEdge < 500 ? 360 : 600, desired);
            for (let i = 0; i < count; i++) {
                const particle = spawnParticle(i % layers);
                particle.remaining *= .30 + .70 * Math.random();
                particles.push(particle);
            }
            // Run the actual field to near steady state before showing it.
            // Larger pre-roll batches keep work bounded while integration
            // still uses the same native one-pixel physical step.
            const preRoll = warmup * persistence * 2.5;
            nextDecay = -preRoll + decayInterval;
            for (let time = -preRoll; time < 0;) {
                const next = Math.min(0, time + .25);
                advectFrame(time, next);
                time = next;
            }
            paint();
            request();
            return;
        }
        for (let i = 0; i < targetCount; i++) {
            const strand = spawn(i % layers, 0);
            // Phase each strand across its cycle before the first visible
            // frame so playback does not start blank or reset in unison.
            const phase = Math.random();
            const cycle = strand.travel + (style === "ink" ? 0 : strand.tail * (overlapBirths ? replacementTailFraction : 1));
            // Warm most strands into a developed, still-growing composition,
            // with a minority distributed across all ages to keep births and
            // fades staggered. Use only one random draw per strand so the
            // native field and path seeding are otherwise unchanged.
            strand.start = warmup > 0 && phase < warmup
                ? -strand.travel * (.45 + .55 * phase / warmup)
                : -cycle * ((phase - warmup) / Math.max(Number.EPSILON, 1 - warmup));
            strands.push(strand);
            prewarmHistory(strand);
        }
        // Prewarm a small retirement pool as well as the growing paths;
        // its phases will dissolve asynchronously as new overlaps arrive.
        for (let i = 0; i < Math.round(retirementCapacity * .6); i++) {
            const strand = spawn(i % layers, 0);
            strand.start = -(strand.travel + strand.tail *
                (replacementTailFraction + (1 - replacementTailFraction) * Math.random()));
            retiring.push(strand);
            prewarmHistory(strand);
        }
        paint();
        request();
    }

    function resize() {
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => setup(), 120);
    }

    function handleVisibility() {
        if (document.hidden) cancel();
        else request();
    }

    function handleMotion(event: MediaQueryListEvent) {
        if (options.reducedMotion !== undefined) return;
        if (event.matches) { paused = true; cancel(); }
        else { paused = false; request(); }
    }

    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : undefined;
    observer?.observe(canvas);
    window.addEventListener("resize", resize);
    window.addEventListener("orientationchange", resize);
    document.addEventListener("visibilitychange", handleVisibility);
    media.addEventListener?.("change", handleMotion);
    setup();

    return {
        pause() { paused = true; cancel(); },
        resume() { paused = false; request(); },
        restart() { setup(true); },
        finish() { paused = true; cancel(); if (style !== "ink") paint(); },
        setPalette: direct ? (colors, backgroundColor, flowIntensity) => {
            if (destroyed || !persistentContext || !colors.length) return false;
            const old = Array.isArray(config.color) ? config.color : [config.color];
            if (!retintHistory(persistentContext, old, colors, backgroundColor)) return false;
            config.color = colors.slice();
            config.backgroundColor = backgroundColor;
            config.layerCount = colors.length - 1;
            if (flowIntensity !== undefined && Number.isFinite(flowIntensity)) {
                config.flowIntensity = Math.max(0, Math.min(1, flowIntensity));
            }
            return true;
        } : undefined,
        destroy() {
            if (destroyed) return;
            destroyed = true;
            cancel();
            if (resizeTimer) clearTimeout(resizeTimer);
            observer?.disconnect();
            window.removeEventListener("resize", resize);
            window.removeEventListener("orientationchange", resize);
            document.removeEventListener("visibilitychange", handleVisibility);
            media.removeEventListener?.("change", handleMotion);
            strands = [];
            retiring = [];
            particles = [];
            if (persistentCanvas && !direct) persistentCanvas.width = persistentCanvas.height = 0;
        },
    };
}
