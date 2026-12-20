import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db.ts';
import { parseDecision, applyDecision, triageTick, validQuestionQuote, triagePrompt, runningUpdates } from '../src/agents/triage.ts';
import { upsertOpportunity } from '../src/agents/company.ts';
import { kitsTick } from '../src/agents/kits.ts';
import { companyPage, companyPost } from '../src/views/company.ts';

const reason = 'Comprobé los datos de esta tarea y encontré una causa concreta.';
const ctx = { today: '2026-01-01', slugs: ['post'], canImprove: true, canFix: true };
const parse = (j: any, c = ctx) => parseDecision(JSON.stringify({ reason, ...j }), { subject: 'https://example.com/' }, c);
test('only running ranking updates reach triage', () => {
  const running = { name: 'Running', began: '2026-12-01', ended: null };
  const announced = { name: 'Announced', began: '2026-12-01', ended: null, announced: true as const };
  assert.deepEqual(runningUpdates([announced, running]), [running]);
  assert.equal(runningUpdates(null), null);
});
test('decision validation', () => {
  assert.ok(triagePrompt({ url: 'https://example.com' } as any, {}, {}, '', '', '2026-12-15').includes('HOY: 2026-12-15'));
  for (const j of [{decision:'close'}, {decision:'wait',until:'2026-02-01'}, {decision:'fix',instructions:['change it']}, {decision:'improve',slug:'post',instructions:['change it']}, {decision:'owner',needs:'dato',ask:'Necesitamos conocer este dato concreto.'}]) assert.ok(parse(j));
  for (const j of [{decision:'close',reason:'short'}, {decision:'wait',until:'2026-04-01'}, {decision:'improve',slug:'no',instructions:['x']}, {decision:'owner',ask:'Necesitamos conocer este dato concreto.'}]) assert.equal(parse(j), null);
  assert.equal(parse({decision:'improve',slug:'post',instructions:['x']}, {...ctx,canImprove:false}), null);
});
test('decisions, scheduling, page and persistence', () => {
  const dir = mkdtempSync(join(tmpdir(),'triage-')), db = openDb(join(dir,'db'));
  try {
    db.exec("INSERT INTO sites (id,url) VALUES (1,'https://example.com'); INSERT INTO opportunities (site_id,expert,kind,subject,hypothesis,evidence_json,impact,confidence,effort,action) VALUES (1,'geo','win','unique subject xyz','Hypothesis long enough for an owner question','{}',3,3,1,'owner')");
    const site: any = db.prepare('SELECT * FROM sites WHERE id=1').get(), row = () => db.prepare('SELECT * FROM opportunities WHERE id=1').get() as any;
    const run = async () => {};
    assert.equal(kitsTick(db,[site],run,'10:00'),0); assert.equal(triageTick(db,[site],run,'05:59'),0); assert.equal(triageTick(db,[site],run,'06:00'),1);
    const html = companyPage(db); assert.ok(html.includes('The team is on it')); assert.ok(html.includes('Being checked')); assert.ok(!html.split('<h2>100% needs you</h2>')[1].split('<div class="card"><p>Tokens today:')[0].includes('unique subject xyz'));
    applyDecision(db,row(),{decision:'wait',reason,until:'2099-01-01'}); assert.equal(row().triaged_at,null);
    applyDecision(db,row(),{decision:'improve',reason,slug:'post',instructions:['edit']}); assert.equal(row().action,'improver');
    upsertOpportunity(db,{site_id:1,expert:'geo',kind:'win',subject:'unique subject xyz',hypothesis:'new',evidence:{},kpi:'',impact:1,confidence:1,effort:1,action:'owner'}); assert.equal(row().action,'improver');
    applyDecision(db,row(),{decision:'fix',reason,url:site.url,instructions:['edit']}); const id = JSON.parse(row().action_args).ids[0];
    applyDecision(db,row(),{decision:'fix',reason,url:site.url,instructions:['edit again']}); assert.equal(JSON.parse(row().action_args).ids[0],id);
    applyDecision(db,row(),{decision:'owner',reason,needs:'dato',ask:'Necesitamos este dato del negocio.'}); assert.equal(row().owner_needs,'dato');
    applyDecision(db,row(),{decision:'close',reason}); assert.equal(row().status,'dismissed');
    assert.equal(companyPost(db,new URLSearchParams({id:'1',do:'reopen'})),'Reopened. It is in your list again.'); assert.equal(row().status,'open');
    db.exec("UPDATE opportunities SET triaged_at=NULL, snooze_until=NULL; INSERT INTO agent_runs (agent,site_id,status) VALUES ('triage',1,'ok')"); assert.equal(triageTick(db,[site],run,'10:00'),0);
  } finally { db.close(); rmSync(dir,{recursive:true,force:true}); }
});
test('question evidence stays inside worktree and must contain quote', () => {
  const dir = mkdtempSync(join(tmpdir(),'quote-')); try { writeFileSync(join(dir,'page.txt'),'This is a published business fact with enough characters.'); assert.equal(validQuestionQuote(dir,'page.txt','This is a published business fact'),true); for (const file of ['../x','/etc/passwd']) assert.equal(validQuestionQuote(dir,file,'This is a published business fact'),false); assert.equal(validQuestionQuote(dir,'page.txt','This quotation is not present in the file'),false); } finally { rmSync(dir,{recursive:true,force:true}); }
});
test('crawl excludes task findings from stale resolution', () => assert.match(readFileSync(new URL('../src/crawl.ts',import.meta.url),'utf8'), /AND rule_id NOT LIKE 'task\.%'/));

