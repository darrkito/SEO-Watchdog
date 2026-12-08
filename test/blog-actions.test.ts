import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { blogScores } from '../src/agents/blogscore.ts';
import { coveredQuery } from '../src/agents/agents.ts';

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE runs (id INTEGER, site_id INTEGER, status TEXT); CREATE TABLE pages (id INTEGER, url TEXT); CREATE TABLE snapshots (page_id INTEGER, run_id INTEGER, status INTEGER, extract_json TEXT); CREATE TABLE metrics (site_id INTEGER, source TEXT, date TEXT, page TEXT, query TEXT, impressions INTEGER, clicks INTEGER, position REAL); CREATE TABLE approvals (id INTEGER, site_id INTEGER, kind TEXT, status TEXT, title TEXT, payload_json TEXT, decided_at TEXT, created_at TEXT); INSERT INTO runs VALUES (1, 1, 'ok');`);
  const site = { id: 1, url: 'https://x.test' } as Parameters<typeof blogScores>[1];
  const post = (slug: string, twin = false) => { const id = (db.prepare('SELECT count(*) n FROM pages').get() as { n: number }).n + 1, url = `https://x.test/blog/${slug}`; db.prepare('INSERT INTO pages VALUES (?, ?)').run(id, url); db.prepare('INSERT INTO snapshots VALUES (?, 1, 200, ?)').run(id, JSON.stringify({ title: slug, h1: [slug], word_count: 100, hreflang: twin ? [{ href: 'https://x.test/en/blog/english' }] : [], links: [], jsonld_types: [] })); };
  const metric = (slug: string, impressions: number, clicks: number, position: number, source = 'gsc_page', query = '') => db.prepare("INSERT INTO metrics VALUES (1, ?, date('now'), ?, ?, ?, ?, ?)").run(source, slug.startsWith('https:') ? slug : `https://x.test/blog/${slug}`, query, impressions, clicks, position);
  return { db, site, post, metric };
}

test('blog actions use search data, twins, precedence and canonical query coverage', () => {
  const { db, site, post, metric } = fixture();
  for (const s of ['retitle', 'improve', 'competes', 'rival', 'invisible', 'measuring', 'winner', 'leave']) post(s, s === 'winner');
  metric('retitle', 110, 0, 8); metric('improve', 30, 0, 15); metric('competes', 15, 0, 30); metric('rival', 15, 0, 30); metric('competes', 10, 0, 30, 'gsc', 'same'); metric('rival', 10, 0, 30, 'gsc', 'same');
  metric('https://x.test/en/blog/english/', 25, 3, 8); metric('https://x.test/en/blog/english/', 12, 0, 8, 'gsc', 'Covered Query'); metric('leave', 15, 0, 30);
  db.prepare("INSERT INTO approvals VALUES (1, 1, 'post', 'published', 'Improve: measuring', ?, datetime('now'), datetime('now'))").run(JSON.stringify({ slug: 'measuring' }));
  const rows = blogScores(db, site), actions = Object.fromEntries(rows.map((r) => [r.slug, r.action]));
  assert.deepEqual(actions, { retitle: 'retitle', improve: 'improve', competes: 'competes', rival: 'competes', invisible: 'invisible', measuring: 'measuring', winner: 'winner', leave: 'leave' });
  assert.deepEqual(rows.find((r) => r.slug === 'competes')!.rivals, ['rival']);
  assert.equal(rows.find((r) => r.slug === 'winner')!.clicks, 3);
  assert.equal(coveredQuery(db, site, 'covered query'), 'winner');
  db.close();
});

test('without page metrics all posts are left alone', () => {
  const { db, site, post } = fixture(); post('one');
  const [row] = blogScores(db, site); assert.equal(row.action, 'leave'); assert.deepEqual(row.reasons, ['sin datos de Search Console']); db.close();
});
