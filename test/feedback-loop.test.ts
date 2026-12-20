import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db.ts';
import { rankingUpdates } from '../src/agents/googleupdates.ts';
import { autoBlockers } from '../src/agents/auto.ts';
import { changedRecently } from '../src/agents/measuring.ts';
import { directorPrompt, applyVerdict } from '../src/agents/director.ts';
import { directorFeedback, fixFeedback } from '../src/agents/agents.ts';
import { upsertOpportunity, detect, dispatchTick, resetDispatch, VANITY_GAP } from '../src/agents/company.ts';

function fixture(fn: (db: any, site: any) => void | Promise<void>) {
  return async () => { const dir = mkdtempSync(join(tmpdir(), 'feedback-')), db = openDb(join(dir, 'db'));
    try { db.exec("INSERT INTO sites (id,url) VALUES (2,'https://studioyume.mx/')"); await fn(db, db.prepare('SELECT * FROM sites WHERE id=2').get()); }
    finally { db.close(); rmSync(dir, { recursive: true, force: true }); resetDispatch(); }
  };
}
const opp = { site_id: 2, expert: 'contenido', kind: 'new_post', subject: 's', hypothesis: 'test', evidence: {}, kpi: 'clicks', impact: 4, confidence: 3, effort: 2, action: 'writer', action_args: { topicId: 1 } };
const verdict = (issue: string) => ({ verdict: 'reject' as const, score: 4, strengths: [], issues: [issue], top3: [], at: new Date().toISOString() });

test('a rejected scheduled fix batch is retried up to twice', fixture((db) => {
  const add = (id: number) => db.exec(`INSERT INTO approvals (id,site_id,agent,kind,title,payload_json) VALUES (${id},2,'fixer','fix','Fix','{"fixed":[7]}')`);
  add(10); assert.equal(applyVerdict(db, 10, verdict('Quita src/data/trailers.ts')), 'retry');
  add(11); assert.equal(applyVerdict(db, 11, verdict('Sigue mal')), 'retry');
  add(12); assert.equal(applyVerdict(db, 12, verdict('Sigue mal')), 'rejected');
}));

test('fixFeedback hands the Director issues to the next fixer run only', fixture((db) => {
  db.exec(`INSERT INTO approvals (id,site_id,agent,kind,title,payload_json) VALUES (20,2,'fixer','fix','Fix','{}')`);
  applyVerdict(db, 20, verdict('Quita src/data/trailers.ts'));
  const fb = fixFeedback(db, 2); assert.ok(fb?.includes('Quita src/data/trailers.ts')); assert.ok(fb?.includes('#20'));
  db.exec(`INSERT INTO approvals (id,site_id,agent,kind,title,payload_json) VALUES (21,2,'fixer','fix','Fix','{}')`);
  assert.equal(fixFeedback(db, 2), undefined);
}));

