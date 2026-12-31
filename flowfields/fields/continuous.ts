import Config from "./config";
import TraceFlow, { FlowPath } from "./flow";
import Draw, { DrawOptions, FlowController } from "./draw";

export type ContinuousStyle = "streams" | "silk" | "ink";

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
    opacity: number, config: Config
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
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = config.flowWidth;
    ctx.strokeStyle = path.color;
    ctx.globalAlpha = config.flowIntensity * opacity;
    ctx.beginPath();
    ctx.moveTo(x(start) + (x(start + 1) - x(start)) * firstFraction,
        y(start) + (y(start + 1) - y(start)) * firstFraction);
    for (let n = start + 1; n <= end; n++) ctx.lineTo(x(n), y(n));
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

    function spawn(layer: number, start: number): Strand {
        // Preserve the native Perlin vector field and path integrator. Reject
        // only very short edge-clipped traces to keep births visually legible.
        // New particles sample a gradually changing z slice; living strands
        // preserve their existing trajectories and naturally dissolve before
        // being replaced in the evolving field.
        const offset = elapsed * .45;
        const turns = 2.15;
        let path = TraceFlow(config, canvas, layer, offset, turns);
        for (let attempt = 0; attempt < 3 && path.points.length / 2 < shortEdge * .14; attempt++) {
            path = TraceFlow(config, canvas, layer, offset, turns);
        }
        const length = path.points.length / 2 - 1;
        const velocity = shortEdge * (style === "silk" ? .14 : .105) * (.85 + Math.random() * .30);
        const travel = Math.max(.85, length / velocity);
        // Streams have a motion-defined trailing window. Silk paths build and
        // dissolve gently as whole strands, overlapping new births.
        const tail = style === "silk" ? 3.5 + Math.random() * 2.5 : 5.2 + Math.random() * 3.6;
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
        const steps = 6;
        const step = (head - tailStart) / steps;
        for (let segment = 0; segment < steps; segment++) {
            const from = tailStart + step * segment;
            const to = tailStart + step * (segment + 1);
            const alpha = (segment + 1) / steps;
            strokeRange(ctx!, strand.path, from, to, Math.pow(alpha, 1.25), config);
        }
    }

    function paint() {
        ctx!.globalAlpha = 1;
        ctx!.clearRect(0, 0, canvas.width, canvas.height);
        ctx!.fillStyle = config.backgroundColor;
        ctx!.fillRect(0, 0, canvas.width, canvas.height);
        for (const strand of strands) drawStrand(strand);
        ctx!.globalAlpha = 1;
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
        if (!raf && !paused && !destroyed && !document.hidden && strands.length) {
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
            if (style === "ink") inkFrame(lastPaintElapsed);
            for (let i = 0; i < strands.length; i++) {
                const old = strands[i];
                if (elapsed - old.start >= old.travel + (style === "ink" ? 0 : old.tail)) {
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
        if (!force && strands.length && canvas.width === width && canvas.height === height) return;
        cancel();
        canvas.width = width;
        canvas.height = height;
        elapsed = 0;
        lastPaint = -Infinity;
        lastPaintElapsed = 0;
        shortEdge = Math.min(width, height);
        const layers = Math.max(1, config.layerCount + 1);
        const areaFactor = Math.sqrt(width * height / (1280 * 720));
        // A deliberate airy composition. Bound the visible work on large
        // devices rather than accumulating a dense opaque tangle of lines.
        targetCount = Math.min(400, Math.max(100, Math.round((style === "silk" ? 330 : style === "ink" ? 360 : 300) * areaFactor)));
        strands = [];
        for (let i = 0; i < targetCount; i++) {
            const strand = spawn(i % layers, 0);
            // Phase each strand across its cycle before the first visible
            // frame so playback does not start blank or reset in unison.
            strand.start = -(strand.travel + (style === "ink" ? 0 : strand.tail)) * Math.random();
            strands.push(strand);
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
        },
    };
}
