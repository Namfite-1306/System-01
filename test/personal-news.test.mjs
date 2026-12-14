import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../lib/store.mjs';
import { Studio } from '../lib/service.mjs';
import { DEFAULT_NEWS, validatePreferences, rankNews } from '../lib/personalization.mjs';
import { githubRepositories, Discovery } from '../lib/discovery.mjs';
import { Telegram, BilingualNews, clipUtf8, messageHTML } from '../lib/telegram.mjs';
import { NewsDatabase } from '../lib/news-database.mjs';
import { PersonalNews, receiveTelegram } from '../lib/news-service.mjs';

const fixtureTime = new Date().toISOString();
const article = (id, overrides = {}) => ({
  id,
  url: `https://example.test/${id}`,
  title: 'New AI agent tools',
  summary: 'Open source tools for AI agents',
  language: 'en',
  topic: 'AI',
  source_name: 'Example',
  published_at: fixtureTime,
  is_demo: false,
  ...overrides,
});

test('Legacy short intervals become hourly; stored odd-minute times round up, new ones are rejected', () => {
  for (const interval_minutes of [15, 30, 60])
    assert.equal(validatePreferences({ ...DEFAULT_NEWS, interval_minutes }).interval_minutes, 60);
  // Saved before the whole-hour rule: rounded up so the account keeps working.
  assert.deepEqual(
    validatePreferences({ ...DEFAULT_NEWS, receive_times: ['07:30', '08:00', '23:30', '18:01'] })
      .receive_times,
    ['00:00', '08:00', '19:00'],
  );
  // New input from the web or /settime must already be whole hours.
  for (const time of ['07:30', '18:01'])
    assert.throws(
      () => validatePreferences({ ...DEFAULT_NEWS, receive_times: [time] }, { strictTimes: true }),
      /HH:00.*07:00/,
    );
  assert.throws(() => validatePreferences({ ...DEFAULT_NEWS, receive_times: ['24:00'] }), /HH:00/);
  assert.deepEqual(
    validatePreferences({ ...DEFAULT_NEWS, receive_times: ['23:00', '00:00'] }).receive_times,
    ['00:00', '23:00'],
  );
});

test('An account saved with a legacy 07:30 time can still open settings and gets 08:00', async (t) => {
  const store = new Store({ path: ':memory:' });
  t.after(() => store.close());
  const db = new NewsDatabase({ store });
  await db.put('news_subscriptions', {
    owner_id: 'local',
    settings: { ...DEFAULT_NEWS, receive_times: ['07:30'] },
    next_run_at: new Date().toISOString(),
  });
  const news = new PersonalNews({ studio: new Studio(store), db, env: {} });
  const status = await news.status();
  assert.deepEqual(status.preferences.receive_times, ['08:00']);
  // Saving an unrelated field keeps working; a new odd-minute time is refused.
  assert.equal((await news.save({ max_items: 3 })).preferences.max_items, 3);
  await assert.rejects(news.save({ receive_times: ['09:15'] }), /HH:00/);
});

test('Enqueue bounds duplicate history to freshness plus margin and still blocks duplicate titles', async (t) => {
  const store = new Store({ path: ':memory:' });
  t.after(() => store.close());
  const db = new NewsDatabase({ store });
  const news = new PersonalNews({ studio: new Studio(store), db, env: {} });
  const recent = article('recent');
  await store.put('article', recent);
  await db.put('news_deliveries', {
    id: 'recent-copy',
    owner_id: 'local',
    item_key: 'other-url',
    article: recent,
    status: 'sent',
    created_at: fixtureTime,
  });
  const old = new Date(Date.now() - 73 * 3600000).toISOString();
  await db.put('news_deliveries', {
    id: 'old',
    owner_id: 'local',
    article: article('old'),
    status: 'sent',
    created_at: old,
  });
  const originalRead = db.read.bind(db);
  let history;
  t.mock.method(db, 'read', async (table, filters, limit, bounds) => {
    const result = await originalRead(table, filters, limit, bounds);
    if (table === 'news_deliveries') {
      assert.ok(bounds.gte.created_at);
      history = result;
    }
    return result;
  });
  assert.equal(await news.enqueue('local', DEFAULT_NEWS), 0);
  assert.deepEqual(
    history.map((r) => r.id),
    ['recent-copy'],
  );
  await store.remove('news_deliveries', 'recent-copy');
  assert.equal(await news.enqueue('local', DEFAULT_NEWS), 1);
  assert.equal(await news.enqueue('local', DEFAULT_NEWS), 0);
});

