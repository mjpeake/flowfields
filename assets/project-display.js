/* Controls for a standalone artwork frame; rendering stays in the project bundle. */
(() => {
  const page = document.querySelector('.demo-page');
  const url = new URL(page.dataset.artwork, document.baseURI);
  const supportsMotion = page.hasAttribute('data-animated');
  const mount = document.querySelector('#demo-canvas');
  const playButton = document.querySelector('#motion');
  const regenerateButton = document.querySelector('#regenerate');
  const status = document.querySelector('#motion-status');
  const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
  const icons = {
    play: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M8 4.5a1 1 0 0 1 1.5-.86l11 6.5a1 1 0 0 1 0 1.72l-11 6.5A1 1 0 0 1 8 17.5Z"/></svg>',
    pause: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor"/><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor"/></svg>'
  };
  let active, loading, timeout;
  let paused = motionPreference.matches;

  function updateControls() {
    mount.setAttribute('aria-busy', String(Boolean(loading)));
    regenerateButton.disabled = Boolean(loading);
    if (!supportsMotion) return;
    playButton.hidden = !active?.animated || motionPreference.matches;
    playButton.disabled = Boolean(loading) || !active?.animated;
    const label = paused ? 'Resume animation' : 'Pause animation';
    playButton.innerHTML = paused ? icons.play : icons.pause;
    playButton.setAttribute('aria-label', label);
    playButton.title = label;
  }

  function send(scene, type) {
    if (scene?.animated) scene.frame.contentWindow.postMessage({ channel: 'project-display', token: scene.token, type }, url.origin);
  }

  function applyMotion() {
    updateControls();
    send(active, paused || document.hidden || loading ? 'pause' : 'resume');
  }

  function fail(scene) {
    if (loading !== scene) return;
    clearTimeout(timeout);
    scene.frame.remove();
    loading = undefined;
    status.textContent = 'The artwork could not load. Try Regenerate artwork or reload the page.';
    status.hidden = false;
    applyMotion();
  }

  function armTimeout(scene) {
    clearTimeout(timeout);
    if (scene && !document.hidden) timeout = setTimeout(() => fail(scene), 20000);
  }

  function loadArtwork(regenerating = false) {
    clearTimeout(timeout);
    loading?.frame.remove();
    send(active, 'pause');
    status.hidden = Boolean(active);
    status.textContent = active ? '' : 'Preparing artwork…';
    const token = window.crypto.randomUUID();
    const source = new URL(url);
    source.hash = new URLSearchParams({ displayToken: token, paused: '1' });
    const frame = document.createElement('iframe');
    frame.className = 'artwork-frame preparing';
    frame.title = 'Artwork preview';
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    const scene = { frame, token, regenerating };
    loading = scene;
    mount.append(frame);
    frame.src = source.href;
    armTimeout(scene);
    updateControls();
  }

  window.addEventListener('message', event => {
    const scene = loading;
    const message = event.data;
    if (!scene || event.origin !== url.origin || event.source !== scene.frame.contentWindow ||
        message?.channel !== 'project-display' || message.token !== scene.token) return;
    if (message.type === 'error') return fail(scene);
    if (message.type !== 'ready') return;
    clearTimeout(timeout);
    active?.frame.remove();
    active = { ...scene, animated: supportsMotion && message.animated === true };
    loading = undefined;
    active.frame.classList.remove('preparing');
    status.hidden = true;
    status.textContent = '';
    if (scene.regenerating) paused = motionPreference.matches;
    applyMotion();
  });

  if (supportsMotion) {
    playButton.addEventListener('click', () => { paused = !paused; applyMotion(); });
    motionPreference.addEventListener('change', event => { paused = event.matches; applyMotion(); });
    document.addEventListener('visibilitychange', () => { armTimeout(loading); applyMotion(); });
    window.addEventListener('pagehide', () => send(active, 'pause'));
    window.addEventListener('pageshow', applyMotion);
  }
  regenerateButton.hidden = false;
  regenerateButton.addEventListener('click', () => loadArtwork(true));
  loadArtwork();
})();
