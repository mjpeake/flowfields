import Config from './config';
import TraceFlow, { FlowPath, StrokeFlow } from './flow';
import debounce from 'debounce';

export interface DrawOptions {
    paused?: boolean;
    reducedMotion?: boolean;
    initialProgress?: number;
    continuous?: 'advection';
    continuousSpeed?: number;
    continuousDensity?: number;
    continuousWarmup?: number;
    continuousPersistence?: number;
    continuousEvolution?: number;
    continuousTurns?: number;
    // Opt-in for hosts whose CSS supplies the artwork background.
    continuousDirectCanvas?: boolean;
    // Direct advection hosts may prepare a complete initial still in chunks.
    continuousAsyncWarmup?: boolean;
}

export interface FlowController {
    // Optional direct-host readiness; false if disposed before preparation.
    ready?: Promise<boolean>;
    pause(): void;
    resume(): void;
    restart(): void;
    finish(): void;
    destroy(): void;
    // Direct advection only: retain living geometry and transparent history.
    setPalette?(colors: string[], backgroundColor: string, flowIntensity?: number): boolean;
}

interface ActivePath {
    path: FlowPath;
    started: number;
}

function Draw(canvas: HTMLCanvasElement, config: Config, options: DrawOptions = {}): FlowController | undefined {
    const ctx = canvas.getContext("2d");
    const backing = document.createElement("canvas");
    const backingContext = backing.getContext("2d");
    if (!ctx || !backingContext) {
        console.error(`[FlowFields] Element with id "${canvas.id}" does not contain canvas.`);
        return;
    }

    // Completed paths are committed in original layer order. The foreground
    // frame previews growing tips on top, never accumulating partial alpha.
    const duration = config.drawDuration ?? 8000;
    let trailDuration = Math.min(1200, duration * .20);
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    let reducedMotion = options.reducedMotion ?? media.matches;
    let paused = options.paused ?? false;
    let disposed = false;
    let raf = 0;
    let lastTime: number | undefined;
    let elapsed = 0;
    let flowsPerLayer = 0;
    let total = 0;
    let generated = 0;
    let initialCount = 0;
    let active: ActivePath[] = [];
    let initialized = false;

    function cancelFrame() {
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        lastTime = undefined;
    }

    function requestFrame() {
        if (!disposed && initialized && !paused && !document.hidden && !raf && (generated < total || active.length)) {
            raf = requestAnimationFrame(drawFrame);
        }
    }

    function setup(force = false) {
        if (disposed) return;
        const { width, height } = getCanvasSize(canvas);
        if (width < 1 || height < 1) return;
        if (!force && initialized && canvas.width === width && canvas.height === height) return;
        cancelFrame();
        canvas.width = backing.width = width;
        canvas.height = backing.height = height;
        // Resize/restart starts one fresh composition, preserving paused state.
        initialized = true;
        elapsed = generated = 0;
        active = [];
        flowsPerLayer = getFlowCount(canvas, config);
        total = flowsPerLayer * (config.layerCount + 1);
        // Shorten each growing tip on very dense compositions to keep the
        // number of simultaneously previewed paths bounded.
        trailDuration = Math.min(1200, duration * .20, duration * 128 / Math.max(1, total));
        initialCount = Math.min(96, Math.ceil(total * Math.max(0, Math.min(1, options.initialProgress ?? 0))));
        drawBackground(backingContext!, config);
        if (duration > 0 && !reducedMotion) {
            while (generated < initialCount) StrokeFlow(config, backingContext!, generatePath());
        }
        paintFrame();
        if (duration === 0 || reducedMotion) {
            finish();
        } else {
            requestFrame();
        }
    }

    function generatePath(): FlowPath {
        const layer = Math.floor(generated / flowsPerLayer);
        generated++;
        return TraceFlow(config, canvas, layer);
    }

    function drawFrame(timestamp: number) {
        raf = 0;
        if (disposed || paused || document.hidden) return;
        if (lastTime !== undefined) elapsed += Math.max(0, timestamp - lastTime);
        lastTime = timestamp;
        const target = Math.min(total, initialCount + Math.ceil((total - initialCount) * elapsed / Math.max(1, duration - trailDuration)));
        const deadline = performance.now() + 7;
        // The time budget is a ceiling; slow devices may take longer, rather
        // than freezing while trying to catch up. Every path still gets a tip.
        while (generated < target && active.length < 192 && performance.now() < deadline) {
            active.push({ path: generatePath(), started: elapsed });
        }
        let completed = 0;
        while (completed < active.length && elapsed - active[completed].started >= trailDuration) {
            StrokeFlow(config, backingContext!, active[completed].path);
            completed++;
        }
        if (completed) active.splice(0, completed);
        paintFrame();
        if (generated === total && !active.length) {
            lastTime = undefined;
            console.log("[FlowFields] Generated flow field.");
        } else {
            requestFrame();
        }
    }

    function paintFrame() {
        ctx!.globalAlpha = 1;
        ctx!.clearRect(0, 0, canvas.width, canvas.height);
        ctx!.drawImage(backing, 0, 0);
        for (const item of active) {
            StrokeFlow(config, ctx!, item.path, (elapsed - item.started) / Math.max(1, trailDuration));
        }
    }

    function finish() {
        if (disposed || !initialized) return;
        cancelFrame();
        for (const item of active) StrokeFlow(config, backingContext!, item.path);
        active = [];
        while (generated < total) StrokeFlow(config, backingContext!, generatePath());
        paintFrame();
        console.log("[FlowFields] Generated flow field.");
    }

    function onMotionPreferenceChange(event: MediaQueryListEvent) {
        if (options.reducedMotion !== undefined) return;
        reducedMotion = event.matches;
        if (reducedMotion) finish();
    }

    function onVisibilityChange() {
        if (document.hidden) cancelFrame();
        else requestFrame();
    }

    const debouncedSetup = debounce(() => setup(), 120);
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => debouncedSetup()) : undefined;
    window.addEventListener("resize", debouncedSetup);
    window.addEventListener("orientationchange", debouncedSetup);
    document.addEventListener("visibilitychange", onVisibilityChange);
    media.addEventListener?.("change", onMotionPreferenceChange);
    observer?.observe(canvas);
    setup();

    return {
        pause() { paused = true; cancelFrame(); },
        resume() { paused = false; requestFrame(); },
        restart() { setup(true); },
        finish,
        destroy() {
            if (disposed) return;
            disposed = true;
            cancelFrame();
            debouncedSetup.clear();
            observer?.disconnect();
            window.removeEventListener("resize", debouncedSetup);
            window.removeEventListener("orientationchange", debouncedSetup);
            document.removeEventListener("visibilitychange", onVisibilityChange);
            media.removeEventListener?.("change", onMotionPreferenceChange);
            active = [];
            backing.width = backing.height = 0;
        }
    };
}

