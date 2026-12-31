// Keep the native artwork engine in its isolated display frame.
(function () {
  const params = new URLSearchParams(location.hash.slice(1));
  const token = params.get('displayToken');
  const send = (type, details = {}) => parent.postMessage({ channel: 'project-display', token, type, ...details }, location.origin);
  let controller;
  let requestedPause = params.get('paused') === '1';
  window.addEventListener('error', () => send('error'));
  window.addEventListener('message', event => {
    if (event.source !== parent || event.origin !== location.origin ||
        event.data?.channel !== 'project-display' || event.data.token !== token) return;
    if (event.data.type === 'pause') { requestedPause = true; controller?.pause(); }
    if (event.data.type === 'resume') { requestedPause = false; controller?.resume(); }
  });
  document.addEventListener('DOMContentLoaded', async () => {
    const { config, animated } = new FlowFields.Examples().RandomPreset();
    const motion = animated && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.documentElement.style.backgroundColor = config.backgroundColor;
    if (!motion) config.drawDuration = 0;
    controller = FlowFields.FlowField('flowfield', config, motion ? {
      // Keep the preset's authored colours, line width, noise and opacity.
      // Scale its relative density against the approved showcase Example2.
      continuous: 'advection',
      continuousSpeed: .52,
      continuousDensity: Math.min(4, Math.max(.5, config.flowDensity * 2.3 / .95)),
      continuousWarmup: 1,
      continuousPersistence: 14.7,
      continuousEvolution: .035,
      continuousTurns: 1.65,
      continuousDirectCanvas: true,
      continuousAsyncWarmup: true,
      paused: requestedPause
    } : { paused: true });
    if (!controller) return send('error');
    if (controller.ready && !await controller.ready) return;
    // The parent reveals only the completed field, not the pre-render batches.
    send('ready', { animated: motion });
  });
  window.addEventListener('pagehide', event => {
    if (event.persisted) controller?.pause();
    else controller?.destroy();
  });
  window.addEventListener('pageshow', () => { if (!requestedPause) controller?.resume(); });
})();
