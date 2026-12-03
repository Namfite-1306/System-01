import test from 'node:test';
import assert from 'node:assert/strict';
import { nextHourlyRefreshDelay, startHourlyRefresh } from '../dist/hourly-refresh.js';
import { nextCollectionDelay } from '../lib/news-schedule.mjs';
import { latestCollection, PersonalNews } from '../lib/news-service.mjs';
import { Store } from '../lib/store.mjs';
import { Studio } from '../lib/service.mjs';
import { NewsDatabase } from '../lib/news-database.mjs';

test('Collection aligns to full hours, frontend rechecks completion through minute 06', () => {
  const time = (text) => Date.parse(`2026-12-03T${text}+07:00`);
  assert.equal(nextCollectionDelay(time('16:59:30')), 30000);
  assert.equal(nextCollectionDelay(time('16:00:00')), 3600000);
  assert.equal(nextHourlyRefreshDelay(time('16:59:30')), 30000);
  assert.equal(nextHourlyRefreshDelay(time('17:00:00')), 60000);
  assert.equal(nextHourlyRefreshDelay(time('17:05:59')), 1000);
  assert.equal(nextHourlyRefreshDelay(time('17:06:00')), 54 * 60000);
});
test('Hourly frontend timer skips hidden routes, handles failures and cancels cleanly', async () => {
  let callback,
    delay,
    called = 0,
    enabled = true,
    wake,
    removed = false,
    cancelled;
  const stop = startHourlyRefresh({
    refresh: async () => {
      called++;
      if (called === 1) throw new Error('offline');
    },
    active: () => enabled,
    clock: () => Date.parse('2026-12-03T09:59:00Z'),
    schedule: (fn, ms) => {
      callback = fn;
      delay = ms;
      return 123;
    },
    cancel: (value) => {
      cancelled = value;
    },
    visibility: {
      hidden: false,
      addEventListener: (name, fn) => {
        wake = fn;
      },
      removeEventListener: () => {
        removed = true;
      },
    },
  });
  assert.equal(delay, 60000);
  await callback();
  assert.equal(called, 1);
  enabled = false;
  await callback();
  assert.equal(called, 1);
  enabled = true;
  wake();
  await Promise.resolve();
  assert.equal(called, 2);
  stop();
  assert.equal(cancelled, 123);
  assert.ok(removed);
  await callback();
  assert.equal(called, 2);
});
test('Source health shows newest background report even after an older manual scan', () => {
  const personal = { checked_at: '2026-12-03T08:05:00Z' };
  const background = { checked_at: '2026-12-03T09:00:00Z' };
  assert.equal(latestCollection(personal, background).mode, 'background');
  assert.equal(latestCollection(background, personal).mode, 'personal');
  assert.equal(latestCollection({ checked_at: 'invalid' }, background).mode, 'background');
  assert.equal(latestCollection(null, null), null);
});
test('A pending manual request cannot prevent scheduled hourly collection', async () => {
  const store = new Store({ path: ':memory:' });
  try {
    const db = new NewsDatabase({ store });
    const calls = [];
    const news = new PersonalNews({
      studio: new Studio(store),
      db,
      env: {},
      discovery: {
        collect: async () => {
          calls.push('collect');
          return { checked_at: new Date().toISOString(), next_cursor: 0 };
        },
      },
    });
    news.deliver = async () => {
      calls.push('deliver');
      return { sent: 0 };
    };
    news.processBotRequests = async () => {
      calls.push('manual');
      return { sent: 0 };
    };
    await news.cycle();
    assert.deepEqual(calls, ['collect', 'deliver', 'manual']);
    assert.ok((await db.read('news_runtime', { id: 'discovery' }))[0].report.checked_at);
  } finally {
    store.close();
  }
});
