import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { NewsDatabase } from '../lib/news-database.mjs';

test('Supabase reads apply date bounds and page offsets; due counts use the same cutoff', async () => {
  const calls = [];
  const cutoff = '2026-12-01T00:00:00.000Z';
  const client = createClient('https://db.example.test', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, options) => {
        const url = new URL(input);
        calls.push({ url, method: options.method });
        if (options.method === 'HEAD')
          return new Response(null, { headers: { 'Content-Range': '0-0/225' } });
        const offset = Number(url.searchParams.get('offset') || 0);
        const limit = Number(url.searchParams.get('limit'));
        const total = url.pathname.endsWith('news_deliveries') ? 600 : 225;
        return new Response(
          JSON.stringify(
            Array.from({ length: Math.max(0, Math.min(limit, total - offset)) }, (_, index) => ({
              id: String(offset + index),
            })),
          ),
          { headers: { 'Content-Type': 'application/json' } },
        );
      },
    },
  });
  const db = new NewsDatabase({ client });
  const deliveries = await db.read('news_deliveries', { owner_id: 'alice' }, Infinity, {
    gte: { created_at: cutoff },
  });
  assert.equal(deliveries.length, 600);
  assert.deepEqual(
    calls.map(({ url }) => url.searchParams.get('offset')),
    ['0', '500'],
  );
  assert.ok(
    calls.every(
      ({ url }) =>
        url.searchParams.get('created_at') === `gte.${cutoff}` &&
        url.searchParams.get('owner_id') === 'eq.alice',
    ),
  );
  const due = await db.read('news_subscriptions', { 'settings->>enabled': 'true' }, 100, {
    lte: { next_run_at: cutoff },
    offset: 100,
  });
  assert.equal(due[0].id, '100');
  assert.equal(await db.countDue(cutoff), 225);
  assert.ok(
    calls
      .slice(2)
      .every(
        ({ url }) =>
          url.searchParams.get('next_run_at') === `lte.${cutoff}` &&
          url.searchParams.get('settings->>enabled') === 'eq.true',
      ),
  );
});
