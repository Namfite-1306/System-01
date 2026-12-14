import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../lib/store.mjs';
import { Studio } from '../lib/service.mjs';
import { NewsDatabase } from '../lib/news-database.mjs';
import { PersonalNews, receiveTelegram } from '../lib/news-service.mjs';
import {
  DEFAULT_NEWS,
  UPDATE_GROUPS,
  groupPreferences,
  rankNews,
  validatePreferences,
} from '../lib/personalization.mjs';
import { nextNewsRun } from '../lib/news-schedule.mjs';
import { parseBotCommand, MAIN_KEYBOARD } from '../lib/telegram-commands.mjs';
import { Telegram, messageHTML } from '../lib/telegram.mjs';

test('Daily Vietnam schedule validates, crosses midnight, and preserves Telegram schedule on web saves', async () => {
  const p = validatePreferences({ ...DEFAULT_NEWS, receive_times: ['18:00', '07:00', '07:00'] });
  assert.deepEqual(p.receive_times, ['07:00', '18:00']);
  assert.equal(nextNewsRun(p, Date.parse('2026-12-02T00:00:00Z')), '2026-12-02T11:00:00.000Z');
  assert.equal(nextNewsRun(p, Date.parse('2026-12-02T12:00:00Z')), '2026-12-03T00:00:00.000Z');
  assert.equal(
    nextNewsRun(p, Date.parse('2026-12-02T00:00:00Z'), true),
    '2026-12-02T00:00:00.000Z',
  );
  assert.throws(() => validatePreferences({ ...p, receive_times: ['24:00'] }));
  const store = new Store({ path: ':memory:' });
  try {
    const db = new NewsDatabase({ store });
    await db.put('news_subscriptions', { owner_id: 'local', settings: p });
    const news = new PersonalNews({ studio: new Studio(store), db, env: {} });
    const oldWeb = { ...DEFAULT_NEWS };
    delete oldWeb.receive_times;
    await news.save(oldWeb);
    assert.deepEqual((await news.preferences()).receive_times, p.receive_times);
  } finally {
    store.close();
  }
});

test('Settime rejects odd minutes without replacing the current schedule', async (t) => {
  const store = new Store({ path: ':memory:' });
  t.after(() => store.close());
  const db = new NewsDatabase({ store });
  await db.put('news_telegram_links', { owner_id: 'alice', chat_id: 123 });
  await db.put('news_subscriptions', {
    owner_id: 'alice',
    settings: { ...DEFAULT_NEWS, receive_times: ['07:00'] },
  });
  const messages = [];
  await receiveTelegram(
    { update_id: 9001, message: { chat: { id: 123, type: 'private' }, text: '/settime 07:30' } },
    { db, telegram: { send: async (_, text) => messages.push(text) } },
  );
  assert.match(messages[0], /HH:00/);
  assert.match(messages[0], /07:00/);
  assert.deepEqual(
    (await db.read('news_subscriptions', { owner_id: 'alice' }))[0].settings.receive_times,
    ['07:00'],
  );
});

test('Bot buttons and slash commands handle mixed case; messages keep formatting and UTC+7', async () => {
  assert.equal(parseBotCommand('/Capnhat@Test_bot').name, 'capnhat');
  assert.equal(parseBotCommand('🕒 /Settime 07:00').argument, '07:00');
  assert.equal(parseBotCommand('/fieldish'), null);
  let payload;
  const tg = new Telegram('test', async (url, options) => {
    payload = JSON.parse(options.body);
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }));
  });
  const html = messageHTML(
    {
      url: 'https://example.test',
      source_name: '<script>',
      published_at: '2026-12-02T00:00:00Z',
      kind: 'repository',
    },
    { vi: { title: 'Tên', summary: 'A & B' }, en: { title: 'Title' } },
  );
  await tg.send(123, html, { reply_markup: MAIN_KEYBOARD });
  assert.ok(payload.text.includes('🧩'));
  assert.ok(payload.text.includes('07:00:00'));
  assert.ok(payload.text.includes('&lt;script&gt;'));
  assert.equal(payload.reply_markup.keyboard[0][1].style, 'success');
});

