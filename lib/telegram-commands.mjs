import {
  DEFAULT_NEWS,
  TOPICS,
  UPDATE_GROUPS,
  groupPreferences,
  validatePreferences,
} from './personalization.mjs';
import { escapeHTML } from './telegram.mjs';
import { nextNewsRun } from './news-schedule.mjs';

export const BOT_COMMANDS = [
  { command: 'start', description: '🏠 Mở bảng điều khiển' },
  { command: 'capnhat', description: '📰 Chọn nhóm tin để cập nhật' },
  { command: 'settime', description: '🕒 Đặt giờ nhận tin Việt Nam' },
  { command: 'field', description: '🎯 Nhận tin theo lĩnh vực' },
  { command: 'stop', description: '⏸ Ngắt liên kết và dừng nhận tin' },
];
const button = (text, style) => ({ text, ...(style ? { style } : {}) });
export const MAIN_KEYBOARD = {
  keyboard: [
    [button('🏠 /start'), button('📰 /capnhat', 'success')],
    [button('🕒 /settime', 'primary'), button('🎯 /field', 'primary')],
  ],
  resize_keyboard: true,
  is_persistent: true,
};
const FIELD_BUTTONS = {
  '🌍 Thế giới': 'world',
  '🤖 AI': 'ai',
  '💻 Công nghệ': 'technology',
  '💼 Kinh tế': 'business',
};
const TIME_BUTTONS = ['07:00', '12:00', '18:00', '21:00'];
export const UPDATE_KEYBOARD = {
  keyboard: [
    ...Object.values(UPDATE_GROUPS).map((group) => [button(group.label, 'primary')]),
    ['🏠 /start'],
  ],
  resize_keyboard: true,
  is_persistent: true,
};
export function parseBotCommand(text) {
  const clean = text.trim().replace(/^[^/]*?(?=\/)/u, '');
  const match = clean.match(
    /^\/(start|capnhat|settime|field|stop|cancel)(?:@\w+)?(?:\s+([\s\S]*))?$/i,
  );
  return match ? { name: match[1].toLowerCase(), argument: (match[2] || '').trim() } : null;
}
export async function registerBotCommands(telegram) {
  await telegram.call('setMyCommands', { commands: BOT_COMMANDS });
  await telegram.call('setChatMenuButton', { menu_button: { type: 'commands' } });
}
export async function handleBotCommand(update, { db, telegram, dispatch }) {
  const message = update.message;
  const chatId = message.chat.id;
  let command = parseBotCommand(message.text);
  // Linking and stopping are handled by their existing transactional RPCs.
  if (command?.name === 'stop' || (command?.name === 'start' && command.argument)) return false;
  if (!Number.isSafeInteger(update.update_id)) return false;
  const [link] = await db.read('news_telegram_links', { chat_id: chatId });
  const reply = (html, markup = MAIN_KEYBOARD) =>
    telegram.send(chatId, html, { reply_markup: markup });
  if (!link) {
    if (command)
      await reply(
        '🔗 <b>Chưa liên kết tài khoản</b>\nMở System 01 → Kết nối Telegram → dùng liên kết mới để nhấn Start. / Open the website to link your account.',
      );
    return true;
  }
  const ownerId = link.owner_id;
  const inputId = `bot-input:${ownerId}`;
  const [pending] = await db.read('news_runtime', { id: inputId });
  const state = pending?.report;
  const text = message.text.trim();
  const updateGroup = Object.entries(UPDATE_GROUPS).find(([, group]) => group.label === text)?.[0];
  if (!command && updateGroup) command = { name: 'capnhat', argument: updateGroup };
  if (!command && FIELD_BUTTONS[text]) command = { name: 'field', argument: FIELD_BUTTONS[text] };
  if (!command && /^🕒 \d\d:\d\d$/.test(text))
    command = { name: 'settime', argument: text.slice(3).trim() };
  if (!command && text === '↩️ Giữ lịch theo khoảng cách')
    command = { name: 'settime', argument: 'off' };
  if (!command && state?.expires_at > Date.now() && ['settime', 'field'].includes(state.command))
    command = { name: state.command, argument: text };
  if (!command) return true;
  const [subscription] = await db.read('news_subscriptions', { owner_id: ownerId });
  const settings = validatePreferences(subscription?.settings || DEFAULT_NEWS);
  if (!subscription)
    await db.put(
      'news_subscriptions',
      { owner_id: ownerId, settings, next_run_at: nextNewsRun(settings, Date.now(), true) },
      true,
    );
  if (['capnhat', 'field'].includes(command.name) && command.argument) {
    let requested = settings;
    let selectionLabel = command.argument;
    if (command.name === 'capnhat') {
      const aliases = {
        1: 'economy_world',
        2: 'technology_news',
        3: 'technology_learning',
        kinhte: 'economy_world',
        congnghe: 'technology_news',
        kienthuc: 'technology_learning',
      };
      const group = aliases[command.argument.toLowerCase()] || command.argument.toLowerCase();
      if (!UPDATE_GROUPS[group]) {
        await reply('📰 Chọn một trong ba nhóm cập nhật bên dưới.', UPDATE_KEYBOARD);
        return true;
      }
      requested = groupPreferences(settings, group);
      selectionLabel = UPDATE_GROUPS[group].label;
    }
    if (command.name === 'field') {
      const aliases = {
        'thế giới': 'world',
        'công nghệ': 'technology',
        'kinh tế': 'business',
        'trí tuệ nhân tạo': 'ai',
      };
      const term = command.argument.toLowerCase();
      const topic = TOPICS[term] ? term : aliases[term];
      if (term.length > 100) {
        await reply('⚠️ Từ khóa lĩnh vực tối đa 100 ký tự.');
        return true;
      }
      requested = validatePreferences({
        ...settings,
        update_group: 'all',
        topics: topic ? [topic] : [],
        queries: topic
          ? { vi: [], en: [], zh: [] }
          : Object.fromEntries(settings.languages.map((l) => [l, [command.argument]])),
        github_queries: [],
      });
    }
    const outcome = await db.rpc('news_queue_bot_request', {
      telegram_update_id: update.update_id,
      for_owner: ownerId,
      requested_settings: requested,
    });
    if (outcome === 'duplicate') return true;
    if (outcome === 'busy') {
      await reply('⏳ Đang xử lý lượt trước. Vui lòng đợi một chút rồi thử lại.');
      return true;
    }
    await db.put('news_runtime', { id: inputId, report: {} });
    await reply(
      `📰 <b>Đã nhận yêu cầu cập nhật</b>\n🎯 <b>${escapeHTML(selectionLabel)}</b>\nĐang quét và chuẩn bị tối đa ${settings.max_items} tin chưa gửi, trong hạn mức ${settings.daily_limit} tin/24 giờ. / Preparing your news.`,
    );
    if (dispatch) dispatch(ownerId);
    return true;
  }
  if (!(await db.rpc('news_accept_bot_update', { telegram_update_id: update.update_id })))
    return true;
  if (command.name === 'capnhat') {
    await db.put('news_runtime', { id: inputId, report: {} });
    await reply(
      '📰 <b>Bạn muốn cập nhật nhóm nào?</b>\n\n🌍 <b>Kinh tế và thế giới</b> — Kinh tế, kinh doanh và tình hình quốc tế.\n💻 <b>Tin tức công nghệ</b> — Diễn biến ngành công nghệ và AI.\n🧩 <b>Repo và kiến thức công nghệ mới</b> — Repo GitHub, hướng dẫn, nghiên cứu, framework và cách áp dụng.\n\nChọn một nút bên dưới. / Choose a news group.',
      UPDATE_KEYBOARD,
    );
    return true;
  }
  if (command.name === 'settime' && command.argument) {
    const times =
      command.argument.toLowerCase() === 'off'
        ? []
        : command.argument.split(/[,;\s]+/).filter(Boolean);
    let changed;
    try {
      changed = validatePreferences({ ...settings, receive_times: times }, { strictTimes: true });
    } catch {
      await reply(
        '⚠️ Chỉ nhận giờ chẵn HH:00. Nhập tối đa 4 giờ theo dạng <code>/settime 07:00,12:00,18:00</code>. Giờ Việt Nam UTC+7. Gửi <code>/settime off</code> để dùng lại khoảng cách giữa các lượt.',
      );
      return true;
    }
    const next = nextNewsRun(changed, Date.now(), true);
    await db.put('news_subscriptions', {
      owner_id: ownerId,
      settings: changed,
      next_run_at: next,
      updated_at: new Date().toISOString(),
    });
    await db.put('news_runtime', { id: inputId, report: {} });
    await reply(
      `✅ <b>Đã lưu lịch nhận</b>\n${times.length ? `🕒 ${changed.receive_times.join(' · ')} hằng ngày (UTC+7).` : `↩️ Mỗi ${changed.interval_minutes} phút.`}\n${changed.enabled ? '' : '⏸ Gửi tự động đang tắt. Bật gửi trên web để áp dụng lịch.\n'}Cron kiểm tra vào đầu mỗi giờ; tin có thể đến sau giờ đặt do thu thập và dịch.`,
    );
    return true;
  }
  if (command.name === 'settime' || command.name === 'field') {
    await db.put('news_runtime', {
      id: inputId,
      report: { command: command.name, expires_at: Date.now() + 1200000 },
    });
    if (command.name === 'settime')
      await reply(
        `🕒 <b>Đặt giờ nhận tin (UTC+7)</b>\n${settings.receive_times.length ? `Lịch hiện tại: ${settings.receive_times.join(', ')}.\n` : ''}Chọn giờ chẵn HH:00 hoặc gửi tối đa 4 giờ chẵn, ví dụ <code>07:00,12:00,18:00</code>. Lịch giờ sẽ thay cho khoảng cách giữa các lượt. / Choose daily delivery times.`,
        {
          keyboard: [
            TIME_BUTTONS.slice(0, 2).map((t) => button(`🕒 ${t}`, 'primary')),
            TIME_BUTTONS.slice(2).map((t) => button(`🕒 ${t}`, 'primary')),
            ['↩️ Giữ lịch theo khoảng cách', '🏠 /start'],
          ],
          resize_keyboard: true,
        },
      );
    else
      await reply(
        '🎯 <b>Bạn muốn nhận tin mảng nào?</b>\nChọn nút hoặc gửi từ khóa, ví dụ <code>/field quản lý dự án</code>. Lượt này chỉ lấy lĩnh vực được chọn; sở thích thường ngày vẫn giữ nguyên. / Choose a field for this update.',
        {
          keyboard: [
            Object.keys(FIELD_BUTTONS)
              .slice(0, 2)
              .map((t) => button(t, 'primary')),
            Object.keys(FIELD_BUTTONS)
              .slice(2)
              .map((t) => button(t, 'primary')),
            ['🏠 /start'],
          ],
          resize_keyboard: true,
        },
      );
    return true;
  }
  await db.put('news_runtime', { id: inputId, report: {} });
  if (command.name === 'start') await registerBotCommands(telegram);
  await reply(
    `🏠 <b>SYSTEM 01 · Bảng điều khiển</b>\n\n📰 <b>/capnhat</b> — Quét và gửi tin ngay\n🕒 <b>/settime</b> — Đặt giờ nhận hằng ngày\n🎯 <b>/field</b> — Nhận tin theo lĩnh vực\n⏸ <b>/stop</b> — Ngắt liên kết\n\n${settings.enabled ? '🟢' : '🟡'} Tự động: <b>${settings.enabled ? 'Đang bật' : 'Đang tắt'}</b>\n🕒 ${settings.receive_times.length ? settings.receive_times.join(', ') + ' (UTC+7)' : `Mỗi ${settings.interval_minutes} phút`}\n📬 Tối đa ${settings.max_items} tin/lượt · ${settings.daily_limit} tin/24 giờ\n\nChọn nút bên dưới để thao tác. / Use the buttons below.`,
  );
  return true;
}
