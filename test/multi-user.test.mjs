import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../lib/store.mjs';
import { NewsDatabase } from '../lib/news-database.mjs';
import { accountInfo, saveAccount } from '../lib/account.mjs';
import { clearAccountSession } from '../dist/account-session.js';
import { DEFAULT_NEWS } from '../lib/personalization.mjs';

test('Account name is editable but identity always comes from verified server user', async () => {
  const store = new Store({ path: ':memory:' });
  const user = {
    id: 'verified-id',
    email: 'person@example.test',
    user_metadata: { display_name: '<Alice>' },
    email_confirmed_at: '2026-12-03',
  };
  try {
    assert.equal((await accountInfo(store, user)).display_name, '<Alice>');
    await saveAccount(store, user, { display_name: '  New name  ' });
    const me = await accountInfo(store, user);
    assert.equal(me.id, user.id);
    assert.equal(me.email, user.email);
    assert.equal(me.display_name, 'New name');
    await assert.rejects(saveAccount(store, user, { display_name: 'Fake', id: 'other-user' }));
    await assert.rejects(saveAccount(store, user, { display_name: 'x'.repeat(81) }));
    assert.equal((await accountInfo(store)).mode, 'local');
  } finally {
    store.close();
  }
});
test('Signing out clears only that account browser drafts and work track', () => {
  const values = new Map([
    ['studio-draft:alice:a', 'private'],
    ['studio-track:alice', 'consulting'],
    ['studio-draft:bob:b', 'other'],
    ['theme', 'dark'],
  ]);
  const storage = {
    get length() {
      return values.size;
    },
    key: (i) => [...values.keys()][i],
    removeItem: (key) => values.delete(key),
  };
  clearAccountSession(storage, 'alice');
  assert.deepEqual([...values.keys()], ['studio-draft:bob:b', 'theme']);
});
test('Shared delivery queue rotates between users instead of draining one user batch first', async () => {
  const store = new Store({ path: ':memory:' });
  const db = new NewsDatabase({ store });
  try {
    for (const [owner, chat] of [
      ['alice', 10],
      ['bob', 11],
    ]) {
      await db.put('news_subscriptions', {
        owner_id: owner,
        settings: { ...DEFAULT_NEWS, enabled: true },
      });
      await db.put('news_telegram_links', { owner_id: owner, chat_id: chat });
      for (let i = 1; i <= 2; i++)
        await db.put('news_deliveries', {
          id: `${owner}-${i}`,
          owner_id: owner,
          status: 'pending',
          attempts: 0,
          article: {},
          created_at: `2026-12-0${i}T00:00:00Z`,
        });
    }
    const [first] = await db.rpc('news_claim_delivery');
    assert.equal(first.owner_id, 'alice');
    await db.rpc('news_mark_sending', { delivery_id: first.id, token: first.lease_token });
    await db.rpc('news_finish_delivery', {
      delivery_id: first.id,
      token: first.lease_token,
      result_status: 'sent',
      telegram_message_id: 1,
    });
    const [second] = await db.rpc('news_claim_delivery');
    assert.equal(second.owner_id, 'bob');
    assert.notEqual(first.id, second.id);
  } finally {
    store.close();
  }
});
