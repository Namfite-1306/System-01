import { randomUUID } from 'node:crypto';
const tables = new Set([
  'news_subscriptions',
  'news_telegram_links',
  'news_deliveries',
  'news_translations',
  'news_runtime',
  'news_telegram_updates',
  'news_bot_requests',
]);
export class NewsDatabase {
  constructor({ client, store, signal } = {}) {
    this.client = client;
    this.signal = signal;
    this.store = store;
    this.cycle = null;
  }
  withSignal(signal) {
    return new NewsDatabase({ client: this.client, store: this.store, signal });
  }
  async read(table, filters = {}, limit = 100, { gte = {}, lte = {}, offset = 0 } = {}) {
    this.signal?.throwIfAborted();
    if (!tables.has(table)) throw new Error('Unknown news table');
    if (this.store)
      return (await this.store.all(table))
        .filter((row) =>
          Object.entries(filters).every(([key, value]) => {
            const [field, nested] = key.split('->>');
            return nested ? String(row[field]?.[nested]) === value : row[field] === value;
          }),
        )
        .filter(
          (row) =>
            Object.entries(gte).every(([key, value]) => row[key] >= value) &&
            Object.entries(lte).every(([key, value]) => row[key] <= value),
        )
        .sort((a, b) =>
          String(a.next_run_at || a.created_at || '').localeCompare(
            String(b.next_run_at || b.created_at || ''),
          ),
        )
        .slice(offset, offset + limit);
    const rows = [];
    while (rows.length < limit) {
      const size = Math.min(500, limit - rows.length);
      let query = this.client
        .from(table)
        .select('*')
        .range(offset + rows.length, offset + rows.length + size - 1);
      for (const [key, value] of Object.entries(filters)) query = query.eq(key, value);
      for (const [key, value] of Object.entries(gte)) query = query.gte(key, value);
      for (const [key, value] of Object.entries(lte)) query = query.lte(key, value);
      if (table === 'news_subscriptions') query = query.order('next_run_at').order('owner_id');
      else if (table === 'news_deliveries')
        query = query.order('created_at', { ascending: false }).order('id');
      else query = query.order(table === 'news_telegram_links' ? 'owner_id' : 'id');
      const { data, error } = await (this.signal ? query.abortSignal(this.signal) : query);
      if (error)
        throw new Error(
          `Supabase news ${error.code || 'error'}; chạy supabase/004_personalized_news.sql.`,
        );
      rows.push(...(data || []));
      if (!data || data.length < size) break;
    }
    return rows;
  }
  async countDue(base) {
    if (this.store)
      return (
        await this.read('news_subscriptions', { 'settings->>enabled': 'true' }, Infinity, {
          lte: { next_run_at: base },
        })
      ).length;
    const { count, error } = await this.client
      .from('news_subscriptions')
      .select('*', { count: 'exact', head: true })
      .eq('settings->>enabled', 'true')
      .lte('next_run_at', base);
    if (error) throw new Error(`Supabase news ${error.code || 'count error'}`);
    return count;
  }
  async cleanup(clock = Date.now()) {
    if (!this.store) return this.rpc('news_cleanup');
    const [previous] = await this.read('news_runtime', { id: 'retention' });
    if (Date.parse(previous?.cleaned_at) > clock - 86400000) return { skipped: true };
    let deleted = 0;
    for (const table of ['news_deliveries', 'news_telegram_updates', 'news_bot_requests']) {
      const field = table === 'news_telegram_updates' ? 'processed_at' : 'created_at';
      const cutoff = clock - (table === 'news_telegram_updates' ? 7 : 30) * 86400000;
      for (const row of await this.store.all(table)) {
        const final =
          table === 'news_telegram_updates' ||
          (table === 'news_deliveries'
            ? ['sent', 'failed', 'uncertain']
            : ['done', 'failed']
          ).includes(row.status);
        if (final && Date.parse(row[field]) < cutoff) {
          await this.store.remove(table, row.id);
          deleted++;
        }
      }
    }
    await this.put('news_runtime', { id: 'retention', cleaned_at: new Date(clock).toISOString() });
    return { deleted };
  }
  async put(table, row, ignore = false) {
    this.signal?.throwIfAborted();
    if (!tables.has(table)) throw new Error('Unknown news table');
    if (this.store) {
      const item = { ...row, id: row.id || row.owner_id };
      return ignore ? this.store.insert(table, item) : this.store.put(table, item);
    }
    let query = this.client.from(table).upsert(row, {
      onConflict:
        table === 'news_subscriptions' || table === 'news_telegram_links' ? 'owner_id' : 'id',
      ignoreDuplicates: ignore,
    });
    const { error } = await (this.signal ? query.abortSignal(this.signal) : query);
    if (error) throw new Error(`Supabase news ${error.code || 'write error'}`);
    return row;
  }
  async patch(table, filters, values) {
    this.signal?.throwIfAborted();
    if (this.store) {
      for (const row of await this.read(table, filters))
        await this.put(table, { ...row, ...values });
      return;
    }
    let query = this.client.from(table).update(values);
    for (const [key, value] of Object.entries(filters)) query = query.eq(key, value);
    const { error } = await (this.signal ? query.abortSignal(this.signal) : query);
    if (error) throw new Error(`Supabase news ${error.code || 'update error'}`);
  }
  async rpc(name, args = {}) {
    this.signal?.throwIfAborted();
    if (!this.store) {
      const query = this.client.rpc(name, args);
      const { data, error } = await (this.signal ? query.abortSignal(this.signal) : query);
      if (error) throw new Error(`Supabase news ${error.code || 'RPC error'}`);
      return data;
    }
    const clock = Date.now(),
      now = new Date().toISOString();
    if (name === 'news_cleanup') return this.cleanup();
    if (name === 'news_accept_bot_update') {
      const id = String(args.telegram_update_id);
      if ((await this.read('news_telegram_updates', { id })).length) return false;
      await this.put('news_telegram_updates', { id, processed_at: now }, true);
      return true;
    }
    if (name === 'news_queue_bot_request') {
      if (!(await this.rpc('news_accept_bot_update', args))) return 'duplicate';
      const previous = await this.read('news_bot_requests', { owner_id: args.for_owner }, 10000);
      if (
        previous.some(
          (r) =>
            ['pending', 'running'].includes(r.status) || Date.parse(r.created_at) > clock - 30000,
        )
      )
        return 'busy';
      await this.put('news_bot_requests', {
        id: String(args.telegram_update_id),
        owner_id: args.for_owner,
        settings: args.requested_settings,
        status: 'pending',
        created_at: now,
      });
      return 'queued';
    }
    if (name === 'news_claim_bot_request') {
      for (const row of await this.read('news_bot_requests', {}, 10000)) {
        if (row.status === 'running' && Date.parse(row.lease_until) < clock)
          await this.put('news_bot_requests', {
            ...row,
            status: 'failed',
            error: 'Lượt xử lý bị gián đoạn; các tin đã xếp hàng sẽ được Cron xử lý.',
          });
        if (row.status !== 'pending' || (args.for_owner && row.owner_id !== args.for_owner))
          continue;
        const claimed = {
          ...row,
          status: 'running',
          lease_until: new Date(clock + 280000).toISOString(),
        };
        await this.put('news_bot_requests', claimed);
        return [claimed];
      }
      return [];
    }
    if (name === 'news_acquire_cycle') {
      if (this.cycle && this.cycle.until > clock) return null;
      const token = randomUUID();
      this.cycle = { token, until: clock + 280000 };
      return token;
    }
    if (name === 'news_claim_delivery') {
      const all = await this.read('news_deliveries', {}, 10000);
      for (const row of all) {
        if (['preparing', 'sending'].includes(row.status) && Date.parse(row.lease_until) < clock)
          await this.put('news_deliveries', {
            ...row,
            status: row.status === 'sending' ? 'uncertain' : row.attempts >= 3 ? 'failed' : 'retry',
          });
      }
      const lastSent = (owner) =>
        Math.max(
          0,
          ...all
            .filter((r) => r.owner_id === owner && r.status === 'sent')
            .map((r) => Date.parse(r.sent_at) || 0),
        );
      const ready = await this.read('news_deliveries', {}, 10000);
      ready.sort(
        (a, b) =>
          lastSent(a.owner_id) - lastSent(b.owner_id) ||
          String(a.created_at || '').localeCompare(String(b.created_at || '')) ||
          a.id.localeCompare(b.id),
      );
      for (const row of ready) {
        if (args.for_owner && row.owner_id !== args.for_owner) continue;
        if (args.for_request && row.article.delivery_request_id !== args.for_request) continue;
        if (
          !['pending', 'retry'].includes(row.status) ||
          row.attempts >= 3 ||
          Date.parse(row.next_attempt_at) > clock
        )
          continue;
        const [subscription] = await this.read('news_subscriptions', { owner_id: row.owner_id });
        const [link] = await this.read('news_telegram_links', { owner_id: row.owner_id });
        const busy = all.some(
          (item) =>
            item.owner_id === row.owner_id &&
            ['preparing', 'sending'].includes(item.status) &&
            Date.parse(item.lease_until) > clock,
        );
        const sent = all.filter(
          (item) =>
            item.owner_id === row.owner_id &&
            item.status === 'sent' &&
            Date.parse(item.sent_at) > clock - 86400000,
        ).length;
        if (
          !subscription ||
          (!subscription.settings.enabled && row.article.delivery_manual !== true) ||
          !link?.chat_id ||
          busy ||
          sent >= subscription.settings.daily_limit
        )
          continue;
        const claimed = {
          ...row,
          status: 'preparing',
          attempts: row.attempts + 1,
          lease_token: randomUUID(),
          lease_until: new Date(clock + 240000).toISOString(),
        };
        await this.put('news_deliveries', claimed);
        return [claimed];
      }
      return [];
    }
    if (name === 'news_mark_sending' || name === 'news_finish_delivery') {
      const [row] = await this.read('news_deliveries', { id: args.delivery_id });
      if (!row || row.lease_token !== args.token || !['preparing', 'sending'].includes(row.status))
        return false;
      if (name === 'news_mark_sending') {
        const [sub] = await this.read('news_subscriptions', { owner_id: row.owner_id });
        const [link] = await this.read('news_telegram_links', { owner_id: row.owner_id });
        if (
          !sub ||
          (!sub.settings.enabled && row.article.delivery_manual !== true) ||
          !link?.chat_id ||
          Date.parse(row.lease_until) < clock
        )
          return false;
        await this.put('news_deliveries', { ...row, status: 'sending' });
        return true;
      }
      await this.put('news_deliveries', {
        ...row,
        status: args.result_status,
        error: args.failure || null,
        message_id: args.telegram_message_id || null,
        sent_at: args.result_status === 'sent' ? now : row.sent_at,
        next_attempt_at: new Date(clock + (args.retry_seconds || 300) * 1000).toISOString(),
        lease_until: null,
      });
      return true;
    }
    throw new Error('Unknown local news operation');
  }
  async releaseCycle(token) {
    if (this.store) {
      if (this.cycle?.token === token) this.cycle = null;
      return;
    }
    await this.patch('news_runtime', { id: 'cycle', lease_token: token }, { lease_until: null });
  }
}
