export function agentPointer(action, target = {}) {
  const id = 'hstack-agent-recording-pointer';
  let marker = document.getElementById(id);
  if (marker && marker.dataset.hstackRecordingPointer !== '1') throw Error('Pointer marker ID is occupied.');
  if (action === 'clear') {
    window.__hstackAgentPointerCleanup?.();
    delete window.__hstackAgentPointerCleanup;
    marker?.remove();
    return { visible: false };
  }
  if (!['attach', 'move', 'press', 'caption'].includes(action)) throw Error('Unknown pointer action.');
  const caption = action === 'caption' ? target : target.caption;
  if (caption && (typeof caption.phase !== 'string' || !caption.phase.trim() ||
      typeof caption.text !== 'string' || !caption.text.trim())) {
    throw Error('Provide a recording phase and a short caption.');
  }
  let { x, y } = target;
  if (typeof target.selector === 'string') {
    const matches = document.querySelectorAll(target.selector);
    if (matches.length !== 1) throw Error('Pointer requires one visible target.');
    const rect = matches[0].getBoundingClientRect();
    if (!rect.width || !rect.height) throw Error('Pointer target has no visible bounds.');
    x = (Math.max(0, rect.left) + Math.min(innerWidth, rect.right)) / 2;
    y = (Math.max(0, rect.top) + Math.min(innerHeight, rect.bottom)) / 2;
    if (rect.right <= 0 || rect.left >= innerWidth || rect.bottom <= 0 || rect.top >= innerHeight) {
      throw Error('Pointer target is outside the viewport.');
    }
  }
  if ((action === 'move' || action === 'press') && (!Number.isFinite(x) || !Number.isFinite(y) ||
      x < 0 || y < 0 || x >= innerWidth || y >= innerHeight)) {
    throw Error('Pointer coordinates are outside the viewport.');
  }
  if (marker && !marker.shadowRoot) {
    marker.remove();
    marker = null;
  }
  if (!marker) {
    marker = document.createElement('div');
    marker.id = id;
    marker.dataset.hstackRecordingPointer = '1';
    marker.setAttribute('aria-hidden', 'true');
    marker.style.cssText = 'all:initial;display:block;position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
    const shadow = marker.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<style>
      :host { --arrow: polygon(0 0, 0 100%, 29% 72%, 48% 100%, 75% 85%, 53% 59%, 99% 59%); }
      [hidden] { display: none !important; }
      .target-box { position: fixed; border: 2px solid #7548ff; background: rgba(117, 72, 255, 0.12);
        border-radius: 6px; box-sizing: border-box; transition: opacity 220ms ease-out; opacity: 0; pointer-events: none; }
      .pointer { position: absolute; left: 35%; top: 45%; width: 26px; height: 28px;
        transition: left 180ms cubic-bezier(0.22, 1, 0.36, 1), top 180ms cubic-bezier(0.22, 1, 0.36, 1); }
      .pointer::before, .pointer::after { content: ''; position: absolute; clip-path: var(--arrow); }
      .pointer::before { inset: -2px; background: #fff; }
      .pointer::after { inset: 0; background: #6b38dc; }
      .name { position: absolute; top: 23px; left: 22px; padding: 3px 7px; border-radius: 5px;
        background: #492391; color: #fff; font: 700 13px/1.2 system-ui, sans-serif; white-space: nowrap; }
      .pointer[data-left] .name { left: auto; right: 11px; }
      .pointer[data-above] .name { top: auto; bottom: 22px; }
      .pulse { position: absolute; left: -17px; top: -17px; width: 34px; height: 34px;
        box-sizing: border-box; border: 4px solid #7548ff; border-radius: 50%; opacity: 0; }
      .caption { position: absolute; bottom: 12px; left: 50%; transform: translateX(-50%);
        max-width: min(80%, 900px); box-sizing: border-box; width: max-content;
        border: 1px solid #526780; border-radius: 10px; padding: 9px 15px;
        background: #182a40; color: #fff; overflow-wrap: anywhere;
        font: 650 clamp(15px, 1.8vw, 22px)/1.25 system-ui, sans-serif; }
      .caption[data-top] { top: 12px; bottom: auto; }
      .phase { display: block; margin-bottom: 3px; color: #a8dcd1; font-size: .73em; }
    </style><div class="target-box" hidden></div>
    <div class="pointer" hidden><span class="name">Benny</span><span class="pulse"></span></div>
    <div class="caption" hidden><span class="phase"></span><span class="text"></span></div>`;
    document.documentElement.append(marker);
  }
  const shadow = marker.shadowRoot;
  const pointer = shadow.querySelector('.pointer');
  const nameEl = shadow.querySelector('.name');
  if (typeof target.label === 'string' && target.label.trim()) {
    nameEl.textContent = target.label.trim();
  }
  const targetBox = shadow.querySelector('.target-box');
  let boxTimer;

  const showPointerAt = (px, py, withPulse = false) => {
    if (!Number.isFinite(px) || !Number.isFinite(py) || px < 0 || py < 0 || px >= innerWidth || py >= innerHeight) return;
    pointer.hidden = false;
    pointer.style.left = px + 'px';
    pointer.style.top = py + 'px';
    pointer.toggleAttribute('data-left', px > innerWidth - 92);
    pointer.toggleAttribute('data-above', py > innerHeight - 53);
    if (withPulse) {
      const pulse = shadow.querySelector('.pulse');
      for (const animation of pulse.getAnimations()) animation.cancel();
      pulse.animate([{ opacity: .9, transform: 'scale(.7)' }, { opacity: 0, transform: 'scale(2)' }],
        { duration: 700, easing: 'ease-out' });
    }
  };

  const flashTargetRect = rect => {
    if (!targetBox || !rect || typeof rect !== 'object') return;
    const left = rect.left ?? rect.x;
    const top = rect.top ?? rect.y;
    const { width, height } = rect;
    if (![left, top, width, height].every(Number.isFinite)) return;
    if (width <= 0 || height <= 0 || width > innerWidth * 0.9 || height > innerHeight * 0.9) return;
    targetBox.hidden = false;
    targetBox.style.left = Math.max(0, left - 2) + 'px';
    targetBox.style.top = Math.max(0, top - 2) + 'px';
    targetBox.style.width = (width + 4) + 'px';
    targetBox.style.height = (height + 4) + 'px';
    targetBox.style.opacity = '1';
    clearTimeout(boxTimer);
    boxTimer = setTimeout(() => { targetBox.style.opacity = '0'; }, 650);
  };

  const flashTargetBox = el => {
    if (!el || typeof el.getBoundingClientRect !== 'function') return;
    flashTargetRect(el.getBoundingClientRect());
  };

  if (action === 'move' || action === 'press') {
    showPointerAt(x, y, action === 'press');
    if (target.box && typeof target.box === 'object') {
      flashTargetRect(target.box);
    }
  } else if (action === 'attach') {
    window.__hstackAgentPointerCleanup?.();
    const resolveCoords = e => {
      let cx = e.clientX;
      let cy = e.clientY;
      if ((!cx && !cy) && e.target && typeof e.target.getBoundingClientRect === 'function') {
        const rect = e.target.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          cx = (Math.max(0, rect.left) + Math.min(innerWidth, rect.right)) / 2;
          cy = (Math.max(0, rect.top) + Math.min(innerHeight, rect.bottom)) / 2;
        }
      }
      return [cx, cy];
    };
    const onMove = e => showPointerAt(e.clientX, e.clientY, false);
    const onPress = e => {
      const [cx, cy] = resolveCoords(e);
      showPointerAt(cx, cy, true);
      flashTargetBox(e.target);
    };
    const onFocus = e => {
      if (!e.target || typeof e.target.getBoundingClientRect !== 'function') return;
      const rect = e.target.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const cx = (Math.max(0, rect.left) + Math.min(innerWidth, rect.right)) / 2;
        const cy = (Math.max(0, rect.top) + Math.min(innerHeight, rect.bottom)) / 2;
        showPointerAt(cx, cy, false);
        flashTargetBox(e.target);
      }
    };
    document.addEventListener('pointermove', onMove, true);
    document.addEventListener('pointerdown', onPress, true);
    document.addEventListener('click', onPress, true);
    document.addEventListener('focusin', onFocus, true);
    window.__hstackAgentPointerCleanup = () => {
      clearTimeout(boxTimer);
      document.removeEventListener('pointermove', onMove, true);
      document.removeEventListener('pointerdown', onPress, true);
      document.removeEventListener('click', onPress, true);
      document.removeEventListener('focusin', onFocus, true);
    };
    if (Number.isFinite(x) && Number.isFinite(y)) showPointerAt(x, y, false);
  }
  if (caption) {
    const box = shadow.querySelector('.caption');
    box.querySelector('.phase').textContent = caption.phase.trim();
    box.querySelector('.text').textContent = caption.text.trim();
    box.toggleAttribute('data-top', caption.placement === 'top');
    box.hidden = false;
  }
  if (action === 'attach') return { visible: true, attached: true };
  return action === 'caption' ? { visible: true, caption: true } : { visible: true, x, y };
}
