import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strings as en, lang } from '../../js/i18n.js';
import { strings as el } from '../../js/i18n-el.js';

// Said the same in both languages: names, prices, links and signs.
const SAME = ['app.name', 'home.title', 'home.pricing.free.price', 'home.pricing.monthly.price', 'home.pricing.yearly.price', 'home.free.by', 'home.free.url', 'account.emailPlaceholder', 'plan.pro', 'pro.badge', 'plan.codePlaceholder', 'reminders.sideLevelix', 'account.notConnected.url', 'analysis.times', 'calendar.cellLabel', 'dump.placeholder', 'carry.attempt'];
const holes = (text) => [...new Set(text.match(/\{\w+\}/g))].sort().join();

test('English is the language unless Greek was chosen', () => assert.equal(lang, 'en'));

test('every text has its Greek, with the same {placeholders} and no long dashes', () => {
  assert.deepEqual(Object.keys(en).filter((key) => !(key in el) && !SAME.includes(key)), []);
  assert.deepEqual(Object.keys(el).filter((key) => !(key in en)), []);
  for (const key of Object.keys(el)) {
    assert.equal(holes(el[key]), holes(en[key]), key);
    assert.ok(!/[–—]/.test(el[key]), key);
  }
});
