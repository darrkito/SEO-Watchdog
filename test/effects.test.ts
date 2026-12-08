import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { postEffects, effectsSummary } from '../src/agents/effects.ts';

test('post effects compare all twins and repeat changes against untouched pages', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE approvals (site_id, kind, status, title, payload_json, decided_at); CREATE TABLE metrics (site_id, source, date, page, impressions, clicks)');
  const approval = db.prepare("INSERT INTO approvals VALUES (1, 'post', 'published', ?, ?, ?)");
  const add = (title: string, slug: string, date: string, urls: string[], enSlug?: string) => approval.run(title, JSON.stringify({ slug, urls, enSlug }), date);
  add('New post: Same', 'same', '2026-01-01', ['https://example.com/blog/same']);
  add('Improve: Same', 'same', '2026-02-01', ['https://example.com/en/blog/same-en/'], 'same-en');
  add('Update: Same again', 'same', '2026-02-10', ['https://example.com/blog/same/']);
  add('Improve: Better', 'better', '2026-02-01', ['https://example.com/blog/better', 'https://example.com/en/blog/better-en'], 'better-en');
  add('Improve: Measuring', 'measuring', '2026-03-01', ['https://example.com/blog/measuring']);
  add('Improve: Small', 'small', '2026-02-01', ['https://example.com/blog/small']);
  add('New post: Changed', 'changed', '2026-01-01', ['https://example.com/blog/changed'], 'changed-en');
  const put = db.prepare("INSERT INTO metrics VALUES (1, 'gsc_page', ?, ?, ?, ?)");
  const metric = (date: string, path: string, impressions: number, clicks = 0) => put.run(date, `https://example.com${path}`, impressions, clicks);
  for (const path of ['/blog/same', '/en/blog/same-en', '/blog/better', '/en/blog/better-en']) { metric('2026-01-15', path, 56, 28); metric('2026-03-10', path, path.includes('better') ? 56 : 28, 14); }
  metric('2026-01-15', '/untouched', 280); metric('2026-03-10', '/untouched/', 140);
  metric('2026-01-15', '/blog/changed', 10000); metric('2026-03-10', '/blog/changed', 10000);
  metric('2026-01-15', '/en/blog/changed-en/', 10000); metric('2026-03-10', '/en/blog/changed-en', 10000);
  metric('2026-01-15', '/blog/small', 10); metric('2026-03-10', '/blog/small', 5);
  const rows = postEffects(db, 1), bySlug = Object.fromEntries(rows.map((r) => [r.slug, r]));
  assert.equal(bySlug.same.verdict, 'same'); assert.equal(bySlug.same.changes, 3); assert.equal(bySlug.same.last, '2026-02-10');
  assert.equal(bySlug.same.impressionsPerDay, '4 -> 2'); assert.equal(bySlug.same.clicksPerDay, '2 -> 1'); assert.equal(bySlug.same.vsUntouched, 1);
  assert.equal(bySlug.better.verdict, 'better'); assert.equal(bySlug.better.vsUntouched, 2);
  assert.equal(bySlug.measuring.verdict, 'measuring'); assert.equal(bySlug.small.verdict, 'too little data');
  assert.deepEqual(effectsSummary(rows).counts, { worse: 0, better: 1, same: 1, measuring: 1, 'too little data': 1 });
  db.close();
});
