import { SOURCES, fetchFeed, searchNews, hash, canonical, clean } from './news.mjs';
import { discoveryQueries, DEFAULT_NEWS } from './personalization.mjs';

export async function githubRepositories(
  query,
  { token = '', request = fetch, clock = Date.now() } = {},
) {
  const terms =
    String(query)
      .match(/[\p{L}\p{N}+#.-]+/gu)
      ?.join(' ') || '';
  if (terms.length < 2 || terms.length > 100)
    throw new Error('Từ khóa GitHub cần từ 2 đến 100 ký tự.');
  const since = new Date(clock - 30 * 86400000).toISOString().slice(0, 10);
  const url = new URL('https://api.github.com/search/repositories');
  url.search = new URLSearchParams({
    q: `${terms} in:name,description,topics created:>=${since} fork:false archived:false is:public`,
    sort: 'updated',
    order: 'desc',
    per_page: '30',
  });
  const response = await request(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'ResearchStudio',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    signal: AbortSignal.timeout(15000),
    redirect: 'error',
  });
  if (!response.ok)
    throw new Error(`GitHub HTTP ${response.status}; kiểm tra hạn mức tìm kiếm và GITHUB_TOKEN.`);
  const body = await response.json();
  const articles = (body.items || [])
    .filter(
      (repo) =>
        !repo.private &&
        !repo.fork &&
        !repo.archived &&
        /^https:\/\/github\.com\/[^/]+\/[^/]+$/.test(repo.html_url || ''),
    )
    .map((repo) => ({
      id: hash(repo.html_url),
      url: canonical(repo.html_url),
      title: repo.full_name,
      summary: clean(`${repo.description || ''} ${(repo.topics || []).join(' ')}`).slice(0, 1000),
      repository_description: clean(repo.description || '').slice(0, 1000),
      repository_topics: (repo.topics || [])
        .filter((t) => typeof t === 'string')
        .slice(0, 20)
        .map((t) => t.slice(0, 60)),
      repository_language: typeof repo.language === 'string' ? repo.language.slice(0, 60) : '',
      source_id: 'github-search',
      source_name: 'GitHub',
      language: /\p{Script=Han}/u.test(repo.description || '') ? 'zh' : 'en',
      topic: 'GitHub',
      kind: 'repository',
      published_at: repo.created_at,
      updated_at: repo.pushed_at,
      fetched_at: new Date(clock).toISOString(),
      is_demo: false,
      stars: repo.stargazers_count,
    }));
  return { articles, partial: Boolean(body.incomplete_results) };
}

export class Discovery {
  constructor(
    studio,
    {
      githubToken = '',
      readRSS = fetchFeed,
      search = searchNews,
      repositories = githubRepositories,
    } = {},
  ) {
    this.studio = studio;
    this.githubToken = githubToken;
    this.readRSS = readRSS;
    this.search = search;
    this.repositories = repositories;
  }
  async collect(
    preferences = [DEFAULT_NEWS],
    { cursor = 0, maxQueries = 6, deadline = Date.now() + 180000 } = {},
  ) {
    const reports = [],
      articles = [];
    const languages = new Set(preferences.flatMap((p) => p.languages));
    const settings = new Map((await this.studio.store.all('source')).map((s) => [s.id, s]));
    const sources = SOURCES.filter(
      (s) => languages.has(s.language) && settings.get(s.id)?.enabled !== false,
    );
    for (let i = 0; i < sources.length && Date.now() < deadline - 22000; i += 4) {
      await Promise.all(
        sources.slice(i, i + 4).map(async (source) => {
          const prior = settings.get(source.id) || source;
          if (Date.parse(prior.last_checked) > Date.now() - 600000 && prior.last_status === 'ok')
            return;
          try {
            const found = await this.readRSS(source);
            articles.push(...found);
            reports.push({ source: source.name, status: 'ok', fetched: found.length });
            await this.studio.store.put('source', {
              ...prior,
              url: source.url,
              last_checked: new Date().toISOString(),
              last_status: 'ok',
              last_error: null,
            });
          } catch (error) {
            reports.push({ source: source.name, status: 'error', error: error.message });
            await this.studio.store.put('source', {
              ...prior,
              last_checked: new Date().toISOString(),
              last_status: 'error',
              last_error: error.message,
            });
          }
        }),
      );
    }
    const queries = [
      ...new Map(
        preferences
          .flatMap(discoveryQueries)
          .map((q) => [`${q.language}:${q.query}`, { ...q, type: 'news' }]),
      ).values(),
    ];
    for (const query of new Set(preferences.flatMap((p) => p.github_queries)))
      queries.push({ query, type: 'github' });
    if (preferences.some((p) => p.update_group === 'technology_learning'))
      queries.sort((a, b) => Number(b.type === 'github') - Number(a.type === 'github'));
    const selected = [];
    for (let i = 0; i < Math.min(maxQueries, queries.length); i++)
      selected.push(queries[(cursor + i) % queries.length]);
    let completed = 0;
    for (const query of selected) {
      if (Date.now() >= deadline - 22000) break;
      try {
        if (query.type === 'github') {
          const result = await this.repositories(query.query, { token: this.githubToken });
          articles.push(...result.articles);
          reports.push({
            source: 'GitHub Search',
            status: result.partial ? 'partial' : 'ok',
            fetched: result.articles.length,
          });
        } else {
          const result = await this.search(query.query, 7, [query.language]);
          articles.push(...result);
          reports.push({
            source: `Google News · ${query.language}`,
            status: result.search_report?.partial ? 'partial' : 'ok',
            fetched: result.length,
          });
        }
      } catch (error) {
        reports.push({
          source: query.type === 'github' ? 'GitHub Search' : `Google News · ${query.language}`,
          status: 'error',
          error: error.message,
        });
      }
      completed++;
    }
    const result = await this.studio.importArticles(articles);
    return {
      ...result,
      reports,
      checked_at: new Date().toISOString(),
      query_count: queries.length,
      queries_completed: completed,
      next_cursor: queries.length ? (cursor + completed) % queries.length : 0,
      partial: completed < queries.length || reports.some((r) => r.status !== 'ok'),
      scope: 'RSS và Google News tiếng Việt, Anh, Trung; GitHub Search với repo tạo trong 30 ngày.',
    };
  }
}