test('Retention removes only expired final records, once a day in SQLite', async (t) => {
  const store = new Store({ path: ':memory:' });
  t.after(() => store.close());
  const db = new NewsDatabase({ store });
  const clock = Date.now();
  const ago = (days) => new Date(clock - days * 86400000).toISOString();
  for (const status of ['sent', 'failed', 'uncertain', 'pending', 'retry', 'preparing', 'sending'])
    await db.put('news_deliveries', { id: status, status, created_at: ago(31) });
  await db.put('news_deliveries', { id: 'recent', status: 'sent', created_at: ago(29) });
  for (const status of ['done', 'failed', 'pending', 'running'])
    await db.put('news_bot_requests', { id: status, status, created_at: ago(31) });
  await db.put('news_bot_requests', { id: 'recent', status: 'done', created_at: ago(29) });
  await db.put('news_telegram_updates', { id: 'old', processed_at: ago(8) });
  await db.put('news_telegram_updates', { id: 'recent', processed_at: ago(6) });
  assert.equal((await db.rpc('news_cleanup')).deleted, 6);
  assert.deepEqual((await db.read('news_deliveries')).map((r) => r.id).sort(), [
    'pending',
    'preparing',
    'recent',
    'retry',
    'sending',
  ]);
  assert.deepEqual((await db.read('news_bot_requests')).map((r) => r.id).sort(), [
    'pending',
    'recent',
    'running',
  ]);
  assert.deepEqual(
    (await db.read('news_telegram_updates')).map((r) => r.id),
    ['recent'],
  );
  assert.equal((await db.cleanup(clock + 1000)).skipped, true);
  assert.equal((await db.cleanup(clock + 2 * 86400000)).deleted, 3);
});
test('Preferences distinguish users, all terms, exclusions, freshness and exact duplicate headlines', () => {
  const items = [
    article('ai'),
    article('world', {
      title: 'World update',
      summary: 'International diplomacy and elections',
      topic: 'Thế giới',
    }),
    article('old', { published_at: '2020-01-01' }),
    article('future', { published_at: '2099-01-01' }),
    article('demo', { is_demo: true }),
    article('other-language', { language: 'fr' }),
    article('duplicate'),
  ];
  const ai = rankNews(items, { ...DEFAULT_NEWS, topics: ['ai'], github_queries: [] });
  assert.deepEqual(
    ai.map((item) => item.id),
    ['ai'],
  );
  const world = rankNews(items, { ...DEFAULT_NEWS, topics: ['world'], github_queries: [] });
  assert.deepEqual(
    world.map((item) => item.id),
    ['world'],
  );
  assert.equal(
    rankNews(items, { ...DEFAULT_NEWS, topics: ['ai'], excluded: ['agent tools'] }).length,
    0,
  );
  assert.equal(
    rankNews(
      [article('custom', { title: 'Cloud revenue', summary: 'Energy investment', topic: 'other' })],
      {
        ...DEFAULT_NEWS,
        topics: [],
        github_queries: [],
        queries: { en: ['cloud energy'], vi: [], zh: [] },
      },
    ).length,
    1,
  );
  assert.throws(() => validatePreferences({ ...DEFAULT_NEWS, languages: ['de'] }));
  assert.throws(() => validatePreferences({ ...DEFAULT_NEWS, daily_limit: 999 }));
  assert.throws(() => validatePreferences({ ...DEFAULT_NEWS, topics: [], github_queries: [] }));
});

