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
    assert.deepEqual(calls, ['manual', 'collect', 'deliver']);
    assert.ok((await db.read('news_runtime', { id: 'discovery' }))[0].report.checked_at);
  } finally {
    store.close();
  }
});

test('Late hourly triggers and slow collection never drift 60/360/1440-minute schedules', async (t) => {
  const store = new Store({ path: ':memory:' });
  t.after(() => store.close());
  const db = new NewsDatabase({ store });
  const start = Date.parse('2026-12-01T00:00:00Z');
  let clock = start;
  t.mock.method(Date, 'now', () => clock);
  const { DEFAULT_NEWS } = await import('../lib/personalization.mjs');
  const sent = new Map();
  for (const interval of [60, 360, 1440]) {
    await db.put('news_subscriptions', {
      owner_id: String(interval),
      settings: { ...DEFAULT_NEWS, enabled: true, interval_minutes: interval },
      next_run_at: new Date(start).toISOString(),
    });
    sent.set(String(interval), []);
  }
  const news = new PersonalNews({
    studio: new Studio(store),
    db,
    env: {},
    discovery: {
      collect: async () => {
        clock += 70000 + (Math.floor((clock - start) / 3600000) % 3) * 30000;
        return { next_cursor: 0 };
      },
    },
  });
  news.enqueue = async (owner) => {
    sent.get(owner).push(Math.floor((clock - start) / 3600000));
    return 1;
  };
  news.deliver = async () => ({ sent: 0 });
  for (let hour = 0; hour <= 24; hour++) {
    clock = start + hour * 3600000 + 3000 + hour * 100;
    assert.equal((await news.cycle()).deferred, 0);
  }
  assert.deepEqual(
    sent.get('60'),
    Array.from({ length: 25 }, (_, i) => i),
  );
  assert.deepEqual(sent.get('360'), [0, 6, 12, 18, 24]);
  assert.deepEqual(sent.get('1440'), [0, 24]);
  assert.equal(
    (await db.read('news_subscriptions', { owner_id: '60' }))[0].next_run_at,
    new Date(start + 25 * 3600000).toISOString(),
  );
});

test('Manual fallback runs before full-budget collection, and failures do not stop scheduled work', async (t) => {
  const store = new Store({ path: ':memory:' });
  t.after(() => store.close());
  const db = new NewsDatabase({ store });
  let clock = Date.parse('2026-12-01T00:00:03Z');
  t.mock.method(Date, 'now', () => clock);
  const calls = [];
  const news = new PersonalNews({
    studio: new Studio(store),
    db,
    env: {},
    discovery: {
      collect: async (_, options) => {
        calls.push('collect');
        clock = options.deadline;
        return { next_cursor: 0 };
      },
    },
  });
  news.processBotRequests = async ({ deadline, deferDelivery }) => {
    calls.push('manual');
    assert.equal(deferDelivery, true);
    assert.equal(deadline - clock, 60000);
    clock += 55000;
    throw new Error('worker unavailable');
  };
  news.deliver = async () => {
    calls.push('deliver');
    return { sent: 0 };
  };
  await news.cycle();
  assert.deepEqual(calls, ['manual', 'collect', 'deliver']);
});

test('A real pending bot request is completed before a slow scheduled collection', async (t) => {
  const store = new Store({ path: ':memory:' });
  t.after(() => store.close());
  const db = new NewsDatabase({ store });
  const { DEFAULT_NEWS } = await import('../lib/personalization.mjs');
  await db.put('news_telegram_links', { owner_id: 'alice', chat_id: 123 });
  await db.put('news_bot_requests', {
    id: '1',
    owner_id: 'alice',
    settings: DEFAULT_NEWS,
    status: 'pending',
    created_at: new Date().toISOString(),
  });
  let clock = Date.parse('2026-12-01T00:00:03Z');
  t.mock.method(Date, 'now', () => clock);
  let collections = 0;
  const news = new PersonalNews({
    studio: new Studio(store),
    db,
    env: { TELEGRAM_BOT_TOKEN: 'mock' },
    telegram: { send: async () => ({ message_id: 1 }) },
    discovery: {
      collect: async (_, options) => {
        collections++;
        if (collections === 2)
          assert.equal((await db.read('news_bot_requests', { id: '1' }))[0].status, 'done');
        clock = options.deadline;
        return { next_cursor: 0 };
      },
    },
  });
  news.deliver = async () => ({ sent: 0 });
  const report = await news.cycle();
  assert.equal(collections, 2);
  assert.equal(report.bot_request.queued, 0);
  assert.equal((await db.read('news_bot_requests', { id: '1' }))[0].status, 'done');
});

test('A hung manual worker is capped at 60 seconds and cannot block scheduled work', async (t) => {
  const store = new Store({ path: ':memory:' });
  t.after(() => store.close());
  const db = new NewsDatabase({ store });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let started;
  const ready = new Promise((resolve) => {
    started = resolve;
  });
  const calls = [];
  const news = new PersonalNews({
    studio: new Studio(store),
    db,
    env: {},
    discovery: {
      collect: async () => {
        calls.push('collect');
        return { next_cursor: 0 };
      },
    },
  });
  let signal;
  news.processBotRequests = async (options) => {
    signal = options.signal;
    started();
    return new Promise(() => {});
  };
  news.deliver = async () => {
    calls.push('deliver');
    return { sent: 0 };
  };
  const running = news.cycle();
  await ready;
  t.mock.timers.tick(60000);
  await running;
  assert.equal(signal.aborted, true);
  assert.deepEqual(calls, ['collect', 'deliver']);
  await assert.rejects(db.withSignal(signal).put('news_runtime', { id: 'late-write' }));
  assert.equal((await db.read('news_runtime', { id: 'late-write' })).length, 0);
});