test('Commands require private linked chat, persist times, isolate field requests, deduplicate and dispatch', async () => {
  const store = new Store({ path: ':memory:' });
  const db = new NewsDatabase({ store });
  const messages = [],
    calls = [],
    dispatches = [];
  const telegram = {
    call: async (method, payload) => {
      calls.push({ method, payload });
      return true;
    },
    send: async (chat, text, extra) => {
      messages.push({ chat, text, extra });
      return { message_id: messages.length };
    },
  };
  const ctx = { db, telegram, dispatch: (owner) => dispatches.push(owner) };
  let id = 100;
  const input = (text, chatId = 10, type = 'private') => ({
    update_id: ++id,
    message: { chat: { id: chatId, type }, text },
  });
  try {
    await db.put('news_subscriptions', {
      owner_id: 'alice',
      settings: { ...DEFAULT_NEWS, enabled: true },
    });
    await db.put('news_subscriptions', { owner_id: 'bob', settings: DEFAULT_NEWS });
    await db.put('news_telegram_links', { owner_id: 'alice', chat_id: 10 });
    await receiveTelegram(input('/capnhat', 11), ctx);
    assert.equal((await db.read('news_bot_requests')).length, 0);
    await receiveTelegram(input('/capnhat', 10, 'group'), ctx);
    assert.equal((await db.read('news_bot_requests')).length, 0);
    await receiveTelegram(input('/Start'), ctx);
    assert.ok(calls.some((c) => c.method === 'setMyCommands'));
    assert.ok(messages.at(-1).extra.reply_markup.is_persistent);
    await receiveTelegram(input('/Settime'), ctx);
    await receiveTelegram(input('07:00,18:00'), ctx);
    assert.deepEqual(
      (await db.read('news_subscriptions', { owner_id: 'alice' }))[0].settings.receive_times,
      ['07:00', '18:00'],
    );
    assert.deepEqual(
      (await db.read('news_subscriptions', { owner_id: 'bob' }))[0].settings.receive_times,
      [],
    );
    await receiveTelegram(input('/field'), ctx);
    const update = input('🤖 AI');
    await receiveTelegram(update, ctx);
    await receiveTelegram(update, ctx);
    const requests = await db.read('news_bot_requests');
    assert.equal(requests.length, 1);
    assert.deepEqual(requests[0].settings.topics, ['ai']);
    assert.deepEqual(dispatches, ['alice']);
    assert.deepEqual(
      (await db.read('news_subscriptions', { owner_id: 'alice' }))[0].settings.topics,
      DEFAULT_NEWS.topics,
    );
    await receiveTelegram(input('/settime off'), ctx);
    assert.deepEqual(
      (await db.read('news_subscriptions', { owner_id: 'alice' }))[0].settings.receive_times,
      [],
    );
  } finally {
    store.close();
  }
});

test('Manual news request sends while automatic is paused, honors daily cap, and preserves auto preferences', async () => {
  const store = new Store({ path: ':memory:' });
  const db = new NewsDatabase({ store });
  const studio = new Studio(store);
  const messages = [];
  const settings = { ...DEFAULT_NEWS, topics: ['ai'], enabled: false };
  const news = new PersonalNews({
    studio,
    db,
    env: { TELEGRAM_BOT_TOKEN: 'test' },
    discovery: { collect: async () => ({ partial: false }) },
    telegram: {
      send: async (chat, text) => {
        messages.push(text);
        return { message_id: messages.length };
      },
    },
    bilingual: { prepare: async () => ({ vi: { title: 'Tin Việt' }, en: { title: 'News' } }) },
  });
  try {
    await db.put('news_subscriptions', { owner_id: 'local', settings });
    await db.put('news_telegram_links', { owner_id: 'local', chat_id: 10 });
    await store.put('article', {
      id: 'one',
      title: 'AI tools',
      topic: 'AI',
      summary: '',
      url: 'https://example.test/one',
      language: 'en',
      published_at: new Date().toISOString(),
    });
    await db.rpc('news_queue_bot_request', {
      telegram_update_id: 200,
      for_owner: 'local',
      requested_settings: settings,
    });
    const result = await news.processBotRequests({ ownerId: 'local' });
    assert.equal(result.sent, 1);
    assert.equal(messages.length, 2);
    assert.equal((await news.preferences()).enabled, false);
    assert.equal(await news.processBotRequests({ ownerId: 'local' }), null);
    assert.equal((await db.read('news_bot_requests'))[0].status, 'done');
    for (let i = 0; i < 19; i++)
      await db.put('news_deliveries', {
        id: `sent-${i}`,
        owner_id: 'local',
        status: 'sent',
        sent_at: new Date().toISOString(),
        article: {},
      });
    await db.put('news_deliveries', {
      id: 'capped',
      owner_id: 'local',
      status: 'pending',
      attempts: 0,
      next_attempt_at: new Date().toISOString(),
      article: { delivery_manual: true, delivery_request_id: '201' },
    });
    assert.deepEqual(
      await db.rpc('news_claim_delivery', { for_owner: 'local', for_request: '201' }),
      [],
    );
  } finally {
    store.close();
  }
});

