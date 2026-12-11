import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db.ts';
import { parseVerdict, applyVerdict, standupTick, directorTick, scorecard } from '../src/agents/director.ts';
import { draftWarnings } from '../src/agents/warnings.ts';

function fixture(fn: (db: any, site: any) => void | Promise<void>) {
  return async () => { const dir = mkdtempSync(join(tmpdir(), 'director-')), db = openDb(join(dir, 'db'));
    try { db.exec("INSERT INTO sites (id,url) VALUES (1,'https://example.com'),(2,'https://other.com')"); await fn(db, db.prepare('SELECT * FROM sites WHERE id=1').get()); }
    finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
  };
}
const verdict = (score: number, v: 'ok' | 'reject' = 'reject') => ({ verdict: v, score, strengths: [], issues: ['bad'], top3: [], at: new Date().toISOString() });
test('parse verdict and enforce threshold', () => {
  assert.equal(parseVerdict('{"verdict":"ok","score":9,"issues":[]}').verdict, 'ok');
  assert.equal(parseVerdict('{"verdict":"ok","score":9,"issues":[]}').score, 9);
  assert.equal(parseVerdict('{"verdict":"ok","score":7}').verdict, 'reject');
  const v = parseVerdict('x {"verdict":"ok","score":"12","issues":["a",3]} y');
  assert.equal(v.score, 10); assert.deepEqual(v.issues, ['a']); assert.throws(() => parseVerdict('no json'));
});
test('apply verdict rejects topic or retains pending approval', fixture((db) => {
  db.exec("INSERT INTO topics (id,site_id,title,slug) VALUES (1,1,'Topic','s'); INSERT INTO approvals (id,site_id,agent,kind,title,payload_json) VALUES (1,1,'writer','post','Post','{\"slug\":\"s\",\"topicId\":1}'),(2,1,'writer','post','Post','{}')");
  applyVerdict(db, 1, verdict(4)); const a = db.prepare('SELECT * FROM approvals WHERE id=1').get();
  assert.equal(a.status, 'rejected'); assert.match(a.note, /^Director 4\/10/); assert.equal(db.prepare('SELECT status FROM topics WHERE id=1').get().status, 'rejected'); assert.equal(JSON.parse(a.payload_json).director.score, 4);
  applyVerdict(db, 2, verdict(9, 'ok')); const b = db.prepare('SELECT * FROM approvals WHERE id=2').get(); assert.equal(b.status, 'pending'); assert.equal(JSON.parse(b.payload_json).director.score, 9);
}));
test('draft warnings require a passing Director', fixture((db) => {
  const a = { site_id: 1, kind: 'post', title: 'New post: Test', payload_json: '{}' };
  assert.match(draftWarnings(db, a).join(' '), /Waiting for the Director/);
  assert.doesNotMatch(draftWarnings(db, { ...a, payload_json: JSON.stringify({ director: verdict(9, 'ok') }) }).join(' '), /Director/);
  assert.match(draftWarnings(db, { ...a, payload_json: JSON.stringify({ director: verdict(4) }) }).join(' '), /scored this/);
}));
test('standup sends once after eight Mexico City time', fixture(async (db, site) => {
  let alerts = 0; const alert = async (_text: string) => { alerts++; return true; };
  assert.equal(await standupTick(db, [site], new Date('2026-12-11T13:00:00Z'), alert), false);
  assert.equal(await standupTick(db, [site], new Date('2026-12-11T15:00:00Z'), alert), true);
  assert.equal(await standupTick(db, [site], new Date('2026-12-11T15:00:00Z'), alert), false); assert.equal(alerts, 1);
}));
test('director tick dispatches only sites with unreviewed drafts', fixture((db, site) => {
  db.exec("INSERT INTO approvals (site_id,agent,kind,title,payload_json) VALUES (1,'writer','post','Post','{}')");
  const calls: string[] = []; const run = async (_db: any, agent: string) => { calls.push(agent); };
  assert.equal(directorTick(db, [site, db.prepare('SELECT * FROM sites WHERE id=2').get()], run), 1); assert.deepEqual(calls, ['director']);
}));
test('empty scorecard', fixture((db, site) => { const data = scorecard(db, site.id); assert.deepEqual(data.experts, {}); assert.equal((data.gate as any).reviewed, 0); }));
