import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db.ts';
import { upsertOpportunity, detect, dispatchTick, resetDispatch, measureOutcomes, oppScore, sitePriority } from '../src/agents/company.ts';

function fixture(fn: (db: any, site: any) => void | Promise<void>) {
  return async () => { const dir = mkdtempSync(join(tmpdir(), 'company-')), db = openDb(join(dir, 'db'));
    try { db.exec("INSERT INTO sites (id,url) VALUES (2,'https://studioyume.mx/')"); await fn(db, db.prepare('SELECT * FROM sites WHERE id = 2').get()); }
    finally { db.close(); rmSync(dir, { recursive: true, force: true }); resetDispatch(); }
  };
}
const opp = { site_id: 2, expert: 'contenido', kind: 'improve', subject: 'a', hypothesis: 'test', evidence: {}, kpi: 'clicks', impact: 4, confidence: 3, effort: 2, action: 'improver', action_args: { slug: 'a' } };
test('opportunity lifecycle', fixture((db) => {
  assert.equal(upsertOpportunity(db, opp), 'inserted'); assert.equal(upsertOpportunity(db, opp), 'updated');
  db.exec("UPDATE opportunities SET status='dismissed'"); assert.equal(upsertOpportunity(db, opp), 'skipped');
  db.exec("UPDATE opportunities SET status='done', updated_at=datetime('now')"); assert.equal(upsertOpportunity(db, opp), 'skipped');
  db.exec("UPDATE opportunities SET updated_at=datetime('now','-30 days')"); assert.equal(upsertOpportunity(db, opp), 'reopened');
  assert.equal(db.prepare('SELECT status FROM opportunities').get().status, 'open');
}));
test('detect deindexing and AI answer changes', fixture((db, site) => {
  db.exec(`INSERT INTO index_status (site_id,url,dropped_at) VALUES (2,'https://studioyume.mx/a',datetime('now'));
    INSERT INTO ai_answers (site_id,question,checked_at,named,cited_json,recommended_json,answer) VALUES
    (2,'q1',datetime('now','-1 day'),1,'[]','[]',''),
    (2,'q1',datetime('now'),0,'["https://foo.com/a"]','[]',''),
    (2,'q2',datetime('now'),0,'["https://www.foo.com/b","https://studioyume.mx/x"]','[]','')`);
  const found = detect(db, site, { blogScores: () => [], positions: () => null, battle: () => null });
  assert.ok(found.some(o => o.kind === 'deindexed')); assert.ok(found.some(o => o.kind === 'ai_lost' && o.subject === 'q1'));
  assert.equal(found.find(o => o.kind === 'geo_source' && o.subject === 'foo.com')?.evidence.questions, 2);
  assert.ok(!found.some(o => o.kind === 'geo_source' && o.subject === 'studioyume.mx'));
  db.prepare("INSERT INTO competitor_candidates (site_id, domain, url, status) VALUES (2, 'foo.com', 'https://foo.com', 'active')").run();
  assert.ok(!detect(db, site, { blogScores: () => [], positions: () => null, battle: () => null }).some(o => o.kind === 'geo_source' && o.subject === 'foo.com'));
}));
test('dispatch early exits', fixture(async (db) => {
  resetDispatch();
  const deps = { now: Date.parse('2026-12-11T18:00:00Z'), detect: () => [], measureOutcomes: () => 0, run: async (db: any, agent: string, site: any) => { db.prepare("INSERT INTO agent_runs (agent,site_id,status,output) VALUES (?,?,'ok','drafted')").run(agent, site.id); } };
  db.exec("INSERT INTO agent_settings (agent,site_id,enabled) VALUES ('*',0,0)"); assert.equal(await dispatchTick(db, deps), 'paused');
  db.exec("DELETE FROM agent_settings"); assert.equal(await dispatchTick(db, deps), 'nothing to do');
  assert.equal(await dispatchTick(db, { ...deps, now: deps.now + 1000 }), 'not yet');
  resetDispatch(); assert.equal(await dispatchTick(db, { ...deps, now: Date.parse('2026-12-11T09:00:00Z') }), 'daily chain window');
}));
test('measure outcomes and defer measurements', fixture((db) => {
  upsertOpportunity(db, opp); upsertOpportunity(db, { ...opp, subject: 'b', action_args: { slug: 'b' } });
  db.exec("UPDATE opportunities SET status='done', measure_at=datetime('now','-1 day')");
  const effects = () => [{ slug: 'a', verdict: 'better' }, { slug: 'b', verdict: 'measuring' }] as any;
  assert.equal(measureOutcomes(db, 2, effects), 1);
  assert.equal(db.prepare("SELECT outcome FROM opportunities WHERE subject='a'").get().outcome, 'better');
  const b = db.prepare("SELECT outcome, measure_at > datetime('now') future FROM opportunities WHERE subject='b'").get(); assert.equal(b.outcome, null); assert.equal(b.future, 1);
}));
test('score and priority', () => {
  assert.equal(oppScore({ impact: 4, confidence: 3, effort: 2 }), 6);
  assert.equal(sitePriority({ url: 'https://studioyume.mx/' }), 0);
  assert.equal(sitePriority({ url: 'https://www.dizaynseo.com/' }), 1);
  assert.equal(sitePriority({ url: 'https://example.com/' }), 6);
});

test('seedSettings enables the on-demand improver so the dispatcher can run its tasks', async () => {
  const { seedSettings, isEnabled } = await import('../src/agents/scheduler.ts');
  const dir = mkdtempSync(join(tmpdir(), 'company-seed-')), db = openDb(join(dir, 'db'));
  try {
    db.exec("INSERT INTO sites (id,url,kind) VALUES (1,'https://luvory.com.mx/','own')");
    seedSettings(db);
    assert.equal(isEnabled(db, 'improver', 1), true);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});