test('Update menu waits for group selection, dispatches that group and preserves daily preferences', async () => {
  const store = new Store({ path: ':memory:' });
  const db = new NewsDatabase({ store });
  const replies = [],
    owners = [];
  const ctx = {
    db,
    telegram: {
      send: async (chat, text, extra) => {
        replies.push({ text, extra });
        return {};
      },
    },
    dispatch: (owner) => owners.push(owner),
  };
  try {
    await db.put('news_telegram_links', { owner_id: 'alice', chat_id: 10 });
    await db.put('news_subscriptions', { owner_id: 'alice', settings: DEFAULT_NEWS });
    const message = (text) => ({ chat: { id: 10, type: 'private' }, text });
    await receiveTelegram({ update_id: 300, message: message('/Capnhat') }, ctx);
    assert.equal((await db.read('news_bot_requests')).length, 0);
    assert.equal(replies[0].extra.reply_markup.keyboard.length, 4);
    await receiveTelegram(
      { update_id: 301, message: message(UPDATE_GROUPS.technology_learning.label) },
      ctx,
    );
    const [request] = await db.read('news_bot_requests');
    assert.equal(request.settings.update_group, 'technology_learning');
    assert.ok(request.settings.github_queries.length > 0);
    assert.deepEqual(owners, ['alice']);
    assert.equal(
      (await db.read('news_subscriptions', { owner_id: 'alice' }))[0].settings.update_group,
      'all',
    );
  } finally {
    store.close();
  }
});

test('Three update groups separate world/economy, technology news, and learning/repositories', () => {
  const base = { summary: '', language: 'en', published_at: new Date().toISOString() };
  const items = [
    {
      ...base,
      id: 'world',
      url: 'https://example.test/world',
      title: 'International election results',
      topic: 'Thế giới',
    },
    {
      ...base,
      id: 'business',
      url: 'https://example.test/business',
      title: 'Markets and trade',
      topic: 'Kinh tế',
    },
    {
      ...base,
      id: 'tech',
      url: 'https://example.test/tech',
      title: 'Chip company announces new products',
      topic: 'Công nghệ',
    },
    {
      ...base,
      id: 'repo',
      url: 'https://github.com/example/agent',
      title: 'AI agent project',
      topic: 'GitHub',
      kind: 'repository',
    },
    {
      ...base,
      id: 'guide',
      url: 'https://example.test/guide',
      title: 'Agent harness tutorial',
      topic: 'AI',
    },
    {
      ...base,
      id: 'research',
      url: 'https://example.test/paper',
      title: 'Reasoning model experiments',
      topic: 'AI',
      source_id: 'arxiv-ai',
    },
  ];
  const ids = (group) =>
    rankNews(items, groupPreferences(DEFAULT_NEWS, group))
      .map((x) => x.id)
      .sort();
  assert.deepEqual(ids('economy_world'), ['business', 'world']);
  assert.deepEqual(ids('technology_news'), ['tech']);
  assert.deepEqual(ids('technology_learning'), ['guide', 'repo', 'research']);
});