test('GitHub search fixes the API host, searches new public repos and reports partial results', async () => {
  const result = await githubRepositories('agent tools', {
    clock: Date.parse('2026-12-02T00:00:00Z'),
    request: async (url) => {
      assert.equal(url.hostname, 'api.github.com');
      assert.match(url.searchParams.get('q'), /created:>=2026-11-02/);
      assert.match(url.searchParams.get('q'), /is:public/);
      return new Response(
        JSON.stringify({
          incomplete_results: true,
          items: [
            {
              html_url: 'https://github.com/org/tools',
              full_name: 'org/tools',
              description: 'AI agent tools',
              topics: ['ai-agents', 'developer-tools'],
              language: 'TypeScript',
              created_at: '2026-12-01T00:00:00Z',
            },
            { html_url: 'https://evil.test/repo', full_name: 'wrong' },
          ],
        }),
      );
    },
  });
  assert.equal(result.partial, true);
  assert.equal(result.articles.length, 1);
  assert.equal(result.articles[0].kind, 'repository');
  assert.equal(result.articles[0].repository_description, 'AI agent tools');
  assert.deepEqual(result.articles[0].repository_topics, ['ai-agents', 'developer-tools']);
  assert.equal(result.articles[0].repository_language, 'TypeScript');
});

test('Discovery rotates queries and imports items while one source fails', async () => {
  const store = new Store({ path: ':memory:' });
  const studio = new Studio(store);
  try {
    await studio.initialize();
    const queries = [];
    const discovery = new Discovery(studio, {
      readRSS: async (source) => {
        if (source.id === 'bbc-world') throw Error('test source offline');
        return [article(source.id)];
      },
      search: async (query) => {
        queries.push(query);
        return [article('search-' + queries.length)];
      },
    });
    const preferences = { ...DEFAULT_NEWS, languages: ['en'], github_queries: [] };
    const first = await discovery.collect([preferences], { maxQueries: 1 });
    const second = await discovery.collect([preferences], {
      maxQueries: 1,
      cursor: first.next_cursor,
    });
    assert.equal(queries.length, 2);
    assert.notEqual(queries[0], queries[1]);
    assert.ok(first.partial);
    assert.ok(first.reports.some((report) => report.status === 'error'));
    assert.ok((await store.all('article')).length > 0);
    assert.ok(second.next_cursor > first.next_cursor);
  } finally {
    store.close();
  }
});

test('Vietnamese-English preparation respects translation targets, byte limits and Telegram HTML escaping', async () => {
  const calls = [];
  const bilingual = new BilingualNews({
    translator: {
      translate: async (text, source, target) => {
        assert.ok(Buffer.byteLength(text) <= 500);
        calls.push([source, target]);
        return { translation: `${target} ${text}` };
      },
    },
  });
  const item = article('zh', {
    language: 'zh',
    title: '智能体'.repeat(100),
    summary: '人工智能'.repeat(100),
  });
  const output = await bilingual.prepare(item);
  assert.deepEqual(calls, [
    ['zh', 'vi'],
    ['zh', 'vi'],
    ['zh', 'en'],
    ['zh', 'en'],
  ]);
  assert.ok(Buffer.byteLength(clipUtf8('界'.repeat(500))) <= 450);
  const html = messageHTML(article('safe'), {
    vi: { title: '<b>Unsafe</b>', summary: 'A & B' },
    en: { title: 'English', summary: 'Text' },
  });
  assert.ok(html.includes('&lt;b&gt;Unsafe&lt;/b&gt;'));
  assert.ok(html.includes('VI ·'));
  assert.ok(html.includes('EN ·'));
  assert.throws(() => messageHTML(article('bad', { url: 'javascript:alert(1)' }), output));
});

test('Telegram distinguishes explicit rate limits from ambiguous network failures', async () => {
  const limited = new Telegram(
    'test',
    async () =>
      new Response(
        JSON.stringify({ ok: false, error_code: 429, parameters: { retry_after: 30 } }),
        { status: 429 },
      ),
  );
  await assert.rejects(
    limited.send(1, 'text'),
    (error) => error.retryAfter === 30 && !error.uncertain,
  );
  const timeout = new Telegram('test', async () => {
    throw Error('timeout');
  });
  await assert.rejects(timeout.send(1, 'text'), (error) => error.uncertain === true);
});

