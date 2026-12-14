import { randomBytes } from 'node:crypto';
import { DEFAULT_NEWS, validatePreferences, rankNews } from './personalization.mjs';
import { Discovery } from './discovery.mjs';
import { Telegram, BilingualNews, messageHTML, tokenHash } from './telegram.mjs';
import { normalize } from '../dist/ui-utils.js';
import { nextNewsRun } from './news-schedule.mjs';
import { handleBotCommand, MAIN_KEYBOARD, registerBotCommands } from './telegram-commands.mjs';

const failure = (message, status = 409) => Object.assign(new Error(message), { status });
export function latestCollection(personal, background) {
  const candidates = [
    personal && { ...personal, mode: 'personal' },
    background && { ...background, mode: 'background' },
  ].filter((report) => report && Number.isFinite(Date.parse(report.checked_at)));
  return candidates.sort((a, b) => Date.parse(b.checked_at) - Date.parse(a.checked_at))[0] || null;
}
export class PersonalNews {
  constructor({
    studio,
    db,
    adminDb = db,
    env = process.env,
    telegram,
    bilingual,
    discovery,
  } = {}) {
    this.studio = studio;
    this.db = db;
    this.adminDb = adminDb;
    this.env = env;
    this.ownerId = studio.store.ownerId || 'local';
    this.telegram = telegram || new Telegram(env.TELEGRAM_BOT_TOKEN);
    this.bilingual =
      bilingual || new BilingualNews({ key: env.OPENAI_API_KEY, model: env.OPENAI_MODEL });
    this.discovery = discovery || new Discovery(studio, { githubToken: env.GITHUB_TOKEN });
  }
  async preferences() {
    const [row] = await this.db.read('news_subscriptions', { owner_id: this.ownerId });
    return validatePreferences(row?.settings || DEFAULT_NEWS);
  }
  async status() {
    const [link] = await this.db.read('news_telegram_links', { owner_id: this.ownerId });
    const [runtime] = await this.db.read('news_runtime', { id: 'discovery' });
    const [subscription] = await this.db.read('news_subscriptions', { owner_id: this.ownerId });
    return {
      setup_complete: Boolean(subscription),
      preferences: await this.preferences(),
      telegram: {
        configured: Boolean(this.env.TELEGRAM_BOT_TOKEN),
        connected: Boolean(link?.chat_id),
        connected_at: link?.connected_at || null,
      },
      collection: latestCollection(subscription?.last_report, runtime?.report),
    };
  }
  async save(input) {
    const settings = validatePreferences(
      { ...(await this.preferences()), ...input },
      { strictTimes: true },
    );
    if (settings.enabled) {
      const [link] = await this.db.read('news_telegram_links', { owner_id: this.ownerId });
      if (!link?.chat_id || !this.env.TELEGRAM_BOT_TOKEN)
        throw failure('Liên kết Telegram trước khi bật gửi bản tin.');
    }
    await this.db.put('news_subscriptions', {
      owner_id: this.ownerId,
      settings,
      next_run_at: nextNewsRun(settings, Date.now(), true),
      updated_at: new Date().toISOString(),
    });
    return this.status();
  }
  async inbox() {
    const preferences = await this.preferences();
    const candidates = await this.studio.store.recentArticles(
      new Date(Date.now() - preferences.freshness_hours * 3600000).toISOString(),
    );
    const articles = rankNews(candidates, preferences).slice(0, 50);
    const deliveries = await this.db.read('news_deliveries', { owner_id: this.ownerId }, 50);
    return {
      articles,
      candidates_scanned: candidates.length,
      candidate_limit: 2000,
      capped: candidates.length >= 2000,
      deliveries: deliveries.map(({ id, article, status, sent_at, error, attempts }) => ({
        id,
        title: article.title,
        status,
        sent_at,
        error,
        attempts,
      })),
      scope:
        'Kết quả từ các RSS, Google News và GitHub đã quét; độ mới phụ thuộc lịch chạy và nguồn cung cấp.',
    };
  }
  async refresh() {
    const preferences = await this.preferences();
    const [subscription] = await this.db.read('news_subscriptions', { owner_id: this.ownerId });
    const report = await this.discovery.collect([preferences], {
      cursor: subscription?.last_report?.next_cursor || 0,
      maxQueries: 6,
    });
    await this.db.put(
      'news_subscriptions',
      { owner_id: this.ownerId, settings: preferences, next_run_at: new Date().toISOString() },
      true,
    );
    await this.db.patch('news_subscriptions', { owner_id: this.ownerId }, { last_report: report });
    return report;
  }
  async connect() {
    const secret = this.env.TELEGRAM_WEBHOOK_SECRET || this.env.CRON_SECRET;
    if (!this.env.TELEGRAM_BOT_TOKEN)
      throw failure('Thêm TELEGRAM_BOT_TOKEN vào Vercel để kết nối.');
    if (!secret) throw failure('Thêm TELEGRAM_WEBHOOK_SECRET hoặc CRON_SECRET vào Vercel.');
    if (!/^[A-Za-z0-9_-]{1,256}$/.test(secret))
      throw failure('TELEGRAM_WEBHOOK_SECRET chỉ dùng chữ, số, dấu gạch ngang và gạch dưới.');
    if (this.db.store && !this.env.PUBLIC_APP_URL)
      throw failure(
        'Liên kết Telegram trên bản Vercel, hoặc cấu hình PUBLIC_APP_URL HTTPS trỏ đến server local.',
      );
    const bot = await this.telegram.call('getMe', {});
    const base = this.env.PUBLIC_APP_URL || 'https://system-01-topaz.vercel.app';
    if (new URL(base).protocol !== 'https:') throw failure('PUBLIC_APP_URL cần dùng HTTPS.');
    await this.telegram.call('setWebhook', {
      url: new URL('/api/telegram/webhook', base).href,
      secret_token: secret,
      allowed_updates: ['message'],
    });
    await registerBotCommands(this.telegram);
    const code = randomBytes(24).toString('base64url');
    if (this.db.store) {
      const [previous] = await this.db.read('news_telegram_links', { owner_id: this.ownerId });
      await this.db.put('news_telegram_links', {
        ...previous,
        owner_id: this.ownerId,
        code_hash: tokenHash(code),
        expires_at: new Date(Date.now() + 600000).toISOString(),
      });
    } else await this.db.rpc('news_begin_link', { new_code_hash: tokenHash(code) });
    return { url: `https://t.me/${bot.username}?start=${code}`, expires_in: 600 };
  }
  async disconnect() {
    if (this.db.store) {
      await this.db.patch(
        'news_telegram_links',
        { owner_id: this.ownerId },
        { chat_id: null, code_hash: null },
      );
      const settings = await this.preferences();
      await this.db.put('news_subscriptions', {
        owner_id: this.ownerId,
        settings: { ...settings, enabled: false },
        next_run_at: new Date().toISOString(),
      });
    } else await this.db.rpc('news_unlink');
    return this.status();
  }
  async enqueue(ownerId, settings, { requestId = null, signal } = {}) {
    signal?.throwIfAborted();
    const db = signal ? this.adminDb?.withSignal(signal) : this.adminDb;
    if (!db) throw failure('Cần SUPABASE_SERVICE_ROLE_KEY để gửi Telegram.');
    const candidates = await this.studio.store.recentArticles(
      new Date(Date.now() - settings.freshness_hours * 3600000).toISOString(),
    );
    const articles = rankNews(candidates, settings);
    const existing = await db.read('news_deliveries', { owner_id: ownerId }, Infinity, {
      gte: {
        created_at: new Date(Date.now() - (settings.freshness_hours + 24) * 3600000).toISOString(),
      },
    });
    const seen = new Set(existing.map((row) => row.item_key));
    const seenTitles = new Set(
      existing.map((row) => normalize(row.article?.title).replace(/[^\p{L}\p{N}]/gu, '')),
    );
    const selected = articles
      .filter(
        (article) =>
          !seen.has(article.delivery_key) &&
          !seenTitles.has(normalize(article.title).replace(/[^\p{L}\p{N}]/gu, '')),
      )
      .slice(0, settings.max_items);
    for (const article of selected)
      await db.put(
        'news_deliveries',
        {
          id: tokenHash(`${ownerId}:${article.delivery_key}`),
          owner_id: ownerId,
          item_key: article.delivery_key,
          article: requestId
            ? { ...article, delivery_manual: true, delivery_request_id: requestId }
            : article,
          status: 'pending',
          attempts: 0,
          next_attempt_at: new Date().toISOString(),
          created_at: new Date().toISOString(),
        },
        true,
      );
    return selected.length;
  }
  async deliver({
    ownerId = null,
    requestId = null,
    limit = 10,
    deadline = Date.now() + 220000,
  } = {}) {
    if (!this.adminDb || !this.env.TELEGRAM_BOT_TOKEN) return { sent: 0, configured: false };
    let sent = 0,
      failed = 0;
    for (let i = 0; i < limit && Date.now() < deadline - 85000; i++) {
      const [row] = await this.adminDb.rpc('news_claim_delivery', {
        for_owner: ownerId,
        for_request: requestId,
      });
      if (!row) break;
      let accepted = false,
        started = false;
      try {
        const [subscription] = await this.adminDb.read('news_subscriptions', {
          owner_id: row.owner_id,
        });
        const settings = validatePreferences(subscription?.settings || DEFAULT_NEWS);
        if (Date.parse(row.article.published_at) < Date.now() - settings.freshness_hours * 3600000)
          throw Object.assign(new Error('Tin đã quá khoảng thời gian theo dõi.'), {
            permanent: true,
          });
        const cacheId = tokenHash(
          JSON.stringify([
            2,
            row.article.kind,
            row.article.title,
            row.article.summary,
            row.article.language,
            row.article.repository_description,
            row.article.repository_topics,
            row.article.repository_language,
          ]),
        );
        const [cached] = await this.adminDb.read('news_translations', { id: cacheId });
        const prepared =
          row.prepared || cached?.prepared || (await this.bilingual.prepare(row.article));
        if (!cached) await this.adminDb.put('news_translations', { id: cacheId, prepared });
        await this.adminDb.patch(
          'news_deliveries',
          { id: row.id, lease_token: row.lease_token },
          { prepared },
        );
        const [connection] = await this.adminDb.read('news_telegram_links', {
          owner_id: row.owner_id,
        });
        if (!connection?.chat_id) throw failure('Telegram đã ngắt kết nối.');
        const html = messageHTML(row.article, prepared);
        if (
          !(await this.adminDb.rpc('news_mark_sending', {
            delivery_id: row.id,
            token: row.lease_token,
          }))
        )
          throw failure('Lượt gửi đã hết hạn hoặc bản tin đã tạm dừng.');
        started = true;
        const result = await this.telegram.send(connection.chat_id, html, {
          reply_markup: MAIN_KEYBOARD,
        });
        accepted = true;
        await this.adminDb.rpc('news_finish_delivery', {
          delivery_id: row.id,
          token: row.lease_token,
          result_status: 'sent',
          telegram_message_id: result.message_id,
        });
        sent++;
      } catch (error) {
        failed++;
        const status =
          accepted || error.uncertain
            ? 'uncertain'
            : error.permanent || error.blocked || row.attempts >= 3
              ? 'failed'
              : 'retry';
        await this.adminDb.rpc('news_finish_delivery', {
          delivery_id: row.id,
          token: row.lease_token,
          result_status: status,
          failure: error.message,
          retry_seconds: error.retryAfter || 300,
        });
        if (error.blocked) {
          await this.adminDb.patch(
            'news_telegram_links',
            { owner_id: row.owner_id },
            { chat_id: null },
          );
        }
      }
      if (started) await new Promise((resolve) => setTimeout(resolve, 1100));
    }
    return { sent, failed, configured: true };
  }
  async sendNow() {
    if (!this.env.TELEGRAM_BOT_TOKEN) throw failure('Chưa cấu hình TELEGRAM_BOT_TOKEN.');
    const preferences = await this.preferences();
    if (!preferences.enabled) throw failure('Bật gửi Telegram trong cấu hình trước khi gửi.');
    const queued = await this.enqueue(this.ownerId, preferences);
    return {
      queued,
      ...(await this.deliver({ ownerId: this.ownerId, limit: preferences.max_items })),
    };
  }
  async processBotRequests({
    ownerId = null,
    deadline = Date.now() + 220000,
    deferDelivery = false,
    signal,
  } = {}) {
    if (!this.adminDb || !this.env.TELEGRAM_BOT_TOKEN) return null;
    const db = signal ? this.adminDb.withSignal(signal) : this.adminDb;
    const [request] = await db.rpc('news_claim_bot_request', { for_owner: ownerId });
    if (!request) return null;
    const requestId = String(request.id);
    const [link] = await db.read('news_telegram_links', { owner_id: request.owner_id });
    if (!link?.chat_id) {
      await db.patch(
        'news_bot_requests',
        { id: request.id },
        { status: 'failed', error: 'Telegram đã ngắt kết nối.' },
      );
      return { failed: true };
    }
    let result;
    try {
      const settings = validatePreferences(request.settings);
      const report = await this.discovery.collect([settings], {
        maxQueries: 3,
        deadline: Math.min(deadline - (deferDelivery ? 5000 : 110000), Date.now() + 60000),
      });
      const queued = await this.enqueue(request.owner_id, settings, { requestId, signal });
      const sent = deferDelivery
        ? { sent: 0 }
        : await this.deliver({
            ownerId: request.owner_id,
            requestId,
            limit: settings.max_items,
            deadline,
          });
      result = { queued, ...sent };
      await db.patch(
        'news_bot_requests',
        { id: request.id },
        { status: 'done', result, finished_at: new Date().toISOString() },
      );
      await this.telegram.send(
        link.chat_id,
        `✅ <b>Đã xử lý yêu cầu</b>\n${
          !queued
            ? '📭 Chưa có tin mới khớp hoặc các bài đã được gửi trước đó.'
            : deferDelivery
              ? `📬 ${queued} tin mới sẽ được gửi ngay sau tin nhắn này, trong hạn mức ${settings.daily_limit} tin/24 giờ.`
              : `📬 Đã gửi ${sent.sent} tin · ${queued} tin mới vào hàng đợi.${queued > sent.sent ? '\nTin còn chờ sẽ được xử lý ở lượt Cron tiếp theo, theo hạn mức gửi.' : ''}`
        }${report.partial ? '\n⚠️ Một số nguồn hoặc truy vấn chưa quét hết trong lượt này.' : ''}`,
        { reply_markup: MAIN_KEYBOARD },
      );
    } catch (error) {
      const timedOut = Boolean(signal?.aborted);
      // After a timeout the signal-bound db refuses writes; record the failure
      // with the plain admin client so the user is told instead of left waiting.
      if (!result)
        await this.adminDb
          .patch(
            'news_bot_requests',
            { id: request.id },
            {
              status: 'failed',
              error: (timedOut
                ? String(signal.reason?.message || error.message)
                : error.message
              ).slice(0, 500),
            },
          )
          .catch(() => {});
      await this.telegram
        .send(
          link.chat_id,
          timedOut
            ? '⚠️ Yêu cầu mất quá nhiều thời gian nên đã dừng. Tin đã vào hàng đợi (nếu có) vẫn được gửi; gửi /capnhat để thử lại.'
            : '⚠️ Chưa hoàn tất yêu cầu. Kiểm tra Lịch sử gửi trên web và thử /capnhat sau.',
          { reply_markup: MAIN_KEYBOARD },
        )
        .catch(() => {});
      result ||= { failed: true, ...(timedOut ? { timed_out: true } : {}) };
    }
    return result;
  }
  async retryDelivery(id, confirmed) {
    if (!this.adminDb) throw failure('Cần cấu hình worker để thử gửi lại.');
    const [row] = await this.db.read('news_deliveries', { id, owner_id: this.ownerId });
    if (!row) throw failure('Không tìm thấy lượt gửi.', 404);
    if (!['failed', 'uncertain'].includes(row.status))
      throw failure('Lượt gửi đang chờ hoặc đã thành công.');
    if (row.status === 'uncertain' && confirmed !== true)
      throw failure('Kiểm tra Telegram và xác nhận trước khi gửi lại.');
    await this.adminDb.patch(
      'news_deliveries',
      { id, owner_id: this.ownerId, status: row.status },
      {
        status: 'retry',
        attempts: 0,
        error: null,
        lease_token: null,
        lease_until: null,
        next_attempt_at: new Date().toISOString(),
      },
    );
    return { queued: true };
  }
  async cycle() {
    const cycleStart = Date.now();
    const base = Math.floor(cycleStart / 3600000) * 3600000;
    const baseISO = new Date(base).toISOString();
    if (!this.adminDb) throw failure('Thiếu cấu hình worker Supabase.');
    const token = await this.adminDb.rpc('news_acquire_cycle');
    if (!token) return { skipped: true, reason: 'Một lượt quét khác đang chạy.' };
    // Stay below the 280-second cycle lease and Vercel's 300-second limit.
    const deadline = cycleStart + 270000;
    try {
      // Queue manual results first; the shared delivery step below sends them.
      // A failed manual worker must never prevent scheduled collection.
      let manual = null;
      const controller = new AbortController();
      let manualTimer;
      try {
        const timeout = new Promise((_, reject) => {
          manualTimer = setTimeout(() => {
            const error = new Error(
              'Đã hết 60 giây xử lý yêu cầu Telegram; tiếp tục lượt quét định kỳ.',
            );
            controller.abort(error);
            reject(error);
          }, 60000);
        });
        // The worker may settle after the timeout wins the race; handle that late
        // result here so it never becomes an unhandled rejection.
        const work = this.processBotRequests({
          deadline: Math.min(deadline, Date.now() + 60000),
          deferDelivery: true,
          signal: controller.signal,
        }).catch((error) => {
          console.warn('Không xử lý được yêu cầu Telegram:', error.message);
          return null;
        });
        manual = await Promise.race([work, timeout]);
      } catch (error) {
        console.warn('Không xử lý được yêu cầu Telegram:', error.message);
      } finally {
        clearTimeout(manualTimer);
        controller.abort();
      }
      const totalDue = await this.adminDb.countDue(baseISO);
      // Read every enabled subscription (ordered by next_run_at, so due ones come
      // first): collection covers all users' topics every hour, while only due
      // users are queued for delivery below.
      const valid = [];
      let offset = 0;
      while (Date.now() < deadline - 100000) {
        const page = await this.adminDb.read(
          'news_subscriptions',
          { 'settings->>enabled': 'true' },
          100,
          { offset },
        );
        for (const row of page) {
          try {
            const settings = validatePreferences(row.settings);
            if (settings.enabled) valid.push({ ...row, settings });
          } catch {
            /* Invalid stored preferences remain deferred until corrected. */
          }
        }
        offset += page.length;
        if (page.length < 100) break;
      }
      const [runtime] = await this.adminDb.read('news_runtime', { id: 'discovery' });
      const report = await this.discovery.collect(
        valid.length ? valid.map((row) => row.settings) : [DEFAULT_NEWS],
        {
          cursor: runtime?.cursor || 0,
          maxQueries: 8,
          deadline: Math.min(deadline - 95000, Date.now() + 130000),
        },
      );
      await this.adminDb.put('news_runtime', {
        id: 'discovery',
        cursor: report.next_cursor,
        report,
      });
      let queued = 0,
        handled = 0;
      for (const row of valid) {
        if (Date.parse(row.next_run_at) > base || Date.now() > deadline - 85000) continue;
        queued += await this.enqueue(row.owner_id, row.settings);
        await this.adminDb.patch(
          'news_subscriptions',
          { owner_id: row.owner_id },
          { next_run_at: nextNewsRun(row.settings, base) },
        );
        handled++;
      }
      const deferred = Math.max(0, totalDue - handled);
      if (deferred)
        console.warn(`Còn ${deferred} đăng ký đến hạn chưa xử lý; sẽ thử lại ở lượt Cron sau.`);
      const delivered = await this.deliver({ deadline });
      if (this.adminDb.store) await this.adminDb.cleanup();
      return {
        collection: report,
        queued,
        deferred,
        ...delivered,
        ...(manual ? { bot_request: manual } : {}),
      };
    } finally {
      await this.adminDb.releaseCycle(token);
    }
  }
}

