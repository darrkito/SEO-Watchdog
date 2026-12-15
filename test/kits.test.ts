import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type Site } from '../src/db.ts';
import { KIT_GUIDE, kitPrompt, kitsTick, parseKit } from '../src/agents/kits.ts';
import { companyPage } from '../src/views/company.ts';

test('parseKit filters and caps output', () => {
  assert.deepEqual(parseKit('{"steps":["one",3],"texts":[{"label":"L","text":"T"}]}'), { steps: ['one'], texts: [{ label: 'L', text: 'T' }] });
  const kit = parseKit(JSON.stringify({ steps: Array(10).fill('step'), texts: Array(8).fill({ label: 'L', text: 'T' }) }))!;
  assert.equal(kit.steps.length, 8); assert.equal(kit.texts.length, 6);
  assert.equal(parseKit('nada'), null); assert.equal(parseKit('{}'), null);
});
test('kitPrompt includes the guide and missing-fact marker', () => {
  const prompt = kitPrompt({ url: 'https://example.com' } as Site, { kind: 'reviews_gap' }, 'brief');
  assert.ok(prompt.includes(KIT_GUIDE.reviews_gap)); assert.ok(prompt.includes('[COMPLETAR'));
});
test('kitsTick schedules pending kits and respects time and recent runs; company page displays them', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kits-')), db = openDb(join(dir, 'db'));
  try {
    db.exec("INSERT INTO sites (id,url) VALUES (1,'https://example.com'); INSERT INTO opportunities (site_id,expert,kind,subject,hypothesis,evidence_json,impact,confidence,effort,action) VALUES (1,'geo','reviews_gap','Reviews','Ask','{}',3,3,1,'owner')");
    db.exec("UPDATE opportunities SET triaged_at = datetime('now')");
    const site = db.prepare('SELECT * FROM sites WHERE id = 1').get() as Site;
    const calls: string[] = []; const run = async (_db: typeof db, agent: string) => { calls.push(agent); };
    assert.equal(kitsTick(db, [site], run, '10:00'), 1); assert.deepEqual(calls, ['kits']);
    assert.equal(kitsTick(db, [site], run, '23:00'), 0);
    db.exec("INSERT INTO agent_runs (agent,site_id,status) VALUES ('kits',1,'ok')");
    assert.equal(kitsTick(db, [site], run, '10:00'), 0);
    db.prepare('UPDATE opportunities SET kit = ?').run(JSON.stringify({ steps: ['A kit step'], texts: [{ label: 'A kit label', text: 'Ready text' }] }));
    const html = companyPage(db); assert.ok(html.includes('A kit step')); assert.ok(html.includes('A kit label'));
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});
