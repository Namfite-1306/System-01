import { esc } from './ui-utils.js';

const splitLines = (value) =>
  value
    .split(/\n/)
    .map((line) => line.trim())
    .filter(Boolean);
const topicLabels = {
  world: 'Thế giới',
  ai: 'AI và công cụ làm việc',
  technology: 'Công nghệ',
  business: 'Kinh tế và kinh doanh',
};
const statusLabels = {
  pending: 'Chờ gửi',
  preparing: 'Đang dịch',
  sending: 'Đang gửi',
  sent: 'Đã gửi',
  retry: 'Chờ thử lại',
  failed: 'Gửi lỗi',
  uncertain: 'Cần kiểm tra trên Telegram',
};
const field = (label, name, value, help = '') =>
  `<label class="news-field">${label}<textarea name="${name}" rows="3" maxlength="1200">${esc(value)}</textarea>${help ? `<small>${help}</small>` : ''}</label>`;
const options = (values, current, suffix = '') =>
  values
    .map(
      (value) =>
        `<option value="${value}" ${value === current ? 'selected' : ''}>${value}${suffix}</option>`,
    )
    .join('');
function inboxMarkup(inbox) {
  return `<section class="news-inbox"><div class="panel-heading"><h2>Tin phù hợp</h2><span>${inbox.articles.length} tin hiển thị</span></div><p class="news-help">${esc(inbox.scope)} Đã xét ${inbox.candidates_scanned} mục gần nhất.${inbox.capped ? ' Kho có thể còn tin ngoài giới hạn xét 2.000 mục.' : ''}</p>${inbox.articles.length ? inbox.articles.map((article) => `<article class="news-card"><div class="news-meta">${esc(article.source_name)} · ${esc(article.language.toUpperCase())} · ${new Date(article.published_at).toLocaleString('vi-VN')}</div><h3><a href="${esc(article.url)}" target="_blank" rel="noopener noreferrer">${esc(article.title)}</a></h3><p>${esc(article.summary)}</p><small>Khớp ${esc(article.matched_topics.join(', '))}</small></article>`).join('') : '<div class="empty"><h3>Chưa có tin khớp sở thích</h3><p>Lưu chủ đề và từ khóa, sau đó chọn Quét nguồn ngay.</p></div>'}</section>`;
}
function collectionMarkup(last) {
  return `<section class="panel" id="news-source-report"><h2>Độ phủ nguồn</h2>${last ? `<p>${last.mode === 'background' ? 'Quét nền gần nhất' : 'Quét theo yêu cầu gần nhất'} ${new Date(last.checked_at).toLocaleString('vi-VN')}</p><p>${last.queries_completed}/${last.query_count} truy vấn trong lượt gần nhất.</p><ul class="news-source-health">${last.reports.map((report) => `<li>${esc(report.source)}<span>${report.status === 'ok' ? `${report.fetched} mục` : esc(report.error || 'Kết quả một phần')}</span></li>`).join('')}</ul>` : '<p>Chưa có báo cáo từ worker.</p>'}<p class="news-help">Theo dõi RSS và API công khai. Nguồn có thể trả thiếu tin, giới hạn truy cập hoặc lỗi. Mỗi lượt luân phiên một phần truy vấn để nằm trong thời gian xử lý.</p></section>`;
}
function deliveryMarkup(inbox) {
  return `<section class="panel" id="news-delivery-history"><h2>Lịch sử gửi</h2>${inbox.deliveries.length ? `<ul class="news-source-health">${inbox.deliveries.map((row) => `<li><strong>${esc(row.title)}</strong><span>${esc(statusLabels[row.status] || row.status)}${row.error ? ` · ${esc(row.error)}` : ''}</span>${['failed', 'uncertain'].includes(row.status) ? `<button class="card-action" data-retry-delivery="${esc(row.id)}" data-uncertain="${row.status === 'uncertain'}">Thử gửi lại</button>` : ''}</li>`).join('')}</ul>` : '<p>Các lượt gửi sẽ xuất hiện ở đây.</p>'}</section>`;
}