export async function receiveTelegram(update, { db, telegram, dispatch }) {
  const message = update.message;
  if (message?.chat?.type !== 'private' || typeof message.text !== 'string') return { ok: true };
  if (!db.store && !Number.isSafeInteger(update.update_id)) return { ok: true };
  if (await handleBotCommand(update, { db, telegram, dispatch })) return { ok: true };
  if (db.store && Number.isSafeInteger(update.update_id)) {
    const id = String(update.update_id);
    if ((await db.read('news_telegram_updates', { id })).length) return { ok: true };
    await db.put('news_telegram_updates', { id, processed_at: new Date().toISOString() }, true);
  }
  if (/^\/stop(?:@\w+)?$/i.test(message.text.trim())) {
    if (!db.store) {
      await db.rpc('news_stop_chat', {
        telegram_chat_id: message.chat.id,
        telegram_update_id: update.update_id,
      });
      return { ok: true };
    }
    const [link] = await db.read('news_telegram_links', { chat_id: message.chat.id });
    if (link) {
      await db.patch(
        'news_telegram_links',
        { owner_id: link.owner_id },
        { chat_id: null, code_hash: null },
      );
      const [subscription] = await db.read('news_subscriptions', { owner_id: link.owner_id });
      if (subscription)
        await db.patch(
          'news_subscriptions',
          { owner_id: link.owner_id },
          { settings: { ...subscription.settings, enabled: false } },
        );
    }
    return { ok: true };
  }
  const match = message.text.trim().match(/^\/start(?:@\w+)? ([A-Za-z0-9_-]{32})$/i);
  if (!match) return { ok: true };
  const codeHash = tokenHash(match[1]);
  let owner;
  if (db.store) {
    const [link] = await db.read('news_telegram_links', { code_hash: codeHash });
    if (link && Date.parse(link.expires_at) > Date.now()) {
      owner = link.owner_id;
      await db.patch(
        'news_telegram_links',
        { owner_id: owner },
        {
          chat_id: message.chat.id,
          code_hash: null,
          expires_at: null,
          connected_at: new Date().toISOString(),
        },
      );
    }
  } else
    owner = await db.rpc('news_finish_link', {
      link_code_hash: codeHash,
      telegram_chat_id: message.chat.id,
      telegram_update_id: update.update_id,
    });
  if (owner)
    await telegram.send(
      message.chat.id,
      'Đã liên kết System 01. Bật gửi bản tin trên web để bắt đầu. / Linked to System 01. Enable delivery on the website to start.\n/stop — Dừng nhận tin / Stop delivery',
      { reply_markup: MAIN_KEYBOARD },
    );
  return { ok: true };
}
