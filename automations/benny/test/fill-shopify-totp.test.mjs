import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

import {
  buildInlineFillScript,
  decodeBase32,
  generateTotp,
  loadTotpSecret,
  parseTotpConfig,
  pickAuthPageId,
} from '../scripts/fill-shopify-totp.mjs';

test('generateTotp matches RFC 6238 SHA1 test vector at t=59s', () => {
  // RFC 6238 test vector for ASCII "12345678901234567890" -> Base32 GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  const cfg6 = parseTotpConfig(secret);
  const res6 = generateTotp(cfg6, 59_000);
  assert.equal(res6.code, '287082');

  const cfg8 = parseTotpConfig(`otpauth://totp/Shopify:test?secret=${secret}&digits=8&period=30&algorithm=SHA1`);
  const res8 = generateTotp(cfg8, 59_000);
  assert.equal(res8.code, '94287082');
});

test('parseTotpConfig handles spaces/hyphens, otpauth URIs, and rejects invalid inputs', () => {
  const spaced = parseTotpConfig('gezd gnbv-gy3t qojq gezd gnbv-gy3t qojq====');
  assert.equal(spaced.digits, 6);
  assert.equal(spaced.period, 30);
  assert.equal(spaced.algorithm, 'SHA1');
  assert.equal(decodeBase32('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ').toString('ascii'), '12345678901234567890');

  const uri = parseTotpConfig(
    'otpauth://totp/Shopify:hoangnv%40agapicommerce.com?secret=GEZDGNBVGY3TQOJQ&digits=8&period=60&algorithm=SHA256'
  );
  assert.equal(uri.digits, 8);
  assert.equal(uri.period, 60);
  assert.equal(uri.algorithm, 'SHA256');

  assert.throws(() => parseTotpConfig(''));
  assert.throws(() => parseTotpConfig('NOT-VALID-BASE32!@#'));
  assert.throws(() => parseTotpConfig('otpauth://totp/Test?secret=GEZDGNBV&digits=7'));
  assert.throws(() => parseTotpConfig('otpauth://totp/Test?secret=GEZDGNBV&algorithm=MD5'));
});

test('loadTotpSecret follows priority: env > shopify-totp.secret > cs-dashboard.env > watch.env', () => {
  const fakeLocalAppData = mkdtempSync(join(tmpdir(), 'totp-test-'));
  try {
    const dir = join(fakeLocalAppData, 'hstack-helpscout');
    mkdirSync(dir, { recursive: true });

    assert.equal(loadTotpSecret({ LOCALAPPDATA: fakeLocalAppData }, { repoEnvPath: null }), null);

    writeFileSync(
      join(dir, 'watch.env'),
      '# comment\nHSTACK_SHOPIFY_TOTP_SECRET="WATCHSECRET23456"\n',
      'utf8'
    );
    assert.deepEqual(loadTotpSecret({ LOCALAPPDATA: fakeLocalAppData }, { repoEnvPath: null }), {
      raw: 'WATCHSECRET23456',
      source: join(dir, 'watch.env'),
    });

    writeFileSync(
      join(dir, 'cs-dashboard.env'),
      "export HSTACK_SHOPIFY_TOTP_SECRET='CSSECRET23456789'\n",
      'utf8'
    );
    assert.deepEqual(loadTotpSecret({ LOCALAPPDATA: fakeLocalAppData }, { repoEnvPath: null }), {
      raw: 'CSSECRET23456789',
      source: join(dir, 'cs-dashboard.env'),
    });

    writeFileSync(
      join(dir, 'shopify-totp.secret'),
      '# shopify secret\n\nFILESECRET234567\n',
      'utf8'
    );
    assert.deepEqual(loadTotpSecret({ LOCALAPPDATA: fakeLocalAppData }, { repoEnvPath: null }), {
      raw: 'FILESECRET234567',
      source: join(dir, 'shopify-totp.secret'),
    });

    assert.deepEqual(
      loadTotpSecret(
        {
          LOCALAPPDATA: fakeLocalAppData,
          HSTACK_SHOPIFY_TOTP_SECRET: 'ENVSECRET2345678',
        },
        { repoEnvPath: null }
      ),
      {
        raw: 'ENVSECRET2345678',
        source: 'env:HSTACK_SHOPIFY_TOTP_SECRET',
      }
    );
  } finally {
    rmSync(fakeLocalAppData, { recursive: true, force: true });
  }
});

