import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { agentPointer } from '../scripts/agent-pointer.mjs';
import {
  buildAgentPointerEvalScript,
  parseCliArgs,
  pickTargetPageId,
} from '../scripts/run-agent-pointer.mjs';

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

function withMockDom(fn) {
  const listeners = new Map();
  let mounted = null;
  const env = {
    innerWidth: 1280,
    innerHeight: 800,
    window: {},
    document: {
      documentElement: {
        append(el) { mounted = el; },
      },
      getElementById(id) {
        return mounted && mounted.id === id && !mounted.removed ? mounted : null;
      },
      createElement: makeElement,
      addEventListener(type, listener, capture) {
        listeners.set(`${type}:${Boolean(capture)}`, listener);
      },
      removeEventListener(type, listener, capture) {
        const key = `${type}:${Boolean(capture)}`;
        if (listeners.get(key) === listener) listeners.delete(key);
      },
    },
  };
  const prev = {};
  for (const key of Object.keys(env)) {
    prev[key] = globalThis[key];
    globalThis[key] = env[key];
  }
  try {
    return fn({ env, getMounted: () => mounted });
  } finally {
    for (const key of Object.keys(env)) {
      if (prev[key] === undefined) delete globalThis[key];
      else globalThis[key] = prev[key];
    }
  }
}

test('agentPointer press with box flashes target-box, animates pulse, and renders caption', () => {
  withMockDom(({ getMounted }) => {
    const res = agentPointer('press', {
      x: 240,
      y: 360,
      box: { x: 180, y: 340, width: 220, height: 40 },
      caption: { phase: 'Thao tác', text: 'Bật toggle' },
    });
    assert.deepEqual(res, { visible: true, x: 240, y: 360 });
    const shadow = getMounted().shadowRoot;
    const pointer = shadow.querySelector('.pointer');
    const pulse = shadow.querySelector('.pulse');
    const targetBox = shadow.querySelector('.target-box');
    const caption = shadow.querySelector('.caption');

    assert.equal(pointer.style.left, '240px');
    assert.equal(pointer.style.top, '360px');
    assert.equal(pulse.animated, true);
    assert.equal(targetBox.hidden, false);
    assert.equal(targetBox.style.left, '178px');
    assert.equal(targetBox.style.top, '338px');
    assert.equal(targetBox.style.width, '224px');
    assert.equal(targetBox.style.height, '44px');
    assert.equal(targetBox.style.opacity, '1');
    assert.equal(caption.hidden, false);
    assert.equal(caption.querySelector('.phase').textContent, 'Thao tác');
    assert.equal(caption.querySelector('.text').textContent, 'Bật toggle');
  });
});

test('parseCliArgs parses attach, caption, press with box, clear, and rejects invalid inputs', () => {
  assert.deepEqual(
    parseCliArgs(['attach', '--phase', 'Mục tiêu', '--text', 'Kiểm tra', '--placement', 'top', '--url', 'admin.shopify.com']),
    {
      action: 'attach',
      target: { caption: { phase: 'Mục tiêu', text: 'Kiểm tra', placement: 'top' } },
      url: 'admin.shopify.com',
      pageId: undefined,
    }
  );

  assert.deepEqual(
    parseCliArgs(['caption', '--phase', 'Quan sát được', '--text', 'Đã bật']),
    {
      action: 'caption',
      target: { phase: 'Quan sát được', text: 'Đã bật' },
      url: undefined,
      pageId: undefined,
    }
  );

  assert.deepEqual(
    parseCliArgs(['press', '--x', '240', '--y', '360', '--box', '180,340,220,40', '--phase', 'Thao tác', '--text', 'Bật toggle']),
    {
      action: 'press',
      target: {
        x: 240,
        y: 360,
        box: { x: 180, y: 340, width: 220, height: 40 },
        caption: { phase: 'Thao tác', text: 'Bật toggle' },
      },
      url: undefined,
      pageId: undefined,
    }
  );

  assert.deepEqual(
    parseCliArgs(['clear', '--page-id', '9']),
    { action: 'clear', target: {}, url: undefined, pageId: 9 }
  );

  assert.throws(() => parseCliArgs(['bogus']), /Action must be one of/);
  assert.throws(() => parseCliArgs(['press', '--box', '1,2,0,10']), /Invalid --box dimensions/);
  assert.throws(() => parseCliArgs(['press', '--box', '1,2,3']), /Invalid --box value/);
});

test('pickTargetPageId matches by url, explicit page-id, selected fallback, and cross-process fallback', () => {
  const pages = [
    '1: Partner Dashboard (https://dev.shopify.com/dashboard/129364052/stores)',
    '4: Wi BOGO+ (https://admin.shopify.com/store/production-ykwcxpee/apps/discos) [selected]',
    '7: https://example.myshopify.com/products/test',
  ].join('\n');

  assert.deepEqual(pickTargetPageId(pages, { url: 'example.myshopify.com' }), {
    pageId: 7,
    url: 'https://example.myshopify.com/products/test',
  });
  assert.deepEqual(pickTargetPageId(pages, { pageId: 1 }), {
    pageId: 1,
    url: 'https://dev.shopify.com/dashboard/129364052/stores',
  });
  assert.deepEqual(pickTargetPageId(pages), {
    pageId: 4,
    url: 'https://admin.shopify.com/store/production-ykwcxpee/apps/discos',
  });
  assert.deepEqual(pickTargetPageId(pages, { pageId: 99 }), {
    pageId: 4,
    url: 'https://admin.shopify.com/store/production-ykwcxpee/apps/discos',
  });
});

test('buildAgentPointerEvalScript evaluates cleanly and renders initial attach caption', () => {
  const script = buildAgentPointerEvalScript('attach', {
    caption: { phase: 'Mục tiêu', text: 'Test' },
  });
  withMockDom(({ env, getMounted }) => {
    const fn = vm.runInNewContext(`(${script})`, env);
    const result = fn();
    assert.deepEqual({ ...result }, { visible: true, attached: true });
    const caption = getMounted().shadowRoot.querySelector('.caption');
    assert.equal(caption.hidden, false);
    assert.equal(caption.querySelector('.phase').textContent, 'Mục tiêu');
    assert.equal(caption.querySelector('.text').textContent, 'Test');
  });
});
