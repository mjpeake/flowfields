// Keep the native artwork engine in its isolated display frame.
(function () {
  const params = new URLSearchParams(location.hash.slice(1));
  const token = params.get('displayToken');
  const send = type => parent.postMessage({ channel: 'project-display', token, type }, location.origin);
  let controller;
  window.addEventListener('error', () => send('error'));
  window.addEventListener('message', event => {
    if (event.source !== parent || event.origin !== location.origin ||
        event.data?.channel !== 'project-display' || event.data.token !== token) return;
    if (event.data.type === 'pause') controller?.pause();
    if (event.data.type === 'resume') controller?.resume();
  });
  document.addEventListener('DOMContentLoaded', () => {
    const examples = new FlowFields.Examples();
    controller = FlowFields.FlowField('flowfield', examples.Random(), {
      paused: params.get('paused') === '1'
    });
    send(controller ? 'ready' : 'error');
  });
  window.addEventListener('pagehide', event => {
    if (event.persisted) controller?.pause();
    else controller?.destroy();
  });
})();