test('scheduled writer moves past measured topics', async () => {
  const { firstUnmeasured } = await import('../src/agents/agents.ts'); const seen: number[] = [];
  assert.equal(await firstUnmeasured([1,2,3], async n => { seen.push(n); return n === 1 ? 'skipped: post measuring until 2027-01-01' : 'draft ready'; }), 'draft ready'); assert.deepEqual(seen,[1,2]);
  assert.equal(await firstUnmeasured([1,2], async n => `skipped: ${n} measuring until 2027-01-01`), 'skipped: 2 measuring until 2027-01-01');
});
test('director retries a linked fix only once', async () => {
  const { applyVerdict } = await import('../src/agents/director.ts'); const dir = mkdtempSync(join(tmpdir(),'triage-director-')), db = openDb(join(dir,'db'));
  try { db.exec("INSERT INTO sites (id,url) VALUES (1,'https://example.com'); INSERT INTO approvals (id,site_id,agent,kind,title,payload_json) VALUES (1,1,'fixer','fix','fix','{}'),(2,1,'fixer','fix','fix','{}'); INSERT INTO opportunities (site_id,expert,kind,subject,hypothesis,evidence_json,impact,confidence,effort,action,status,result) VALUES (1,'tecnico','win','x','x','{}',1,1,1,'fixer','done','fix batch approval #1: ready')");
    const verdict: any = { verdict:'reject',score:3,issues:['Needs correction'],strengths:[],top3:[],at:new Date().toISOString() };
    assert.equal(applyVerdict(db,1,verdict),'retry'); db.exec("UPDATE opportunities SET result='fix batch approval #2: ready'"); assert.equal(applyVerdict(db,2,verdict),'rejected');
  } finally { db.close(); rmSync(dir,{recursive:true,force:true}); }
});
test('snoozed new posts do not consume detection slots and skipped dispatch releases throttle', async () => {
  const { detect, dispatchTick, resetDispatch } = await import('../src/agents/company.ts'); const dir = mkdtempSync(join(tmpdir(),'triage-dispatch-')), db = openDb(join(dir,'db'));
  try { db.exec("INSERT INTO sites (id,url) VALUES (1,'https://studioyume.mx/'); INSERT INTO topics (site_id,title,slug,score) VALUES (1,'A','a',100),(1,'B','b',99),(1,'C','c',98),(1,'D','d',97); INSERT INTO opportunities (site_id,expert,kind,subject,hypothesis,evidence_json,impact,confidence,effort,action,snooze_until) VALUES (1,'contenido','new_post','a','h','{}',3,3,1,'writer',datetime('now','+7 days'))");
    const site: any = db.prepare('SELECT * FROM sites').get(); const found = detect(db,site,{blogScores:()=>[],positions:()=>null,battle:()=>null} as any).filter(o => o.kind === 'new_post'); assert.deepEqual(found.map(o=>o.subject),['b','c','d']);
    db.exec("DELETE FROM opportunities; INSERT INTO opportunities (site_id,expert,kind,subject,hypothesis,evidence_json,impact,confidence,effort,action) VALUES (1,'contenido','new_post','b','h','{}',3,3,1,'writer'),(1,'contenido','new_post','c','h','{}',2,2,1,'writer')");
    db.exec("INSERT INTO agent_settings (agent,site_id,enabled) VALUES ('writer',1,1)");
    const deps: any = { now: Date.parse('2026-12-11T18:00:00Z'), detect:()=>[], measureOutcomes:()=>0, run:async (db: any, agent: string, s: any) => { db.prepare("INSERT INTO agent_runs (agent,site_id,status,output) VALUES (?,?,'ok','skipped: measuring until 2099-01-01')").run(agent,s.id); } };
    resetDispatch(); assert.match(await dispatchTick(db,deps),/dispatched/); assert.match(await dispatchTick(db,{...deps,now:deps.now+1000}),/dispatched/);
  } finally { resetDispatch(); db.close(); rmSync(dir,{recursive:true,force:true}); }
});
