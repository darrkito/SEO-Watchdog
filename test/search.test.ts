import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { openDb } from '../src/db.ts';
import { checkIndex } from '../src/agents/index.ts';
import { positions, searchTab } from '../src/search.ts';
import { sitePage } from '../src/dashboard.ts';

function setup() { const db = openDb(':memory:'); db.prepare("INSERT INTO sites (id,url,gsc_key,gsc_property) VALUES (1,'https://example.com/','key','property')").run(); return { db, site: db.prepare('SELECT * FROM sites WHERE id=1').get() as any }; }
test('index checks prioritize never checked, cap at 150, detect drops and recover', async () => {
  const {db,site}=setup(); const page=db.prepare('INSERT INTO pages (site_id,url,in_sitemap) VALUES (1,?,1)');
  for(let i=0;i<151;i++) page.run(`https://example.com/${String(i).padStart(3,'0')}`);
  db.prepare("INSERT INTO index_status VALUES (1,?,'PASS','',NULL,'2020-01-01',NULL)").run('https://example.com/000');
  const seen:string[]=[]; let alerts=0;
  await checkIndex(db,site,async (_k,_p,u)=>{seen.push(u);return {verdict:'FAIL'};},async()=>{alerts++;return true;});
  assert.equal(seen.length,150); assert(!seen.includes('https://example.com/000')); assert.equal(alerts,0);
  await checkIndex(db,site,async()=>({verdict:'FAIL'}),async()=>{alerts++;return true;});
  assert.equal(alerts,1); assert((db.prepare("SELECT dropped_at FROM index_status WHERE url='https://example.com/000'").get() as any).dropped_at);
  db.prepare("UPDATE index_status SET checked_at='2000' WHERE url='https://example.com/000'").run();
  await checkIndex(db,site,async()=>({verdict:'PASS'}),async()=>true);
  assert.equal((db.prepare("SELECT dropped_at FROM index_status WHERE url='https://example.com/000'").get() as any).dropped_at,null); db.close();
});
test('index recovery deletes only the matching open deindexed task', async()=>{
  const {db,site}=setup(); db.prepare("INSERT INTO pages(site_id,url,in_sitemap) VALUES(1,'https://example.com/a',1)").run();
  const put=db.prepare("INSERT INTO opportunities(site_id,expert,kind,subject,hypothesis,impact,confidence,effort,action,status) VALUES(1,'seo',?,?,'test',1,1,1,'test',?)");
  put.run('deindexed','https://example.com/a','open'); put.run('improve','https://example.com/a','open'); put.run('deindexed','https://example.com/other','open'); put.run('deindexed','https://example.com/','dismissed');
  const rows=()=>db.prepare('SELECT kind,subject,status FROM opportunities ORDER BY id').all();
  const expected=rows();
  await checkIndex(db,site,async()=>({verdict:'FAIL'}),async()=>true); assert.deepEqual(rows(),expected);
  await checkIndex(db,site,async()=>({verdict:'PASS'}),async()=>true); assert.deepEqual(rows(),expected.slice(1)); db.close();
});
test('quota stops after saving earlier results', async()=>{ const {db,site}=setup(); db.prepare("INSERT INTO pages(site_id,url,in_sitemap) VALUES(1,'https://example.com/a',1)").run(); let n=0; await checkIndex(db,site,async()=>{if(++n===2) throw Error('429 quota');return {verdict:'PASS'};},async()=>true); assert.equal((db.prepare('SELECT count(*) n FROM index_status').get() as any).n,1); db.close(); });
test('positions use weighted averages, compare periods, match accents and escape queries',()=>{const {db,site}=setup(); assert.equal(positions(db,1),null); assert.match(searchTab(db,site).__html,/No Search Console data yet/); const put=db.prepare("INSERT INTO metrics VALUES(1,'gsc',?,?,?,?,?,?)"); put.run('2026-10-01','café','/a',1,20,10); put.run('2026-11-01','cafe','/a',2,10,2); put.run('2026-11-01','cafe','/b',3,30,6); put.run('2026-10-01','<script>alert(1)</script>','/a',1,20,8); put.run('2026-11-01','<script>alert(1)</script>','/a',1,20,3); db.prepare("INSERT INTO site_profiles VALUES(1,?,'user','2026-01-01')").run(JSON.stringify({keywords:[{query:'CAFÉ'},{query:'unseen'}]})); const p=positions(db,1)!; assert.equal(p.yours[0].now.position,5); assert.equal(p.yours[0].before.position,10); assert.equal(p.yours[0].now.clicks,5); const html=sitePage(db,site,'search',false); assert.match(html, /In Google/); assert.match(html, /Positions/); assert.match(html, /Not seen in Google yet: unseen/); assert(html.includes('&lt;script&gt;')); assert(!html.includes('<script>alert(1)</script>')); db.close();});
