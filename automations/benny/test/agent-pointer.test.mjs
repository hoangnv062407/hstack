import assert from 'node:assert/strict';
import test from 'node:test';
import { agentPointer } from '../scripts/agent-pointer.mjs';

function makeElement(tagName) {
  const attrs = new Map();
  const children = [];
  const el = {
    tagName,
    id: '',
    hidden: false,
    dataset: {},
    style: { cssText: '' },
    children,
    shadowRoot: null,
    setAttribute(k, v) { attrs.set(k, String(v)); },
    toggleAttribute(k, force) {
      if (force) attrs.set(k, '');
      else attrs.delete(k);
    },
    getAttribute(k) { return attrs.get(k) ?? null; },
    append(...nodes) { children.push(...nodes); },
    remove() { el.removed = true; },
    getAnimations() { return []; },
    animate() { el.animated = true; },
    attachShadow() {
      const targetBox = makeElement('div');
      const pointer = makeElement('div');
      const name = makeElement('span');
      const pulse = makeElement('span');
      const caption = makeElement('div');
      const phase = makeElement('span');
      const text = makeElement('span');
      const root = {
        innerHTML: '',
        querySelector(sel) {
          return {
            '.target-box': targetBox,
            '.pointer': pointer,
            '.name': name,
            '.pulse': pulse,
            '.caption': caption,
            '.phase': phase,
            '.text': text,
          }[sel] ?? null;
        },
      };
      caption.querySelector = root.querySelector;
      el.shadowRoot = root;
      return root;
    },
  };
  return el;
}

test('agentPointer attach tracks pointerdown events and clear removes listeners', () => {
  const listeners = new Map();
  let mounted = null;

  globalThis.innerWidth = 1280;
  globalThis.innerHeight = 800;
  globalThis.window = {};
  globalThis.document = {
    documentElement: {
      append(el) { mounted = el; },
    },
    getElementById(id) {
      return mounted && mounted.id === id && !mounted.removed ? mounted : null;
    },
    createElement: makeElement,
    addEventListener(type, fn, capture) {
      listeners.set(`${type}:${Boolean(capture)}`, fn);
    },
    removeEventListener(type, fn, capture) {
      const key = `${type}:${Boolean(capture)}`;
      if (listeners.get(key) === fn) listeners.delete(key);
    },
  };

  try {
    const attached = agentPointer('attach', { caption: { phase: 'Mục tiêu', text: 'Test attach' } });
    assert.deepEqual(attached, { visible: true, attached: true });
    assert.equal(typeof globalThis.window.__hstackAgentPointerCleanup, 'function');
    assert.equal(listeners.size, 4);

    const onPointerDown = listeners.get('pointerdown:true');
    assert.equal(typeof onPointerDown, 'function');

    const fakeTarget = {
      getBoundingClientRect: () => ({ left: 100, top: 120, right: 220, bottom: 160, width: 120, height: 40 }),
    };
    onPointerDown({ clientX: 160, clientY: 140, target: fakeTarget });

    const pointer = mounted.shadowRoot.querySelector('.pointer');
    const pulse = mounted.shadowRoot.querySelector('.pulse');
    const targetBox = mounted.shadowRoot.querySelector('.target-box');
    assert.equal(pointer.style.left, '160px');
    assert.equal(pointer.style.top, '140px');
    assert.equal(pulse.animated, true);
    assert.equal(targetBox.style.opacity, '1');

    const cleared = agentPointer('clear');
    assert.deepEqual(cleared, { visible: false });
    assert.equal(listeners.size, 0);
    assert.equal(globalThis.window.__hstackAgentPointerCleanup, undefined);
    assert.equal(mounted.removed, true);
  } finally {
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.innerWidth;
    delete globalThis.innerHeight;
  }
});
