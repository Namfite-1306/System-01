import test from 'node:test';
import assert from 'node:assert/strict';
import { BilingualNews, messageHTML, repositoryField } from '../lib/telegram.mjs';

const repo = {
  kind: 'repository',
  title: 'owner/spreadsheet-tools',
  summary: 'Description plus AI agent tags',
  repository_description: 'Evaluate spreadsheet formulas.',
  repository_topics: ['spreadsheet', 'developer-tools'],
  language: 'en',
  url: 'https://github.com/owner/spreadsheet-tools',
  published_at: '2026-12-03T00:00:00Z',
  source_name: 'GitHub',
};
test('Repository messages keep original name, render three bilingual fields and escape content', () => {
  const html = messageHTML(repo, {
    vi: {
      title: 'Tên đã dịch sai',
      summary: 'Tính công thức <script>',
      field: 'Dữ liệu & phân tích',
    },
    en: { title: 'Wrong name', summary: 'Evaluate formulas.', field: 'Data and analytics' },
  });
  for (const label of ['Tên', 'Làm gì', 'Lĩnh vực', 'Name', 'What it does', 'Field'])
    assert.ok(html.includes(`<b>${label}:</b>`));
  assert.equal(html.split('owner/spreadsheet-tools').length - 1, 3); // Both names and the source URL.
  assert.ok(!html.includes('Tên đã dịch sai'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('Dữ liệu &amp; phân tích'));
});
test('Repository fallback uses metadata for fields, preserves names and translates description only', async () => {
  const calls = [];
  const service = new BilingualNews({
    translator: {
      translate: async (text, source, target) => {
        calls.push(text);
        return { translation: `${target}: ${text}` };
      },
    },
  });
  const prepared = await service.prepare(repo);
  assert.deepEqual(calls, [repo.repository_description, repo.repository_description]);
  assert.equal(prepared.vi.title, repo.title);
  assert.ok(prepared.vi.field.includes('Dữ liệu'));
  assert.ok(!prepared.vi.summary.includes('AI agent tags'));
  const legacy = { ...repo };
  delete legacy.repository_topics;
  delete legacy.repository_description;
  const html = messageHTML(legacy, {
    vi: { title: 'legacy', summary: 'Mô tả' },
    en: { title: 'legacy', summary: 'Description' },
  });
  assert.ok(html.includes('<b>Lĩnh vực:</b>'));
  assert.equal(
    repositoryField({ title: 'unknown', summary: '' }).vi,
    'Chưa xác định từ thông tin nguồn',
  );
});
test('AI preparation requests structured repo purpose and field without inventing missing metadata', async () => {
  let request;
  const service = new BilingualNews({
    key: 'test',
    generate: async (input) => {
      request = input;
      return {
        vi: { title: repo.title, summary: 'Tính công thức.', field: 'Dữ liệu' },
        en: { title: repo.title, summary: 'Evaluate formulas.', field: 'Data' },
      };
    },
  });
  await service.prepare(repo);
  assert.ok(request.schema.properties.vi.required.includes('field'));
  assert.equal(request.input.description, repo.repository_description);
  assert.deepEqual(request.input.topics, repo.repository_topics);
  assert.match(request.instructions, /preserve the exact original/i);
});
