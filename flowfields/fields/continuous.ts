import Config from './config';
import { vec2 } from 'gl-matrix';
import { GetCellSize, GetNoise, SetDirection } from './noise';
import { retintHistory } from './historyPalette';
import Draw, { DrawOptions, FlowController } from './draw';

const FRAME_INTERVAL = 1000 / 30 - .5;
const MAX_FRAME_STEP = .25;
const HISTORY_FADE_INTERVAL = .5;
const WARMUP_STEP = .25;
const WARMUP_BUDGET_MS = 8;
const MAX_WARMUP_BATCHES = 3;
const PARTICLE_BUDGET_CHECK = 16;
const NARROW_PARTICLE_LIMIT = 360;
const DESKTOP_PARTICLE_LIMIT = 600;
const WARMUP_HISTORY_MULTIPLIER = 2.5;

interface Particle {
    position: vec2;
    direction: vec2;
    layer: number;
    speed: number;
    remaining: number;
}

const bounded = (value: number | undefined, fallback: number, min: number, max: number) =>
    value !== undefined && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;

export default function DrawAdvection(
    canvas: HTMLCanvasElement, config: Config, options: DrawOptions
): FlowController | undefined {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (options.reducedMotion ?? media.matches) {
        return Draw(canvas, new Config({ ...config, drawDuration: 0 }), { ...options, reducedMotion: true });
    }

    const speedScale = bounded(options.continuousSpeed, 1, .25, 2);
    const densityScale = bounded(options.continuousDensity, 1, .5, 4);
    const warmup = bounded(options.continuousWarmup, .45, 0, 1);
    const evolution = bounded(options.continuousEvolution, .035, 0, 1);
    const turns = bounded(options.continuousTurns, 1.65, .5, 3);
    const persistence = bounded(options.continuousPersistence, 12, 1, 20);
    // A CSS-backed host can keep transparent history directly on the output canvas.
    const direct = options.continuousDirectCanvas === true;
    const asyncWarmup = direct && options.continuousAsyncWarmup === true;
    const persistentCanvas = direct ? canvas : document.createElement('canvas');
    const persistentContext = direct ? ctx : persistentCanvas.getContext('2d');
    if (!persistentContext) return;

    let particles: Particle[] = [];
    let cellSize = 1;
    let shortEdge = 1;
    let nextDecay = 0;
    let elapsed = 0;
    let raf = 0;
    let last: number | undefined;
    let lastPaint = -Infinity;
    let lastPaintElapsed = 0;
    let paused = options.paused ?? false;
    let destroyed = false;
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    let warming = false;
    let warmTime = 0;
    let warmIndex = 0;
    let warmTimer: ReturnType<typeof setTimeout> | undefined;
    let resolveReady: ((ready: boolean) => void) | undefined;
    const ready = asyncWarmup ? new Promise<boolean>(resolve => { resolveReady = resolve; }) : undefined;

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

    function advectFrame(previous: number, time: number, start = 0, deadline = Infinity): number {
        const dt = Math.max(0, time - previous);
        if (!dt) return particles.length;
        // Decay at a modest fixed interval so alpha survives 8-bit quantisation.
        if (start === 0 && time >= nextDecay) {
            const periods = Math.floor((time - nextDecay) / HISTORY_FADE_INTERVAL) + 1;
            // Multiplicatively retain history alpha without repeatedly
            // blending the palette background into individual trace colors.
            persistentContext!.globalCompositeOperation = 'destination-in';
            persistentContext!.globalAlpha = Math.exp(-periods * HISTORY_FADE_INTERVAL / persistence);
            persistentContext!.fillStyle = '#000000';
            persistentContext!.fillRect(0, 0, canvas.width, canvas.height);
            persistentContext!.globalCompositeOperation = 'source-over';
            nextDecay += periods * HISTORY_FADE_INTERVAL;
        }
        persistentContext!.lineWidth = config.flowWidth;
        persistentContext!.globalAlpha = config.flowIntensity;
        const colors = Array.isArray(config.color) ? config.color : [config.color];
        const width = canvas.width, height = canvas.height;
        let lastColor: string | undefined;
        for (let i = start; i < particles.length; i++) {
            const p = particles[i];
            const duration = Math.min(dt, p.remaining);
            const steps = Math.max(1, Math.ceil(duration * p.speed));
            const step = duration * p.speed / steps;
            const layer = p.layer * config.layerStep;
            const color = colors[p.layer % colors.length];
            if (lastColor !== color) {
                persistentContext!.strokeStyle = color;
                lastColor = color;
            }
            persistentContext!.beginPath();
            persistentContext!.moveTo(p.position[0], p.position[1]);
            for (let n = 0; n < steps; n++) {
                const z = layer + (previous + duration * n / steps) * evolution;
                SetDirection(p.direction, GetNoise(config, p.position, cellSize, z), turns);
                vec2.scaleAndAdd(p.position, p.position, p.direction, step);
                persistentContext!.lineTo(p.position[0], p.position[1]);
            }
            persistentContext!.stroke();
            p.remaining -= duration;
            if (p.remaining <= 0 || p.position[0] < -4 || p.position[0] > width + 4 ||
                p.position[1] < -4 || p.position[1] > height + 4) {
                resetParticle(p, width, height);
            }
            // Keep native particle ordering and apply fade exactly once per
            // simulation batch, but yield between particle groups while hidden
            // preparation is in progress. Live frames use the full batch.
            if (deadline !== Infinity && (i + 1) % PARTICLE_BUDGET_CHECK === 0 && performance.now() >= deadline) {
                persistentContext!.globalAlpha = 1;
                return i + 1;
            }
        }
        persistentContext!.globalAlpha = 1;
        return particles.length;
    }

    function paint() {
        if (direct) return;
        ctx!.globalAlpha = 1;
        ctx!.clearRect(0, 0, canvas.width, canvas.height);
        ctx!.fillStyle = config.backgroundColor;
        ctx!.fillRect(0, 0, canvas.width, canvas.height);
        ctx!.drawImage(persistentCanvas, 0, 0);
    }

    function cancel() {
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        last = undefined;
    }

    function cancelWarmupTimer() {
        if (warmTimer !== undefined) clearTimeout(warmTimer);
        warmTimer = undefined;
    }

    function finishWarmup() {
        warming = false;
        paint();
        resolveReady?.(true);
        resolveReady = undefined;
        request();
    }

    function scheduleWarmup() {
        if (!warming || destroyed || document.hidden || warmTimer !== undefined) return;
        warmTimer = setTimeout(() => {
            warmTimer = undefined;
            if (!warming || destroyed || document.hidden) return;
            // Yield within the exact same simulation batches on slow devices;
            // no history, particle, fade or randomness is skipped. Never
            // advance the live animation until the complete still is ready.
            const deadline = performance.now() + WARMUP_BUDGET_MS;
            let batches = 0;
            do {
                const next = Math.min(0, warmTime + WARMUP_STEP);
                warmIndex = advectFrame(warmTime, next, warmIndex, deadline);
                if (warmIndex < particles.length) break;
                warmIndex = 0;
                warmTime = next;
                batches++;
            } while (warmTime < 0 && batches < MAX_WARMUP_BATCHES && performance.now() < deadline);
            if (warmTime < 0) scheduleWarmup();
            else finishWarmup();
        }, 0);
    }

    function request() {
        if (!raf && !paused && !destroyed && !warming && !document.hidden && particles.length) {
            raf = requestAnimationFrame(frame);
        }
    }

    function frame(timestamp: number) {
        raf = 0;
        if (paused || destroyed || document.hidden) return;
        if (last !== undefined) elapsed += Math.min(MAX_FRAME_STEP, Math.max(0, timestamp - last) / 1000);
        last = timestamp;
        if (timestamp - lastPaint >= FRAME_INTERVAL) {
            lastPaint = timestamp;
            advectFrame(lastPaintElapsed, elapsed);
            paint();
            lastPaintElapsed = elapsed;
        }
        request();
    }

    function setup(force = false) {
        if (destroyed) return;
        const box = canvas.getBoundingClientRect();
        const width = Math.floor(box.width), height = Math.floor(box.height);
        if (width < 1 || height < 1) return;
        if (!force && particles.length && canvas.width === width && canvas.height === height) return;
        cancel();
        cancelWarmupTimer();
        warming = false;
        canvas.width = width;
        canvas.height = height;
        elapsed = 0;
        lastPaint = -Infinity;
        lastPaintElapsed = 0;
        shortEdge = Math.min(width, height);
        const colorCount = Array.isArray(config.color) ? config.color.length : 1;
        const layers = Math.max(1, config.layerCount + 1, colorCount);
        const areaFactor = Math.sqrt(width * height / (1280 * 720));
        const baseCount = Math.min(400, Math.max(100, Math.round(300 * areaFactor)));
        const count = Math.min(shortEdge < 500 ? NARROW_PARTICLE_LIMIT : DESKTOP_PARTICLE_LIMIT,
            Math.round(baseCount * densityScale));
        particles = [];
        if (!direct) {
            persistentCanvas.width = width;
            persistentCanvas.height = height;
        }
        persistentContext!.clearRect(0, 0, width, height);
        persistentContext!.lineCap = 'butt';
        persistentContext!.lineJoin = 'round';
        cellSize = GetCellSize(canvas, config);
        for (let i = 0; i < count; i++) {
            const particle = spawnParticle(i % layers);
            particle.remaining *= .30 + .70 * Math.random();
            particles.push(particle);
        }
        const preRoll = warmup * persistence * WARMUP_HISTORY_MULTIPLIER;
        nextDecay = -preRoll + HISTORY_FADE_INTERVAL;
        if (asyncWarmup && preRoll > 0) {
            warmTime = -preRoll;
            warmIndex = 0;
            warming = true;
            scheduleWarmup();
            return;
        }
        for (let time = -preRoll; time < 0;) {
            const next = Math.min(0, time + WARMUP_STEP);
            advectFrame(time, next);
            time = next;
        }
        finishWarmup();
    }

    function resize() {
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => setup(), 120);
    }

    function handleVisibility() {
        if (document.hidden) { cancel(); cancelWarmupTimer(); }
        else { scheduleWarmup(); request(); }
    }

    function handleMotion(event: MediaQueryListEvent) {
        if (options.reducedMotion !== undefined) return;
        if (event.matches) { paused = true; cancel(); }
        else { paused = false; request(); }
    }

    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : undefined;
    observer?.observe(canvas);
    window.addEventListener('resize', resize);
    window.addEventListener('orientationchange', resize);
    document.addEventListener('visibilitychange', handleVisibility);
    media.addEventListener?.('change', handleMotion);
    setup();

    return {
        ready,
        pause() { paused = true; cancel(); },
        resume() { paused = false; request(); },
        restart() { setup(true); },
        finish() { paused = true; cancel(); paint(); },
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
            cancelWarmupTimer();
            warming = false;
            resolveReady?.(false);
            resolveReady = undefined;
            if (resizeTimer) clearTimeout(resizeTimer);
            observer?.disconnect();
            window.removeEventListener('resize', resize);
            window.removeEventListener('orientationchange', resize);
            document.removeEventListener('visibilitychange', handleVisibility);
            media.removeEventListener?.('change', handleMotion);
            particles = [];
            if (!direct) persistentCanvas.width = persistentCanvas.height = 0;
        },
    };
}
