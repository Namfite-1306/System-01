import { matchesSearch, canonical, hash } from './news.mjs';
import { normalize } from '../dist/ui-utils.js';

export const TOPICS = {
  world: {
    label: 'Thế giới',
    queries: { vi: ['tin quốc tế'], en: ['world news'], zh: ['国际 新闻'] },
  },
  ai: {
    label: 'AI và công cụ làm việc',
    queries: {
      vi: ['trí tuệ nhân tạo', 'công cụ AI'],
      en: ['AI agents', 'agent harness', 'developer AI tools'],
      zh: ['人工智能', '智能体', '大模型'],
    },
  },
  technology: {
    label: 'Công nghệ',
    queries: { vi: ['công nghệ'], en: ['software tools'], zh: ['科技', '开源'] },
  },
  business: {
    label: 'Kinh tế và kinh doanh',
    queries: { vi: ['kinh tế'], en: ['business economy'], zh: ['经济', '財經'] },
  },
};
export const UPDATE_GROUPS = {
  economy_world: { label: '🌍 Kinh tế và thế giới', topics: ['business', 'world'] },
  technology_news: { label: '💻 Tin tức công nghệ', topics: ['technology', 'ai'] },
  technology_learning: {
    label: '🧩 Repo và kiến thức công nghệ mới',
    topics: ['technology', 'ai'],
  },
};
const learningTerms = [
  'tutorial',
  'guide',
  'documentation',
  'paper',
  'framework',
  'sdk',
  'harness',
  'benchmark',
  'walkthrough',
  'agent loop',
  'hướng dẫn',
  'kiến thức',
  'nghiên cứu AI',
  '教程',
  '论文',
  '論文',
  '框架',
  '文档',
];
export function matchesUpdateGroup(article, group) {
  if (!group || group === 'all') return true;
  const repository = article.kind === 'repository';
  const learning =
    repository ||
    article.source_id === 'arxiv-ai' ||
    learningTerms.some((term) => matchesSearch(article, term));
  if (group === 'technology_learning') return learning;
  if (group === 'technology_news') return !learning;
  return !repository;
}
export function groupPreferences(settings, group) {
  if (!UPDATE_GROUPS[group]) throw bad('Nhóm cập nhật không hợp lệ.');
  return validatePreferences({
    ...settings,
    update_group: group,
    topics: UPDATE_GROUPS[group].topics,
    queries:
      group === 'technology_learning'
        ? {
            vi: ['hướng dẫn AI', 'kiến thức công nghệ'],
            en: ['agent harness', 'AI tutorial', 'developer framework'],
            zh: ['人工智能 教程', '开源 框架'],
          }
        : { vi: [], en: [], zh: [] },
    github_queries:
      group === 'technology_learning'
        ? settings.github_queries.length
          ? settings.github_queries
          : ['AI agent']
        : [],
  });
}
export const DEFAULT_NEWS = {
  enabled: false,
  topics: ['world', 'ai'],
  queries: { vi: [], en: [], zh: [] },
  excluded: [],
  github_queries: ['AI agent'],
  languages: ['vi', 'en', 'zh'],
  work_context: '',
  interval_minutes: 60,
  max_items: 5,
  daily_limit: 20,
  freshness_hours: 48,
  receive_times: [],
  update_group: 'all',
};
const bad = (message) => Object.assign(new Error(message), { status: 400 });
function strings(value, limit, length) {
  if (
    !Array.isArray(value) ||
    value.length > limit ||
    value.some((s) => typeof s !== 'string' || s.length > length)
  )
    throw bad('Danh sách chủ đề hoặc từ khóa vượt giới hạn.');
  return [...new Set(value.map((s) => s.trim()).filter(Boolean))];
}
// The worker runs hourly, so saved HH:mm times older than the whole-hour rule
// are rounded up (07:30 -> 08:00) instead of locking the user out.
const ceilHour = (time) => {
  const [hour, minute] = time.split(':').map(Number);
  return `${String((hour + (minute ? 1 : 0)) % 24).padStart(2, '0')}:00`;
};
export function validatePreferences(input, { strictTimes = false } = {}) {
  if (!input || typeof input !== 'object') throw bad('Thiếu cấu hình bản tin.');
  const p = { ...DEFAULT_NEWS, ...input };
  if (p.update_group !== 'all' && !UPDATE_GROUPS[p.update_group])
    throw bad('Nhóm cập nhật không hợp lệ.');
  p.topics = strings(p.topics, 4, 30);
  if (p.topics.some((topic) => !TOPICS[topic])) throw bad('Chủ đề không hợp lệ.');
  p.languages = strings(p.languages, 3, 2);
  if (!p.languages.length || p.languages.some((language) => !['vi', 'en', 'zh'].includes(language)))
    throw bad('Chọn ngôn ngữ nguồn Việt, Anh hoặc Trung.');
  const queries = {};
  for (const language of ['vi', 'en', 'zh'])
    queries[language] = strings(p.queries?.[language] || [], 4, 100);
  p.queries = queries;
  p.excluded = strings(p.excluded, 20, 80);
  p.github_queries = strings(p.github_queries, 3, 100);
  p.receive_times = strings(p.receive_times, 4, 5);
  if (p.receive_times.some((time) => !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)))
    throw bad('Giờ nhận cần theo dạng HH:00, múi giờ Việt Nam (UTC+7).');
  if (strictTimes && p.receive_times.some((time) => !time.endsWith(':00')))
    throw bad('Chỉ nhận giờ chẵn HH:00, ví dụ 07:00, múi giờ Việt Nam (UTC+7).');
  p.receive_times = [...new Set(p.receive_times.map(ceilHour))].sort();
  if (typeof p.work_context !== 'string' || p.work_context.length > 500)
    throw bad('Mô tả công việc tối đa 500 ký tự.');
  if (typeof p.enabled !== 'boolean') throw bad('Trạng thái gửi tin không hợp lệ.');
  for (const [field, allowed] of Object.entries({
    interval_minutes: [15, 30, 60, 360, 1440],
    max_items: [3, 5, 10],
    daily_limit: [10, 20, 50, 100],
    freshness_hours: [24, 48, 168],
  }))
    if (!allowed.includes(p[field])) throw bad(`Giá trị ${field} không hợp lệ.`);
  if ([15, 30].includes(p.interval_minutes)) p.interval_minutes = 60;
  if (
    !p.topics.length &&
    !Object.values(queries).some((terms) => terms.length) &&
    !p.github_queries.length
  )
    throw bad('Chọn một chủ đề hoặc thêm từ khóa theo dõi.');
  return Object.fromEntries(Object.keys(DEFAULT_NEWS).map((key) => [key, p[key]]));
}
export function discoveryQueries(preferences) {
  const p = validatePreferences(preferences);
  return p.languages.flatMap((language) =>
    [
      ...new Set([
        ...p.topics.flatMap((topic) => TOPICS[topic].queries[language] || []),
        ...p.queries[language],
      ]),
    ].map((query) => ({ language, query })),
  );
}
export function itemKey(article) {
  const url = canonical(article.url);
  return hash(
    url || `${article.language}:${normalize(article.title).replace(/[^\p{L}\p{N}]/gu, '')}`,
  );
}
export function rankNews(articles, preferences, clock = Date.now()) {
  const p = validatePreferences(preferences);
  const seenUrls = new Set(),
    seenTitles = new Set();
  return articles
    .flatMap((article) => {
      if (!matchesUpdateGroup(article, p.update_group)) return [];
      const time = Date.parse(article.published_at);
      if (
        article.is_demo ||
        !Number.isFinite(time) ||
        time > clock + 300000 ||
        clock - time > p.freshness_hours * 3600000 ||
        !p.languages.includes(article.language)
      )
        return [];
      if (p.excluded.some((query) => matchesSearch(article, query))) return [];
      const matched = [];
      for (const topic of p.topics) {
        const queries = Object.values(TOPICS[topic].queries).flat();
        if (
          (topic === 'world' && article.topic === 'Thế giới') ||
          (topic === 'business' && ['Kinh tế', 'Kinh doanh'].includes(article.topic)) ||
          (topic === 'technology' && article.topic === 'Công nghệ') ||
          (topic === 'ai' && article.topic === 'AI') ||
          queries.some((query) => matchesSearch(article, query))
        )
          matched.push(TOPICS[topic].label);
      }
      for (const query of Object.values(p.queries).flat())
        if (matchesSearch(article, query)) matched.push(query);
      if (article.kind === 'repository')
        for (const query of p.github_queries)
          if (matchesSearch(article, query)) matched.push(`GitHub · ${query}`);
      if (!matched.length) return [];
      const age = Math.max(0, clock - time) / 3600000;
      const workTerms = normalize(p.work_context)
        .split(/\s+/)
        .filter((word) => word.length > 3);
      const workMatches = workTerms.filter((word) => matchesSearch(article, word)).length;
      return [
        {
          ...article,
          delivery_key: itemKey(article),
          matched_topics: [...new Set(matched)],
          score:
            40 +
            Math.min(20, matched.length * 5) +
            30 * Math.exp(-age / 12) +
            Math.min(10, workMatches * 2),
        },
      ];
    })
    .sort((a, b) => b.score - a.score || b.published_at.localeCompare(a.published_at))
    .filter((article) => {
      const title = normalize(article.title).replace(/[^\p{L}\p{N}]/gu, '');
      if (seenUrls.has(article.delivery_key) || seenTitles.has(title)) return false;
      seenUrls.add(article.delivery_key);
      seenTitles.add(title);
      return true;
    });
}