test('loadTotpSecret reads repo .env and HSTACK_ENV_FILE before LOCALAPPDATA fallback', () => {
  const root = mkdtempSync(join(tmpdir(), 'totp-repo-env-'));
  try {
    const localAppData = join(root, 'local');
    const stateDir = join(localAppData, 'hstack-helpscout');
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(join(stateDir, 'shopify-totp.secret'), 'FILESECRET234567\n', 'utf8');

    const repoEnv = join(root, '.env');
    writeFileSync(repoEnv, 'HSTACK_SHOPIFY_TOTP_SECRET="REPOENVSECRET234"\n', 'utf8');
    assert.deepEqual(loadTotpSecret({ LOCALAPPDATA: localAppData }, { repoEnvPath: repoEnv }), {
      raw: 'REPOENVSECRET234',
      source: repoEnv,
    });

    const explicitEnv = join(root, 'custom.env');
    writeFileSync(explicitEnv, 'HSTACK_SHOPIFY_TOTP_SECRET="EXPLICITENV23456"\n', 'utf8');
    assert.deepEqual(
      loadTotpSecret({ LOCALAPPDATA: localAppData, HSTACK_ENV_FILE: explicitEnv }, { repoEnvPath: repoEnv }),
      {
        raw: 'EXPLICITENV23456',
        source: explicitEnv,
      }
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('pickAuthPageId prefers verification challenge tabs and supports explicit pageId', () => {
  const pages = [
    '## Pages',
    '1: Help Scout (https://secure.helpscout.net/conversation/123) [selected]',
    '2: production · Home · Shopify (https://admin.shopify.com/store/production-ykwcxpee)',
    '3: Verify your identity (https://admin.shopify.com/challenges/user_verification)',
  ].join('\n');

  assert.deepEqual(pickAuthPageId(pages), {
    pageId: 3,
    origin: 'https://admin.shopify.com',
  });

  assert.deepEqual(pickAuthPageId(pages, '2'), { pageId: 2 });
  assert.deepEqual(pickAuthPageId(pages, '8'), {
    pageId: 3,
    origin: 'https://admin.shopify.com',
  });
  assert.equal(pickAuthPageId('1: Example (https://example.com)'), null);
});

test('pickAuthPageId detects untitled bare-URL verification challenge tabs', () => {
  const pages = [
    '## Pages',
    '5: https://admin.shopify.com/challenges/user_verification?token=abc&return_url=https%3A%2F%2Fadmin.shopify.com%2Fstore%2Fproduction-ykwcxpee',
    '7: hoang2nd · Wi BOGO+ · Shopify (https://admin.shopify.com/store/hoang2nd/apps/discos-smart-bogo-cart-upsell/app/campaigns/multipack)',
  ].join('\n');

  assert.deepEqual(pickAuthPageId(pages), {
    pageId: 5,
    origin: 'https://admin.shopify.com',
  });
  assert.deepEqual(pickAuthPageId(pages, '5'), { pageId: 5 });

  const selectedBare = [
    '## Pages',
    '7: hoang2nd · Wi BOGO+ · Shopify (https://admin.shopify.com/store/hoang2nd)',
    '5: https://admin.shopify.com/challenges/user_verification?token=abc [selected]',
  ].join('\n');
  assert.deepEqual(pickAuthPageId(selectedBare), {
    pageId: 5,
    origin: 'https://admin.shopify.com',
  });
});

test('buildInlineFillScript produces a zero-arg function that fills the OTP input', () => {
  const script = buildInlineFillScript('123456');
  assert.match(script, /^\(\) => \(/);
  assert.ok(script.includes('"123456"'));

  const otpInput = {
    type: 'text',
    name: 'otp',
    id: 'otp',
    placeholder: '',
    autocomplete: 'one-time-code',
    maxLength: 6,
    inputMode: 'numeric',
    disabled: false,
    readOnly: false,
    value: '',
    style: { outline: '' },
    getAttribute: () => null,
    getBoundingClientRect: () => ({ width: 120, height: 40 }),
    focus() {},
    dispatchEvent() {},
  };

  function FakeHTMLInputElement() {}
  Object.defineProperty(FakeHTMLInputElement.prototype, 'value', {
    configurable: true,
    set(v) {
      this._assigned = v;
    },
  });

  const windowObj = {
    HTMLInputElement: FakeHTMLInputElement,
  };
  windowObj.top = windowObj;

  const result = vm.runInNewContext(`(${script})()`, {
    window: windowObj,
    location: { origin: 'https://admin.shopify.com' },
    document: { querySelectorAll: () => [otpInput] },
    KeyboardEvent: function () {},
    Event: function () {},
    setTimeout: () => {},
  });

  assert.deepEqual({ ...result }, { ok: true, reason: 'filled' });
  assert.equal(otpInput._assigned, '123456');
});