test('announced updates do not block automatic publishing', fixture((db) => {
  const incident = { service_name: 'Ranking', external_desc: 'Core update', begin: '2026-12-01', updates: [{ text: 'Pre-announced the update' }] };
  const announced = rankingUpdates([incident], new Date('2026-12-10'));
  assert.equal(announced[0].announced, true);
  assert.equal('announced' in rankingUpdates([{ ...incident, updates: [...incident.updates, { text: 'Released the update' }] }], new Date('2026-12-10'))[0], false);
  const a = { id: 1, site_id: 2, kind: 'post', title: 'New post: A', payload_json: '{}' };
  assert.ok(!autoBlockers(db, a, announced).includes('Google core update in progress.'));
}));
test('changedRecently finds the latest past date', () => {
  assert.equal(changedRecently('date: 2026-11-01\nmodifiedAt: 2026-12-01\nupdated: 2027-01-01', '2026-12-15'), '2027-01-12');
  assert.equal(changedRecently('date: 2026-01-01', '2026-12-15'), null);
  assert.equal(changedRecently('date: 2027-01-01', '2026-12-15'), null);
  assert.equal(changedRecently('other: 2026-12-14', '2026-12-15'), null);
});
test('director prompt filters and orders diff', fixture((_db, site) => {
  const diff = 'diff --git a/gen.txt b/gen.txt\n+generated\ndiff --git a/sitemap.xml b/sitemap.xml\n+sitemap\ndiff --git a/post.md b/post.md\n+2027-01-01\n';
  const prompt = directorPrompt(site, { kind: 'post', title: 'New post: Title', payload_json: JSON.stringify({ publishAt: '2027-01-01' }), diff }, 'brief', ['gen.txt'], '2026-12-15');
  assert.doesNotMatch(prompt, /\+generated|TÍTULO: New post/); assert.match(prompt, /TÍTULO: Title/); assert.match(prompt, /\+2026-12-15/); assert.ok(prompt.indexOf('+sitemap') > prompt.indexOf('+2026-12-15'));
}));
test('rejections retry once, carry feedback, and dismiss duplicates', fixture((db) => {
  db.exec("INSERT INTO topics (id,site_id,title,slug) VALUES (1,2,'Topic','s'); INSERT INTO approvals (id,site_id,agent,kind,title,payload_json) VALUES (1,2,'writer','post','Post','{\"slug\":\"different\",\"topicId\":1}')");
  upsertOpportunity(db, opp); db.exec("UPDATE opportunities SET status='done', result='draft #1 ready'");
  assert.equal(applyVerdict(db, 1, verdict('Fix the facts')), 'retry');
  let o = db.prepare('SELECT * FROM opportunities').get(); assert.equal(o.status, 'open'); assert.equal(o.attempts, 1); assert.match(o.result, /Fix the facts/);
  assert.equal(db.prepare('SELECT status FROM topics').get().status, 'new'); assert.match(directorFeedback(db, 2, 's', 1)!, /Fix the facts/);
  db.exec("INSERT INTO approvals (id,site_id,agent,kind,title,payload_json) VALUES (2,2,'writer','post','Post','{\"slug\":\"different\",\"topicId\":1}'); UPDATE opportunities SET result='draft #2 ready'");
  assert.equal(applyVerdict(db, 2, verdict('Still wrong')), 'rejected'); assert.equal(db.prepare('SELECT status FROM topics').get().status, 'rejected'); assert.equal(db.prepare('SELECT status FROM opportunities').get().status, 'failed');
  db.exec("INSERT INTO approvals (id,site_id,agent,kind,title,payload_json) VALUES (3,2,'fixer','fix','Fix','{\"slug\":\"other\"}'); UPDATE opportunities SET result='fix batch approval #3: ready'");
  assert.equal(applyVerdict(db, 3, verdict('Canibalización')), 'rejected'); assert.equal(db.prepare('SELECT status FROM opportunities').get().status, 'dismissed');
}));
test('dispatch snoozes skipped runs and retries a failure once', fixture(async (db) => {
  upsertOpportunity(db, opp); db.exec("INSERT INTO agent_settings (agent,site_id,enabled) VALUES ('writer',2,1)");
  let outcome = 'skipped: s: measuring until 2999-01-01', failed = false, calls = 0;
  const deps = { now: Date.parse('2026-12-11T18:00:00Z'), detect: () => [], measureOutcomes: () => 0, run: async (db: any, agent: string, site: any) => { calls++; db.prepare('INSERT INTO agent_runs (agent,site_id,status,output,error) VALUES (?,?,?,?,?)').run(agent, site.id, failed ? 'failed' : 'ok', outcome, failed ? 'error' : null); } };
  assert.match(await dispatchTick(db, deps), /: open$/); assert.equal(db.prepare('SELECT snooze_until FROM opportunities').get().snooze_until, '2999-01-01');
  resetDispatch(); assert.equal(await dispatchTick(db, deps), 'nothing to do'); assert.equal(calls, 1);
  db.exec('UPDATE opportunities SET snooze_until=NULL'); failed = true; resetDispatch(); assert.match(await dispatchTick(db, deps), /: open$/); assert.equal(db.prepare('SELECT attempts FROM opportunities').get().attempts, 1);
  db.exec('UPDATE opportunities SET snooze_until=NULL'); resetDispatch(); assert.match(await dispatchTick(db, deps), /: failed$/);
}));
test('detect filters vanity gaps and invisible rank drops', fixture((db, site) => {
  assert.ok(VANITY_GAP.test('Rival has 12 pages on this topic')); assert.ok(VANITY_GAP.test("Rival's page has 1000 words"));
  const before = { clicks: 0, impressions: 100, position: 60 }, now = { clicks: 0, impressions: 100, position: 65 };
  const found = detect(db, site, { blogScores: () => [], positions: () => ({ down: [{ key: 'noise', before, now }, { key: 'visible', before: { ...before, position: 20 }, now }] }) as any, battle: () => ({ actions: [{ text: 'Rival has 12 pages on this topic', fix: 'x' }, { text: 'Useful gap', fix: 'y' }] }) as any });
  assert.ok(!found.some(o => o.subject === 'noise')); assert.ok(found.some(o => o.subject === 'visible')); assert.ok(!found.some(o => o.subject.includes('12 pages'))); assert.ok(found.some(o => o.subject === 'Useful gap'));
}));
