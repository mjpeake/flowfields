const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const engine = read('dist/flowfields.js');
const player = read('assets/artwork/flowfields-start.js');
const display = read('assets/project-display.js');

function artwork(index, reducedMotion = false) {
  const math = Object.create(Math);
  math.random = () => (index + .5) / 8;
  const events = new Map(), messages = [], options = [];
  let complete, paused = 0, resumed = 0;
  const sandbox = {
    Math: math, console: { log() {} }, URLSearchParams,
    location: { hash: '#displayToken=token&paused=1', origin: 'https://example.test' },
    parent: { postMessage: (message, origin) => messages.push({ message, origin }) },
    document: { documentElement: { style: {} }, addEventListener: (type, fn) => events.set(type, fn) },
    addEventListener: (type, fn) => events.set(type, fn),
    matchMedia: () => ({ matches: reducedMotion }),
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(engine, sandbox);
  sandbox.FlowFields.FlowField = (id, config, settings) => {
    options.push({ id, config, settings });
    return {
      ready: settings.continuous ? new Promise(resolve => { complete = resolve; }) : undefined,
      pause() { paused++; }, resume() { resumed++; }, destroy() {},
    };
  };
  vm.runInContext(player, sandbox);
  return { options, messages, start: () => events.get('DOMContentLoaded')(), complete: () => complete?.(true),
    preset: () => new sandbox.FlowFields.Examples().RandomPreset(),
    background: () => sandbox.document.documentElement.style.backgroundColor,
    message: type => events.get('message')({ origin: sandbox.location.origin, source: sandbox.parent,
      data: { channel: 'project-display', token: 'token', type } }),
    counts: () => [paused, resumed] };
}

for (let index = 0; index < 8; index++) {
  const animated = ![4, 5, 7].includes(index);
  test(`Example ${index + 1} ${animated ? 'prepares moving thin trails' : 'renders a finished thick still'}`, async () => {
    const scene = artwork(index);
    const preset = scene.preset();
    assert.equal(preset.name, `Example${index + 1}`);
    assert.equal(preset.animated, animated);
    const started = scene.start();
    const { config, settings } = scene.options[0];
    assert.equal(config.flowWidth, preset.config.flowWidth);
    assert.equal(config.flowIntensity, preset.config.flowIntensity);
    assert.equal(config.noiseScale, preset.config.noiseScale);
    assert.equal(JSON.stringify(config.color), JSON.stringify(preset.config.color));
    assert.equal(scene.background(), preset.config.backgroundColor);
    if (animated) {
      assert.equal(settings.continuous, 'advection');
      assert.equal(settings.continuousAsyncWarmup, true);
      assert.equal(settings.continuousWarmup, 1);
      assert.equal(settings.paused, true);
      assert.equal(scene.messages.length, 0, 'preparation must finish before showing artwork');
      scene.complete();
    } else {
      assert.equal(settings.continuous, undefined);
      assert.equal(config.drawDuration, 0);
    }
    await started;
    assert.equal(scene.messages[0].message.type, 'ready');
    assert.equal(scene.messages[0].message.animated, animated);
    assert.equal(scene.messages[0].origin, 'https://example.test');
  });
}

test('a reduced-motion thin preset renders its native finished still and is not a playback scene', async () => {
  const scene = artwork(1, true);
  await scene.start();
  assert.equal(scene.options[0].config.drawDuration, 0);
  assert.equal(scene.options[0].settings.continuous, undefined);
  assert.equal(scene.messages[0].message.animated, false);
});

function page() {
  const events = new Map(), docEvents = new Map(), children = [], messages = [];
  let nextToken = 0, nextTimer = 0;
  function element() {
    const handlers = new Map(), attributes = new Map();
    return { handlers, attributes, hidden: true, disabled: false, className: '', style: {},
      setAttribute: (key, value) => attributes.set(key, value),
      addEventListener: (key, fn) => handlers.set(key, fn),
      click: () => handlers.get('click')(),
      remove() { const i = children.indexOf(this); if (i !== -1) children.splice(i, 1); },
      classList: { remove() {} },
      contentWindow: { postMessage: (message, origin) => messages.push({ message, origin }) } };
  }
  const mount = element(), motion = element(), regenerate = element(), status = element();
  mount.append = frame => children.push(frame);
  const page = { dataset: { artwork: './assets/artwork/flowfields.html' }, hasAttribute: () => true };
  const elements = { '.demo-page': page, '#demo-canvas': mount, '#motion': motion, '#regenerate': regenerate, '#motion-status': status };
  const preference = { matches: false, addEventListener() {} };
  const sandbox = { URL, URLSearchParams, console, crypto: { randomUUID: () => `token-${++nextToken}` },
    document: { baseURI: 'https://example.test/index.html', hidden: false,
      querySelector: key => elements[key], createElement: element,
      addEventListener: (key, fn) => docEvents.set(key, fn) },
    matchMedia: () => preference, addEventListener: (key, fn) => events.set(key, fn),
    setTimeout: () => ++nextTimer, clearTimeout() {},
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(display, sandbox);
  const ready = animated => {
    const frame = children.at(-1);
    events.get('message')({ source: frame.contentWindow, origin: 'https://example.test',
      data: { channel: 'project-display', token: new URL(frame.src).hash.slice(1).split('&')[0].split('=')[1], type: 'ready', animated } });
  };
  return { mount, motion, regenerate, status, children, messages, ready };
}

test('a finished preset hides playback, and regeneration keeps old art until thin preparation is ready', () => {
  const scene = page();
  assert.equal(scene.motion.hidden, true);
  assert.equal(scene.children[0].className, 'artwork-frame preparing');
  scene.ready(false);
  assert.equal(scene.motion.hidden, true);
  const previous = scene.children[0];
  scene.regenerate.click();
  assert.equal(scene.children.length, 2);
  assert.equal(scene.children[0], previous);
  assert.equal(scene.regenerate.disabled, true);
  scene.ready(true);
  assert.equal(scene.children.length, 1);
  assert.equal(scene.motion.hidden, false);
  assert.equal(scene.regenerate.disabled, false);
  assert.equal(scene.messages.at(-1).message.type, 'resume');
  scene.motion.click();
  assert.equal(scene.messages.at(-1).message.type, 'pause');
  scene.regenerate.click();
  scene.ready(false);
  assert.equal(scene.motion.hidden, true);
  assert.equal(scene.children.length, 1);
});