function getFlowCount(canvas: HTMLCanvasElement, config: Config): number {
    const layerCount = config.layerCount + 1;
    const shortestEdge = Math.min(canvas.width, canvas.height);
    const baseFlowCount = Math.floor(config.flowDensity * shortestEdge);
    const areaScale = (canvas.width * canvas.height) / (1280 * 720);
    const smallScreenFactor = shortestEdge < 500 ? 0.65 : shortestEdge < 760 ? 0.8 : 1;
    const maxTotalFlows = Math.max(700, Math.floor(1600 * areaScale * smallScreenFactor));
    const maxFlowsPerLayer = Math.max(120, Math.floor(maxTotalFlows / layerCount));
    const flowCount = Math.max(40, Math.min(baseFlowCount, maxFlowsPerLayer));
    if (flowCount < baseFlowCount) {
        console.log(`[FlowFields] Capped flows per layer from ${baseFlowCount} to ${flowCount} for faster render`);
    }
    return flowCount;
}

function drawBackground(ctx: CanvasRenderingContext2D, config: Config) {
    ctx.globalAlpha = 1;
    ctx.fillStyle = config.backgroundColor;
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
}

function getCanvasSize(canvas: HTMLCanvasElement): { width: number, height: number } {
    const rect = canvas.getBoundingClientRect();
    return { width: Math.floor(rect.width), height: Math.floor(rect.height) };
}

export default Draw;