export async function personalizedPage(api) {
  const [status, inbox, account] = await Promise.all([
    api('/news/preferences'),
    api('/news/inbox'),
    api('/me'),
  ]);
  const p = status.preferences,
    connection = status.telegram;
  const last = status.collection;
  return `<div class="page-head"><div><h1>Bản tin của bạn</h1><p>Theo dõi những chủ đề phục vụ công việc và nhận tin bằng tiếng Việt cùng tiếng Anh trên Telegram.</p></div><button class="btn" id="news-refresh">Quét nguồn ngay</button></div>
  ${!status.setup_complete ? '<section class="news-get-started"><h2>Thiết lập bản tin của bạn</h2><ol><li>Chọn chủ đề hoặc nhập từ khóa riêng, rồi lưu sở thích.</li><li>Liên kết Telegram bằng liên kết dành cho tài khoản này.</li><li>Bật gửi tự động và lưu lại để bắt đầu nhận tin.</li></ol><p>Mỗi người dùng có sở thích, lịch nhận và cuộc chat Telegram riêng. Bạn có thể bỏ các lựa chọn mẫu và theo dõi lĩnh vực khác.</p></section>' : ''}
  <div class="personal-news-layout"><section><form id="news-preferences" class="panel personal-news-form">
  <h2>Chủ đề theo dõi</h2><fieldset class="news-topic-options"><legend class="sr-only">Chọn chủ đề quan tâm</legend>${Object.entries(
    topicLabels,
  )
    .map(
      ([id, label]) =>
        `<label><input type="checkbox" name="topics" value="${id}" ${p.topics.includes(id) ? 'checked' : ''}>${label}</label>`,
    )
    .join('')}</fieldset>
  <label class="news-field">Công việc và mục tiêu của bạn<textarea name="work_context" maxlength="500" rows="2" placeholder="Ví dụ như phân tích kinh doanh, lập trình web hoặc nghiên cứu AI">${esc(p.work_context)}</textarea></label>
  <details class="news-query-details"><summary>Từ khóa riêng và nguồn GitHub</summary><p>Mỗi dòng là một truy vấn. Các từ trong cùng một dòng cần cùng xuất hiện. Các dòng được xét độc lập.</p>
  <div class="news-query-grid">${field('Từ khóa tiếng Việt', 'query_vi', p.queries.vi.join('\n'))}${field('English keywords', 'query_en', p.queries.en.join('\n'))}${field('中文关键词', 'query_zh', p.queries.zh.join('\n'))}</div>
  ${field('Tìm repo GitHub mới', 'github_queries', p.github_queries.join('\n'), 'Tối đa 3 truy vấn. Tìm repo công khai tạo trong 30 ngày gần đây.')}
  ${field('Loại trừ nội dung', 'excluded', p.excluded.join('\n'), 'Mỗi dòng là một từ hoặc cụm cần loại trừ.')}</details>
  <fieldset class="news-topic-options"><legend>Ngôn ngữ nguồn</legend>${[
    ['vi', 'Tiếng Việt'],
    ['en', 'English'],
    ['zh', '中文'],
  ]
    .map(
      ([id, label]) =>
        `<label><input type="checkbox" name="languages" value="${id}" ${p.languages.includes(id) ? 'checked' : ''}>${label}</label>`,
    )
    .join('')}</fieldset>
  <div class="news-query-grid"><label class="news-field">Nhận tin tối đa mỗi lượt<select name="max_items">${options([3, 5, 10], p.max_items, ' tin')}</select></label><label class="news-field">Giới hạn trong 24 giờ<select name="daily_limit">${options([10, 20, 50, 100], p.daily_limit, ' tin')}</select></label><label class="news-field">Độ mới của tin<select name="freshness_hours">${options([24, 48, 168], p.freshness_hours, ' giờ')}</select></label><label class="news-field">Khoảng cách giữa các lượt<select name="interval_minutes">${options([15, 30, 60, 360, 1440], p.interval_minutes, ' phút')}</select></label></div>
  <label class="news-enable"><input type="checkbox" name="enabled" ${p.enabled ? 'checked' : ''}>Bật gửi bản tin qua Telegram</label>
  <p class="news-help">Lịch quét Supabase Cron: đầu mỗi giờ (16:00, 17:00, 18:00…). Giờ nhận Telegram được xét khi worker chạy; các mốc giữa giờ có thể được xử lý ở đầu giờ kế tiếp.</p>
  <div class="button-row"><button class="btn primary" type="submit">Lưu sở thích</button><span id="news-save-status" role="status" aria-live="polite"></span></div></form>
  ${inboxMarkup(inbox)}<p id="news-auto-refresh-status" class="news-help" role="status">Web tự làm mới sau các lượt quét đầu giờ và khi bạn quay lại tab.</p></section>
  <aside class="personal-news-aside"><section class="panel news-account"><h2>Tài khoản của bạn</h2><p class="news-account-email">${esc(account.email || 'Chế độ local · một người dùng')}</p><form id="account-form"><label class="news-field" for="account-name">Tên hiển thị<input id="account-name" name="display_name" value="${esc(account.display_name)}" required maxlength="80" autocomplete="nickname"></label><button class="btn" type="submit">Lưu tên hiển thị</button></form>${account.mode === 'supabase' ? `<details class="news-account-details"><summary>Mã tài khoản</summary><code>${esc(account.id)}</code><p class="news-help">Email dùng để đăng nhập. Mã này xác định tài khoản và dữ liệu của bạn, kể cả khi đổi tên hiển thị.</p></details>` : '<p class="news-help">Bản local dùng chung một kho dữ liệu. Dùng bản Vercel có đăng nhập để tách tài khoản cho nhiều người.</p>'}</section><section class="panel"><h2>Telegram</h2><p>${connection.connected ? 'Đã liên kết tài khoản Telegram.' : connection.configured ? 'Bot sẵn sàng để liên kết.' : 'Chờ cấu hình bot trên máy chủ.'}</p><div class="news-action-stack"><button class="btn" id="telegram-connect">${connection.connected ? 'Liên kết lại' : 'Kết nối Telegram'}</button>${connection.connected ? '<button class="btn" id="telegram-send">Gửi tin phù hợp ngay</button><button class="card-action" id="telegram-disconnect">Ngắt kết nối</button>' : ''}</div><div id="telegram-link" role="status" aria-live="polite"></div><p class="news-help">Liên kết này chỉ dành cho tài khoản đang đăng nhập. Mỗi tin gửi có hai phần VI và EN, thời gian và link nguồn. Gửi /stop cho bot để dừng nhận tin.</p></section>
  ${collectionMarkup(last)}
  ${deliveryMarkup(inbox)}</aside></div>`;
}
export function bindPersonalized({ api, render, busy, waitJob, toast }) {
  const form = document.querySelector('#news-preferences');
  if (!form) return;
  document.querySelector('#account-form').onsubmit = (event) => {
    event.preventDefault();
    busy(event.submitter, async () => {
      const account = await api('/me', 'PATCH', {
        display_name: document.querySelector('#account-name').value,
      });
      document.querySelector('.profile-mini > div').textContent = account.display_name;
      document.querySelector('.avatar').textContent = account.display_name
        .slice(0, 2)
        .toUpperCase();
      toast('Đã lưu tên hiển thị.');
    });
  };
  bindDeliveryRetries({ api, render, busy, toast });
  form.onsubmit = (event) => {
    event.preventDefault();
    busy(form.querySelector('[type="submit"]'), async () => {
      const data = new FormData(form);
      await api('/news/preferences', 'PATCH', {
        topics: data.getAll('topics'),
        languages: data.getAll('languages'),
        queries: Object.fromEntries(
          ['vi', 'en', 'zh'].map((language) => [
            language,
            splitLines(data.get(`query_${language}`)),
          ]),
        ),
        excluded: splitLines(data.get('excluded')),
        github_queries: splitLines(data.get('github_queries')),
        work_context: data.get('work_context'),
        enabled: data.has('enabled'),
        ...Object.fromEntries(
          ['max_items', 'daily_limit', 'freshness_hours', 'interval_minutes'].map((key) => [
            key,
            Number(data.get(key)),
          ]),
        ),
      });
      await render();
      toast('Đã lưu sở thích bản tin.');
    });
  };
  document.querySelector('#news-refresh').onclick = (event) =>
    busy(event.currentTarget, async () => {
      const job = await api('/news/refresh', 'POST', {});
      const report = await waitJob(job.id);
      await render();
      toast(
        `Đã lưu ${report.inserted} tin mới.${report.partial ? ' Một số truy vấn còn chờ lượt sau hoặc nguồn trả lỗi.' : ''}`,
      );
    });
  document.querySelector('#telegram-connect').onclick = (event) =>
    busy(event.currentTarget, async () => {
      const result = await api('/telegram/link', 'POST', {});
      const box = document.querySelector('#telegram-link');
      box.replaceChildren();
      const link = document.createElement('a');
      link.href = result.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Mở Telegram và nhấn Start';
      box.append(link);
      const note = document.createElement('p');
      note.textContent =
        'Liên kết có hiệu lực 10 phút. Sau khi nhấn Start, tải lại trang rồi bật gửi bản tin.';
      box.append(note);
    });
  const send = document.querySelector('#telegram-send');
  if (send)
    send.onclick = (event) =>
      busy(event.currentTarget, async () => {
        const job = await api('/news/send', 'POST', {});
        const result = await waitJob(job.id);
        await render();
        toast(`Đã gửi ${result.sent} tin, ${result.queued} tin được đưa vào hàng đợi.`);
      });
  const disconnect = document.querySelector('#telegram-disconnect');
  if (disconnect)
    disconnect.onclick = (event) =>
      busy(event.currentTarget, async () => {
        await api('/telegram/link', 'DELETE');
        await render();
        toast('Đã ngắt Telegram và dừng gửi tin.');
      });
}

