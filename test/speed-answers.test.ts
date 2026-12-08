import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'speed-answers-'));
process.env.WATCHDOG_DATA = dir;
const { openDb } = await import('../src/db.ts');
const { checkSpeed, parseSpeed, fetchSpeed } = await import('../src/agents/speed.ts');
const { answerQuestions, answerPrompt, namedAnswer, parseAnswer, checkAnswers } = await import('../src/agents/answers.ts');
const { speedTab, answersTab } = await import('../src/check-views.ts');
const { sitePage } = await import('../src/dashboard.ts');
const { LimitError } = await import('../src/agents/agents.ts');
function setup() { const db = openDb(':memory:'); db.prepare("INSERT INTO sites (id,url) VALUES (1,'https://example.com/')").run(); return { db, site: db.prepare('SELECT * FROM sites WHERE id=1').get() as any }; }
const data = (score: number) => ({ score, lcp_ms: 2000, cls: 0.05, tbt_ms: 100, field_lcp_ms: 2000, field_inp_ms: 100, field_cls: 0.05 });
test('speed selects top pages, stops on 429 and sends one drop alert', async () => {
 const {db,site}=setup(), key=join(dir,'key'); writeFileSync(key,'secret-key'); process.env.PSI_KEY_FILE=key;
 const put=db.prepare("INSERT INTO metrics(site_id,source,date,query,page,clicks,impressions) VALUES(1,'gsc','2026-01-01','q',?,?,1)");
 for(let i=0;i<8;i++) put.run(`/p${i}`,i+1);
 db.prepare("INSERT INTO speed(site_id,url,score,field_lcp_ms) VALUES(1,'https://example.com/',90,2000)").run();
 const seen:string[]=[]; let alerts=0;
 const result=await checkSpeed(db,site,async u=>{seen.push(u); if(seen.length===4) throw Error('429 secret-key'); return data(70);},async()=>{alerts++;return true;});
 assert.deepEqual(seen,['https://example.com/','https://example.com/p7','https://example.com/p6','https://example.com/p5']); assert.equal(alerts,1); assert(!result.includes('secret-key')); assert.match(result,/429/);
 seen.length=0; await checkSpeed(db,site,async u=>{seen.push(u);return data(70);},async()=>true); assert.equal(seen.length,6); db.close();
});
test('parses lab and field metrics and hides secrets in errors', async()=>{
 const v=parseSpeed({lighthouseResult:{categories:{performance:{score:.82}},audits:{'largest-contentful-paint':{numericValue:1200},'cumulative-layout-shift':{numericValue:.12},'total-blocking-time':{numericValue:300}}},loadingExperience:{metrics:{CUMULATIVE_LAYOUT_SHIFT_SCORE:{percentile:12},INTERACTION_TO_NEXT_PAINT:{percentile:230}}}}); assert.equal(v.score,82); assert.equal(v.field_cls,.12); assert.equal(v.field_inp_ms,230); assert.equal(v.field_lcp_ms,null);
 const original=globalThis.fetch; globalThis.fetch=async()=>{throw Error('secret-key https://example.com/?key=secret-key');}; try { await assert.rejects(fetchSpeed('https://example.com','secret-key'), e=>!String(e).includes('secret-key')); } finally {globalThis.fetch=original;}
});
test('answers are neutral, limited, detected and safely rendered', async()=>{
 const {db,site}=setup(); assert.match(answersTab(db,site).__html,/No AI answer checks/); assert.match(sitePage(db,site,'ai',false),/No AI answer checks/); const profile={business_name:'Café Uno',brand_terms:['Café Uno'],city:'Puebla',country:'MX',languages:['es'],keywords:['rent tables','chairs','tents','food','flowers','six']};
 const q=answerQuestions(site,profile); assert.equal(q.length,5); assert.match(answerPrompt(site,profile,q[0]), /in Spanish/); assert(!answerPrompt(site,profile,q[0]).includes('Café Uno')); assert(!answerPrompt(site,profile,q[0]).includes('example.com')); assert(namedAnswer(site,profile,'Try CAFE UNO today',[],[])); assert(!namedAnswer(site,profile,'cafe unowned',[],[])); assert(namedAnswer(site,profile,'',[],['https://example.com/page']));
 const reply=JSON.stringify({answer:'<script>alert(1)</script>',recommended:['Other'],sources:['javascript:alert(1)','https://example.com/a']}); const parsed=parseAnswer(reply); assert.equal(parsed.sources.length,1);
 db.prepare("INSERT INTO site_profiles VALUES(1,?,'user','now')").run(JSON.stringify(profile)); const c:any={db,site}; let calls=0; await checkAnswers(c,async()=>{calls++;return reply;}); assert.equal(calls,5); const html=answersTab(db,site).__html; assert(html.includes('&lt;script&gt;')); assert(!html.includes('javascript:')); assert.match(speedTab(db,site).__html,/No speed checks/); assert.match(sitePage(db,site,'speed',false),/No speed checks/); assert.match(sitePage(db,site,'ai',false),/Do AI answers name you/);
 await assert.rejects(checkAnswers(c,async()=>{throw new LimitError('limit');}), LimitError); db.close();
});
test.after(()=>rmSync(dir,{recursive:true,force:true}));

test('speed cards use paths, plain metrics and relative dates', () => {
 const {db,site}=setup();
 db.exec("INSERT INTO speed(site_id,url,score,lcp_ms,cls,tbt_ms) VALUES(1,'https://example.com/z',70,3000,0.2,300),(1,'https://example.com/',95,2000,0.05,100)");
 const html = speedTab(db,site).__html;
 assert.match(html,/1 of 2 pages good/); assert.ok(html.indexOf('Home page') < html.indexOf('>/z<')); assert.match(html,/Main content appears: 2 s — Good/); assert.doesNotMatch(html,/No comparison/);
 db.close();
});
