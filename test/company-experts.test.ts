import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db.ts';
import { aeoRows, detect, expertWeight, upsertOpportunity } from '../src/agents/company.ts';

function fixture(fn: (db: any, site: any) => void) {
  return () => { const dir = mkdtempSync(join(tmpdir(), 'experts-')), db = openDb(join(dir, 'db'));
    try { db.exec("INSERT INTO sites (id,url) VALUES (2,'https://studioyume.mx/')"); fn(db, db.prepare('SELECT * FROM sites WHERE id = 2').get()); }
    finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
  };
}
const empty = { blogScores: () => [], positions: () => null, battle: () => null };
test('AEO selects questions with sufficient impressions', fixture(db => {
  const insert = db.prepare("INSERT INTO metrics (site_id, source, date, query, page, impressions, position) VALUES (2,'gsc',date('now'),?,?,?,?)");
  insert.run('como elegir stickers', 'https://studioyume.mx/blog/stickers', 40, 6);
  insert.run('stickers baratos', 'https://studioyume.mx/blog/cheap', 50, 6);
  insert.run('qué comprar', 'https://studioyume.mx/blog/other', 10, 6);
  assert.deepEqual(aeoRows(db, 2), [{ slug: 'stickers', query: 'como elegir stickers', i: 40, pos: 6, page: 'https://studioyume.mx/blog/stickers' }]);
}));
test('SXO reports selling pages but excludes blog pages', fixture((db, site) => {
  db.exec("INSERT INTO metrics (site_id,source,date,page,impressions,clicks,position) VALUES (2,'gsc_page',date('now'),'https://studioyume.mx/stickers',300,2,4), (2,'gsc_page',date('now'),'https://studioyume.mx/blog/x',300,2,4)");
  const found = detect(db, site, empty).filter(o => o.kind === 'selling_ctr');
  assert.equal(found.length, 1); assert.equal(found[0].subject, 'https://studioyume.mx/stickers');
}));
test('local review gap and competition actions', fixture((db, site) => {
  const battle = () => ({ reviews: { own: { rating: 4.8, reviews: 10 }, rivals: [{ domain: 'r.com', name: 'R', rating: 4.9, reviews: 40 }] }, actions: [{ text: 'Rival has FAQ', fix: 'Add FAQ' }, { text: 'R has 40 Google reviews', fix: 'ask' }] }) as any;
  const found = detect(db, site, { ...empty, battle });
  assert.equal(found.filter(o => o.kind === 'reviews_gap').length, 1);
  assert.equal(found.find(o => o.kind === 'reviews_gap')?.evidence.missing, 30);
  assert.deepEqual(found.filter(o => o.kind === 'win').map(o => o.subject), ['Rival has FAQ']);
}));
test('expert weights reflect recent outcomes and are bounded', fixture(db => {
  const add = (expert: string, subject: string, outcome: string) => { upsertOpportunity(db, { site_id: 2, expert, kind: 'test', subject, hypothesis: '', evidence: {}, kpi: '', impact: 1, confidence: 1, effort: 1, action: 'owner' }); db.prepare('UPDATE opportunities SET outcome = ? WHERE subject = ?').run(outcome, subject); };
  for (let i = 0; i < 3; i++) add('good', `g${i}`, 'better');
  add('good', 'g3', 'worse');
  for (let i = 0; i < 10; i++) add('bad', `b${i}`, 'worse');
  assert.equal(expertWeight(db, 'good'), 1.2); assert.equal(expertWeight(db, 'bad'), 0.5); assert.equal(expertWeight(db, 'none'), 1);
}));