function bindDeliveryRetries({ api, render, busy, toast }) {
  document.querySelectorAll('[data-retry-delivery]').forEach((button) => {
    button.onclick = () =>
      busy(button, async () => {
        const uncertain = button.dataset.uncertain === 'true';
        if (
          uncertain &&
          !window.confirm('Lượt trước có thể đã đến Telegram. Bạn đã kiểm tra và vẫn muốn gửi lại?')
        )
          return;
        await api(`/news/deliveries/${button.dataset.retryDelivery}/retry`, 'POST', {
          confirmed: uncertain,
        });
        await render();
        toast('Đã đưa tin vào hàng đợi thử lại.');
      });
  });
}

export async function refreshPersonalized({ api, render, busy, toast, active = () => true }) {
  const root = document.querySelector('.personal-news-layout');
  if (!root) return;
  const [status, inbox] = await Promise.all([api('/news/preferences'), api('/news/inbox')]);
  if (!active() || !root.isConnected || root !== document.querySelector('.personal-news-layout'))
    return;
  for (const [selector, html] of [
    ['.news-inbox', inboxMarkup(inbox)],
    ['#news-source-report', collectionMarkup(status.collection)],
    ['#news-delivery-history', deliveryMarkup(inbox)],
  ]) {
    const old = document.querySelector(selector);
    if (!old) continue;
    const template = document.createElement('template');
    template.innerHTML = html;
    old.replaceWith(template.content);
  }
  bindDeliveryRetries({ api, render, busy, toast });
  const note = document.querySelector('#news-auto-refresh-status');
  if (note)
    note.textContent = `Đã làm mới danh sách lúc ${new Date().toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}.`;
}