test('Hourly cycle pages through more than 100 due users and reports deferred work', async (t) => {
  const store = new Store({ path: ':memory:' });
  t.after(() => store.close());
  const db = new NewsDatabase({ store });
  let clock = Date.parse('2026-12-01T00:00:03Z');
  t.mock.method(Date, 'now', () => clock);
  const { DEFAULT_NEWS } = await import('../lib/personalization.mjs');
  for (let i = 0; i < 225; i++)
    await db.put('news_subscriptions', {
      owner_id: `user-${i}`,
      settings: { ...DEFAULT_NEWS, enabled: true },
      next_run_at: '2026-11-30T23:00:00Z',
    });
  await db.put('news_subscriptions', {
    owner_id: 'future',
    settings: { ...DEFAULT_NEWS, enabled: true },
    next_run_at: '2026-12-02T00:00:00Z',
  });
  const news = new PersonalNews({
    studio: new Studio(store),
    db,
    env: {},
    discovery: {
      collect: async (settings) => {
        // Collection covers every enabled user (225 due + 1 not yet due).
        assert.equal(settings.length, 226);
        return { next_cursor: 0 };
      },
    },
  });
  const owners = new Set();
  news.enqueue = async (owner) => {
    owners.add(owner);
    return 1;
  };
  news.deliver = async () => ({ sent: 0 });
  const report = await news.cycle();
  assert.equal(report.queued, 225);
  assert.equal(report.deferred, 0);
  assert.equal(owners.size, 225);
  assert.ok(!owners.has('future'));
  clock += 3600000;
  news.enqueue = async () => {
    clock += 190000;
    return 1;
  };
  assert.equal((await news.cycle()).deferred, 224);
});

test('A timed-out /capnhat request is marked failed and the user is told, without unhandled rejections', async (t) => {
  const store = new Store({ path: ':memory:' });
  t.after(() => store.close());
  const db = new NewsDatabase({ store });
  const { DEFAULT_NEWS } = await import('../lib/personalization.mjs');
  await db.put('news_telegram_links', { owner_id: 'alice', chat_id: 123 });
  await db.put('news_bot_requests', {
    id: '1',
    owner_id: 'alice',
    settings: DEFAULT_NEWS,
    status: 'pending',
    created_at: new Date().toISOString(),
  });
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  t.after(() => process.off('unhandledRejection', onUnhandled));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let releaseManual, manualStarted;
  const started = new Promise((resolve) => (manualStarted = resolve));
  const sent = [];
  let collections = 0;
  const news = new PersonalNews({
    studio: new Studio(store),
    db,
    env: { TELEGRAM_BOT_TOKEN: 'mock' },
    telegram: { send: async (chat, text) => sent.push(text) && { message_id: sent.length } },
    discovery: {
      collect: async () => {
        if (++collections === 1) {
          manualStarted();
          await new Promise((resolve) => (releaseManual = resolve));
        }
        return { next_cursor: 0 };
      },
    },
  });
  news.deliver = async () => ({ sent: 0 });
  const running = news.cycle();
  await started;
  t.mock.timers.tick(60000);
  await running;
  // The slow manual collection finishes after the cycle moved on.
  releaseManual();
  for (let i = 0; i < 20 && !sent.length; i++) await new Promise(setImmediate);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /quá nhiều thời gian/);
  const [request] = await db.read('news_bot_requests', { id: '1' });
  assert.equal(request.status, 'failed');
  assert.match(request.error, /60 giây/);
  await new Promise(setImmediate);
  assert.deepEqual(unhandled, []);
});

test('Deferred /capnhat reply says the news is sent now, not at the next cron', async (t) => {
  const store = new Store({ path: ':memory:' });
  t.after(() => store.close());
  const db = new NewsDatabase({ store });
  const { DEFAULT_NEWS } = await import('../lib/personalization.mjs');
  await db.put('news_telegram_links', { owner_id: 'alice', chat_id: 123 });
  await db.put('news_bot_requests', {
    id: '1',
    owner_id: 'alice',
    settings: DEFAULT_NEWS,
    status: 'pending',
    created_at: new Date().toISOString(),
  });
  const sent = [];
  const news = new PersonalNews({
    studio: new Studio(store),
    db,
    env: { TELEGRAM_BOT_TOKEN: 'mock' },
    telegram: { send: async (chat, text) => sent.push(text) && { message_id: 1 } },
    discovery: { collect: async () => ({ next_cursor: 0 }) },
  });
  news.enqueue = async () => 3;
  const result = await news.processBotRequests({ deferDelivery: true });
  assert.equal(result.queued, 3);
  assert.match(sent[0], /3 tin mới sẽ được gửi ngay/);
  assert.doesNotMatch(sent[0], /lượt Cron tiếp theo|Đã gửi 0 tin/);
});
