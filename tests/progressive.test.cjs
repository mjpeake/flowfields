const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../dist/flowfields.js"), "utf8");

function fixture({ duration = 1000, fps = 60, paused = false, reducedMotion = false, initialProgress = 0, continuous, continuousSpeed, continuousDensity, continuousWarmup, continuousPersistence, continuousEvolution, continuousTurns, continuousDirectCanvas, continuousAsyncWarmup, warmupClock = false, layerCount = 2 } = {}) {
  class Canvas {
    constructor() {
      this.id = "flowfield";
      const context = {
        canvas: this,
        paths: [],
        clearRect() { this.paths = []; },
        fillRect() {
          if (this.globalCompositeOperation === "source-in") this.paths = this.paths.map(([, alpha, points]) => [this.fillStyle, alpha, points]);
          else this.paths = [];
        },
        pixelReads: 0,
        image: { data: new Uint8ClampedArray([255,255,250,127,159,187,187,64,205,153,102,200,0,0,0,0]) },
        getImageData() { this.pixelReads++; return this.image; },
        putImageData(image) { this.image = image; },
        drawImage(other) { this.paths = other.getContext().paths.slice(); },
        beginPath() { this.points = []; },
        moveTo(...point) { this.points.push(point); },
        lineTo(...point) { this.points.push(point); },
        stroke() { this.paths.push([this.strokeStyle, this.globalAlpha, this.points]); },
      };
      this.context = context;
      this.width = this.height = 1;
    }
    getContext() { return this.context; }
    getBoundingClientRect() { return { width: 160, height: 120 }; }
  }

  const canvas = new Canvas();
  const math = Object.create(Math);
  let seed = 9876;
  math.random = () => ((seed = Math.imul(seed, 1664525) + 1013904223 | 0) >>> 0) / 4294967296;
  let now = 0, next = 1, observed = false, createdCanvases = 0, budgetClock = 0;
  const scheduled = new Map(), events = new Map(), handlers = new Map(), preferences = new Set();
  const media = {
    matches: reducedMotion,
    addEventListener(type, fn) { preferences.add(fn); },
    removeEventListener(type, fn) { preferences.delete(fn); },
  };
  const document = {
    hidden: false,
    createElement: () => { createdCanvases++; return new Canvas(); },
    getElementById: () => canvas,
    addEventListener: (type, fn) => events.set(type, fn),
    removeEventListener: type => events.delete(type),
  };
  const sandbox = {
    console: { log() {}, error(message) { throw Error(message); } }, Math: math, document,
    HTMLCanvasElement: Canvas, window: null, performance: { now: () => warmupClock ? (budgetClock += 2) : now },
    requestAnimationFrame(fn) { scheduled.set(next, fn); return next++; },
    cancelAnimationFrame(id) { scheduled.delete(id); },
    matchMedia: () => media, setTimeout, clearTimeout,
    ResizeObserver: class { observe() { observed = true; } disconnect() { observed = false; } },
    addEventListener: (type, fn) => handlers.set(type, fn),
    removeEventListener: type => handlers.delete(type),
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  const config = new sandbox.FlowFields.Config({
    backgroundColor: "#101010", color: ["#FFFFFA", "#9FBBBB", "#CD9966"],
    flowDensity: 0.5, flowWidth: 1, flowIntensity: 0.25,
    layerCount, layerStep: 0.1, drawDuration: duration,
  });
  const control = sandbox.FlowFields.FlowField("flowfield", config, { paused, initialProgress, continuous, continuousSpeed, continuousDensity, continuousWarmup, continuousPersistence, continuousEvolution, continuousTurns, continuousDirectCanvas, continuousAsyncWarmup });
  const frame = () => {
    now += 1000 / fps;
    const callbacks = Array.from(scheduled.values());
    scheduled.clear();
    for (const callback of callbacks) callback(now);
  };
  return {
    control, frame,
    snapshot: () => JSON.stringify(canvas.getContext().paths),
    count: () => canvas.getContext().paths.length,
    createdCanvases: () => createdCanvases,
    width: () => canvas.width,
    pixelReads: () => canvas.getContext().pixelReads,
    pixels: () => Array.from(canvas.getContext().image.data),
    pending: () => scheduled.size,
    hidden(value) { document.hidden = value; events.get("visibilitychange")?.(); },
    motion(value) { media.matches = value; for (const callback of preferences) callback({ matches: value }); },
    advance(frames) { for (let i = 0; i < frames; i++) frame(); },
    finishFrames() { for (let i = 0; i < fps * 4 && scheduled.size; i++) frame(); assert.equal(scheduled.size, 0); },
    disposed: () => !scheduled.size && !events.size && !handlers.size && !preferences.size && !observed
  };
}

test("progressive drawing grows native paths and preserves exact final commands", () => {
  const instantaneous = fixture({ duration: 0 });
  const progressive = fixture();
  assert.equal(progressive.count(), 0);
  progressive.advance(10);
  const initial = progressive.snapshot();
  assert.notEqual(initial, "[]");
  progressive.advance(20);
  assert.notEqual(progressive.snapshot(), initial);
  assert.notEqual(progressive.snapshot(), instantaneous.snapshot());
  progressive.finishFrames();
  assert.equal(progressive.snapshot(), instantaneous.snapshot());
});

test("timing uses elapsed time rather than refresh count", () => {
  const slow = fixture({ fps: 30 }), fast = fixture({ fps: 120 });
  slow.advance(15); fast.advance(60);
  assert.ok(Math.abs(slow.count() - fast.count()) < 15);
  slow.finishFrames(); fast.finishFrames();
  assert.equal(slow.snapshot(), fast.snapshot());
});

test("paused preview is still, resumes, and preserves final composition", () => {
  const staged = fixture({ paused: true, initialProgress: .06 });
  assert.ok(staged.count() > 0);
  const first = staged.snapshot();
  staged.advance(20);
  assert.equal(staged.snapshot(), first);
  staged.control.resume();
  staged.advance(20);
  assert.notEqual(staged.snapshot(), first);
  staged.control.pause();
  const paused = staged.snapshot();
  staged.advance(20);
  assert.equal(staged.snapshot(), paused);
  staged.control.resume();
  staged.finishFrames();
  assert.equal(staged.snapshot(), fixture({ duration: 0 }).snapshot());
});

test("visibility pause, reduced-motion finished still, and disposal", () => {
  const still = fixture({ reducedMotion: true });
  assert.equal(still.pending(), 0);
  assert.equal(still.snapshot(), fixture({ duration: 0 }).snapshot());
  const running = fixture();
  running.advance(10);
  const frame = running.snapshot();
  running.hidden(true);
  running.advance(30);
  assert.equal(running.snapshot(), frame);
  running.hidden(false);
  running.advance(20);
  assert.notEqual(running.snapshot(), frame);
  running.motion(true);
  assert.equal(running.snapshot(), still.snapshot());
  running.control.destroy();
  assert.equal(running.disposed(), true);
});

test("advection keeps native trails evolving, can pause, and respects reduced motion", () => {
    const continuous = "advection";
    const scene = fixture({ continuous, fps: 15 });
    assert.ok(scene.count() > 0);
    const before = scene.snapshot();
    scene.advance(45);
    assert.notEqual(scene.snapshot(), before);
    const first = scene.snapshot();
    scene.advance(600);
    assert.notEqual(scene.snapshot(), first);
    assert.equal(scene.pending(), 1);
    assert.ok(!scene.snapshot().includes("null"), "trajectory coordinates and opacity must be finite");
    scene.control.pause();
    const paused = scene.snapshot();
    scene.advance(30);
    assert.equal(scene.snapshot(), paused);
    scene.control.resume();
    scene.advance(20);
    assert.notEqual(scene.snapshot(), paused);
    scene.hidden(true);
    const hidden = scene.snapshot();
    scene.advance(20);
    assert.equal(scene.snapshot(), hidden);
    scene.control.destroy();
    assert.ok(scene.disposed());
    const still = fixture({ continuous, reducedMotion: true });
    assert.equal(still.pending(), 0);
    assert.equal(still.snapshot(), fixture({ duration: 0 }).snapshot());
});

test("continuous speed and responsive strand density can be tuned independently", () => {
  const base = fixture({ continuous: "advection" });
  const denser = fixture({ continuous: "advection", continuousDensity: 1.35 });
  assert.ok(denser.count() > base.count(), "more live strands must paint more path ranges");
  const faster = fixture({ continuous: "advection", continuousSpeed: 1.2 });
  base.advance(90);
  faster.advance(90);
  assert.notEqual(base.snapshot(), faster.snapshot(), "faster native path progression differs");
  const invalid = fixture({ continuous: "advection", continuousSpeed: NaN, continuousDensity: Infinity });
  assert.equal(invalid.snapshot(), fixture({ continuous: "advection" }).snapshot());
  base.control.destroy(); denser.control.destroy(); faster.control.destroy(); invalid.control.destroy();
});

test("warm continuous scene starts composed but remains staggered and paused correctly", () => {
  const warm = fixture({ continuous: "advection", continuousWarmup: .45, continuousDensity: 4, continuousSpeed: .64, continuousPersistence: 12, paused: true });
  const initial = warm.snapshot();
  assert.ok(warm.count() > 0);
  assert.equal(warm.pending(), 0);
  warm.advance(45);
  assert.equal(warm.snapshot(), initial);
  warm.control.resume();
  warm.advance(45);
  assert.notEqual(warm.snapshot(), initial);
  assert.ok(warm.count() > 0);
  assert.ok(!warm.snapshot().includes("null"));
  let minimum = Infinity;
  for (let second = 0; second < 12; second++) {
    warm.advance(60);
    minimum = Math.min(minimum, warm.count());
  }
  assert.ok(minimum > 100, "dense particles sustain visible ranges over successive births");
  warm.control.destroy();
});

test("history persistence changes native pre-roll and respects pause", () => {
  const plain = fixture({ continuous: "advection", continuousDensity: 2, continuousPersistence: 6 });
  const additive = fixture({ continuous: "advection", continuousDensity: 2, continuousPersistence: 12 });
  assert.notEqual(additive.snapshot(), plain.snapshot(), "longer history runs a longer native pre-roll");
  additive.advance(60);
  const frame = additive.snapshot();
  additive.control.pause();
  additive.advance(60);
  assert.equal(additive.snapshot(), frame);
  additive.control.resume();
  additive.advance(60);
  assert.notEqual(additive.snapshot(), frame);
  additive.control.destroy();
  plain.control.destroy();
  assert.ok(additive.disposed());
});


test("continuous field evolution and curvature are independently tunable", () => {
  const normal = fixture({ continuous: "advection" });
  const calm = fixture({ continuous: "advection", continuousEvolution: .025, continuousTurns: 1.55 });
  assert.notEqual(calm.snapshot(), normal.snapshot());
  calm.advance(120);
  const frame = calm.snapshot();
  calm.advance(120);
  assert.notEqual(calm.snapshot(), frame);
  calm.control.destroy(); normal.control.destroy();
  assert.ok(calm.disposed());
});


test("direct advection preserves native paths without a backing canvas or changing disposal", () => {
  const buffered = fixture({ continuous: "advection", continuousWarmup: 1, continuousDensity: 2.3, continuousSpeed: .52, continuousPersistence: 14.7, paused: true });
  const direct = fixture({ continuous: "advection", continuousWarmup: 1, continuousDensity: 2.3, continuousSpeed: .52, continuousPersistence: 14.7, continuousDirectCanvas: true, paused: true });
  assert.equal(direct.createdCanvases(), 0);
  assert.equal(buffered.createdCanvases(), 1);
  assert.equal(direct.snapshot(), buffered.snapshot());
  direct.control.resume(); buffered.control.resume();
  direct.advance(120); buffered.advance(120);
  assert.equal(direct.snapshot(), buffered.snapshot());
  direct.control.pause(); buffered.control.pause();
  direct.control.restart(); buffered.control.restart();
  assert.equal(direct.snapshot(), buffered.snapshot());
  direct.control.destroy(); buffered.control.destroy();
  assert.equal(direct.width(), 160, "do not clear the visible canvas at disposal");
  assert.ok(direct.disposed()); assert.ok(buffered.disposed());
});


test("theme-compatible direct palettes preserve history and pause state without redrawing", () => {
  const scene = fixture({ continuous: "advection", continuousDirectCanvas: true, paused: true });
  const initial = scene.snapshot();
  assert.ok(scene.control.setPalette(["#FFFFFA", "#9FBBBB"], "#CD9966", .23));
  assert.equal(scene.snapshot(), initial);
  assert.equal(scene.pixelReads(), 0);
  assert.equal(scene.pending(), 0);
  assert.equal(scene.createdCanvases(), 0);
  assert.ok(scene.control.setPalette(["#111111"], "#ECECEC", .18));
  const tinted = JSON.parse(scene.snapshot());
  assert.deepEqual(tinted.map(([,a,p]) => [a,p]), JSON.parse(initial).map(([,a,p]) => [a,p]));
  assert.ok(tinted.every(([color]) => color === "#111111"));
  scene.control.resume(); scene.advance(60);
  assert.equal(scene.pending(), 1);
  assert.ok(JSON.parse(scene.snapshot()).every(([color]) => color === "#111111"));
  scene.control.destroy(); assert.ok(scene.disposed());
});

test("unrelated direct palettes transfer authored colors while preserving pixel alpha and motion", () => {
  const scene = fixture({ continuous: "advection", continuousDirectCanvas: true });
  assert.ok(scene.control.setPalette(["#FF0000", "#00FF00", "#0000FF"], "#101010", .23));
  assert.deepEqual(scene.pixels(), [255,0,0,127,0,255,0,64,0,0,255,200,0,0,0,0]);
  assert.equal(scene.pixelReads(), 1);
  assert.equal(scene.createdCanvases(), 0);
  assert.equal(scene.pending(), 1);
  scene.advance(60);
  assert.ok(JSON.parse(scene.snapshot()).every(([color]) => ["#FF0000", "#00FF00", "#0000FF"].includes(color)));
  assert.equal(scene.control.setPalette(["invalid"], "#101010", .23), false);
  scene.control.destroy(); assert.ok(scene.disposed());
});


test("chunked direct warmup is seed-identical and does not start playback prematurely", async () => {
  const options = { continuous: "advection", continuousDirectCanvas: true, continuousWarmup: .35, continuousDensity: 2.3, continuousSpeed: .52, continuousPersistence: 14.7, paused: true };
  const sync = fixture(options);
  const asyncScene = fixture({ ...options, continuousAsyncWarmup: true, warmupClock: true });
  assert.equal(asyncScene.pending(), 0);
  assert.equal(asyncScene.count(), 0, "construction must yield before doing the pre-roll");
  asyncScene.hidden(true);
  assert.equal(asyncScene.pending(), 0);
  asyncScene.hidden(false);
  assert.equal(await asyncScene.control.ready, true);
  assert.equal(asyncScene.snapshot(), sync.snapshot());
  assert.equal(asyncScene.pending(), 0);
  asyncScene.control.resume(); sync.control.resume();
  asyncScene.advance(30); sync.advance(30);
  assert.equal(asyncScene.snapshot(), sync.snapshot());
  asyncScene.control.destroy(); sync.control.destroy();
  assert.ok(asyncScene.disposed());
  const removed = fixture({ ...options, continuousAsyncWarmup: true });
  removed.control.destroy();
  assert.equal(await removed.control.ready, false);
  assert.ok(removed.disposed());
});


test("advection uses all authored layer colours even with the default layer count", () => {
  const scene = fixture({ continuous: "advection", layerCount: 0 });
  const colors = new Set(JSON.parse(scene.snapshot()).map(([color]) => color));
  assert.deepEqual(colors, new Set(["#FFFFFA", "#9FBBBB", "#CD9966"]));
  scene.control.destroy();
});
