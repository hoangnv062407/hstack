import assert from 'node:assert/strict';
import test from 'node:test';
import { extractReturnSlug, findChallengePage, findExistingAdminPage, normalizeShopSlug, parseSelectedPageId } from '../scripts/open-shopify-admin.mjs';

test('normalizeShopSlug extracts clean store slug from domains and URLs', () => {
  assert.equal(normalizeShopSlug('production-ykwcxpee.myshopify.com'), 'production-ykwcxpee');
  assert.equal(normalizeShopSlug('https://99759f-0d.myshopify.com/admin'), '99759f-0d');
  assert.equal(normalizeShopSlug('  Aleph-Editora  '), 'aleph-editora');
  assert.throws(() => normalizeShopSlug(''));
  assert.throws(() => normalizeShopSlug('not a valid slug!'));
});

test('findExistingAdminPage finds matching admin.shopify.com tab', () => {
  const pages = [
    '## Pages',
    '1: Help Scout (https://secure.helpscout.net/conversation/123) [selected]',
    '2: Home (https://admin.shopify.com/store/production-ykwcxpee/apps)',
    '3: Other (https://admin.shopify.com/store/other-shop)',
  ].join('\n');

  assert.deepEqual(findExistingAdminPage(pages, 'production-ykwcxpee'), {
    pageId: 2,
    url: 'https://admin.shopify.com/store/production-ykwcxpee/apps',
  });
  assert.equal(findExistingAdminPage(pages, 'missing-shop'), null);
});

test('parseSelectedPageId extracts selected page or dev.shopify.com fallback', () => {
  const selectedPages = [
    '## Pages',
    '1: Other (https://example.com)',
    '4: Partner Stores (https://dev.shopify.com/dashboard/129364052/stores?searchTerm=hoang2nd) [selected]',
  ].join('\n');
  assert.equal(parseSelectedPageId(selectedPages), 4);

  const fallbackPages = [
    '## Pages',
    '7: Partner Stores (https://dev.shopify.com/dashboard/129364052/stores)',
  ].join('\n');
  assert.equal(parseSelectedPageId(fallbackPages), 7);
  assert.equal(parseSelectedPageId('1: Example (https://example.com)'), null);
});

test('extractReturnSlug resolves redirected store slug from challenge return_url', () => {
  const challengeUrl = 'https://admin.shopify.com/challenges/user_verification?token=abc&return_url=https%3A%2F%2Fadmin.shopify.com%2Fstore%2Fminicoton-prod';
  assert.equal(extractReturnSlug(challengeUrl), 'minicoton-prod');
  assert.equal(extractReturnSlug('https://admin.shopify.com/challenges/user_verification'), null);
  assert.equal(extractReturnSlug('https://admin.shopify.com/challenges/user_verification?return_url=https%3A%2F%2Fevil.example%2Fstore%2Ffoo'), null);
});

test('findChallengePage, findExistingAdminPage, and parseSelectedPageId handle bare-URL lines', () => {
  const bareChallengePages = [
    '## Pages',
    '1: production (https://production-ykwcxpee.myshopify.com/) [selected]',
    '5: https://admin.shopify.com/challenges/user_verification?token=abc&return_url=https%3A%2F%2Fadmin.shopify.com%2Fstore%2Fproduction-ykwcxpee',
  ].join('\n');
  assert.deepEqual(findChallengePage(bareChallengePages), {
    pageId: 5,
    url: 'https://admin.shopify.com/challenges/user_verification?token=abc&return_url=https%3A%2F%2Fadmin.shopify.com%2Fstore%2Fproduction-ykwcxpee',
  });

  const selectedBareChallenge = [
    '## Pages',
    '5: https://admin.shopify.com/challenges/user_verification?token=abc [selected]',
  ].join('\n');
  assert.deepEqual(findChallengePage(selectedBareChallenge), {
    pageId: 5,
    url: 'https://admin.shopify.com/challenges/user_verification?token=abc',
  });

  const bareAdminAndDev = [
    '## Pages',
    '4: https://dev.shopify.com/dashboard/129364052/stores?searchTerm=production-ykwcxpee',
    '8: https://admin.shopify.com/store/production-ykwcxpee/themes',
  ].join('\n');
  assert.equal(parseSelectedPageId(bareAdminAndDev), 4);
  assert.deepEqual(findExistingAdminPage(bareAdminAndDev, 'production-ykwcxpee'), {
    pageId: 8,
    url: 'https://admin.shopify.com/store/production-ykwcxpee/themes',
  });
});