test('Telegram link is private, expiring and single use; outbox avoids resends and supports stop', async () => {
  const store = new Store({ path: ':memory:' });
  const studio = new Studio(store);
  const db = new NewsDatabase({ store });
  const messages = [];
  const telegram = {
    call: async (method) => (method === 'getMe' ? { username: 'test_bot' } : true),
    send: async (chat, text) => {
      messages.push({ chat, text });
      return { message_id: messages.length };
    },
  };
  const service = new PersonalNews({
    studio,
    db,
    telegram,
    env: {
      TELEGRAM_BOT_TOKEN: 'test',
      CRON_SECRET: 'test-secret',
      PUBLIC_APP_URL: 'https://example.test',
    },
    bilingual: {
      prepare: async () => ({
        vi: { title: 'Tin Việt', summary: 'Mô tả' },
        en: { title: 'English news', summary: 'Description' },
      }),
    },
  });
  try {
    await studio.initialize();
    await assert.rejects(service.save({ ...DEFAULT_NEWS, enabled: true }), /Liên kết/);
    const link = await service.connect();
    const code = new URL(link.url).searchParams.get('start');
    await receiveTelegram(
      { message: { chat: { id: 10, type: 'group' }, text: `/start ${code}` } },
      { db, telegram },
    );
    assert.equal((await service.status()).telegram.connected, false);
    const start = { message: { chat: { id: 10, type: 'private' }, text: `/start ${code}` } };
    await receiveTelegram(start, { db, telegram });
    await receiveTelegram(start, { db, telegram });
    assert.equal(messages.length, 1);
    assert.equal((await service.status()).telegram.connected, true);
    await service.save({ ...DEFAULT_NEWS, enabled: true, topics: ['ai'] });
    await store.put('article', article('first'));
    assert.equal(await service.enqueue('local', await service.preferences()), 1);
    assert.equal(await service.enqueue('local', await service.preferences()), 0);
    assert.equal((await service.deliver({ ownerId: 'local', limit: 1 })).sent, 1);
    assert.equal((await service.deliver({ ownerId: 'local', limit: 1 })).sent, 0);
    assert.equal(messages.length, 2);
    assert.ok(messages[1].text.includes('VI ·'));
    await receiveTelegram(
      { message: { chat: { id: 10, type: 'private' }, text: '/stop' } },
      { db, telegram },
    );
    assert.equal((await service.preferences()).enabled, false);
    assert.equal((await service.status()).telegram.connected, false);
  } finally {
    store.close();
  }
});

test('Uncertain Telegram sends are kept for review and not automatically resent', async () => {
  const store = new Store({ path: ':memory:' });
  const studio = new Studio(store);
  const db = new NewsDatabase({ store });
  let calls = 0;
  const service = new PersonalNews({
    studio,
    db,
    env: { TELEGRAM_BOT_TOKEN: 'test' },
    telegram: {
      send: async () => {
        calls++;
        throw Object.assign(Error('connection lost'), { uncertain: true });
      },
    },
    bilingual: { prepare: async () => ({ vi: { title: 'Việt' }, en: { title: 'English' } }) },
  });
  try {
    await db.put('news_telegram_links', { owner_id: 'local', chat_id: 10 });
    await service.save({ ...DEFAULT_NEWS, enabled: true, topics: ['ai'] });
    await store.put('article', article('uncertain'));
    await service.enqueue('local', await service.preferences());
    await service.deliver({ limit: 1 });
    await service.deliver({ limit: 1 });
    assert.equal(calls, 1);
    assert.equal((await db.read('news_deliveries'))[0].status, 'uncertain');
    assert.equal((await db.rpc('news_acquire_cycle')) !== null, true);
    assert.equal(await db.rpc('news_acquire_cycle'), null);
  } finally {
    store.close();
  }
});
