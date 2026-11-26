export function agentPointer(action, target) {
  const id = 'hstack-agent-recording-pointer';
  let marker = document.getElementById(id);
  if (marker && marker.dataset.hstackRecordingPointer !== '1') throw Error('Pointer marker ID is occupied.');
  if (action === 'clear') {
    marker?.remove();
    return { visible: false };
  }
  if (!['move', 'press'].includes(action)) throw Error('Unknown pointer action.');
  let x = target?.x;
  let y = target?.y;
  if (typeof target?.selector === 'string') {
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
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) {
    throw Error('Pointer coordinates are outside the viewport.');
  }
  if (!marker) {
    marker = document.createElement('div');
    marker.id = id;
    marker.dataset.hstackRecordingPointer = '1';
    marker.setAttribute('aria-hidden', 'true');
    const shadow = marker.attachShadow({ mode: 'closed' });
    const label = document.createElement('span');
    label.textContent = 'Agent';
    label.style.cssText = 'position:absolute;left:13px;top:9px;padding:2px 5px;background:#342087;color:white;border-radius:4px;font:600 11px sans-serif;white-space:nowrap;';
    shadow.append(label);
    document.documentElement.append(marker);
  }
  marker.style.cssText = 'all:initial;position:fixed;z-index:2147483647;pointer-events:none;box-sizing:border-box;width:18px;height:18px;border:3px solid white;border-radius:50%;background:#7548ff;transform:translate(-50%,-50%);transition:left 100ms ease-out,top 100ms ease-out;left:' + x + 'px;top:' + y + 'px;box-shadow:' + (action === 'press' ? '0 0 0 10px #7548ff99' : '0 0 0 2px #342087') + ';';
  return { visible: true, x, y };
}
