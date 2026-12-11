import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type Site } from '../src/db.ts';
import { sitePage } from '../src/dashboard.ts';
import { fleetPage, killCard } from '../src/agents/page.ts';
import { approvePage } from '../src/views/approve.ts';

 test('site tabs retain available forms and all questions', () => {
  const dir = mkdtempSync(join(tmpdir(), 'site-page-')), db = openDb(join(dir, 'db'));
  const oldKey = process.env.ANTHROPIC_API_KEY, oldSerper = process.env.SERPER_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'test'; process.env.SERPER_API_KEY = 'test';
  try {
    db.exec(`INSERT INTO sites(id,url) VALUES (1,'https://luvory.com.mx'),(2,'https://example.com');
      INSERT INTO questions(site_id,slug,topic_title,question) VALUES (1,'a','A','One'),(1,'b','B','Two'),(1,'c','C','Three'),(1,'d','D','Four');
      INSERT INTO topics(site_id,title,slug) VALUES (1,'Topic','topic');
      INSERT INTO approvals(site_id,agent,kind,title,payload_json,status) VALUES (1,'writer','post','Draft','{"director":{"verdict":"ok","score":9}}','pending'),(1,'writer','post','Second draft','{"director":{"verdict":"ok","score":9}}','pending');
      INSERT INTO findings(site_id,rule_id,subject,severity,message) VALUES (1,'missing_title','https://luvory.com.mx/','warn','Missing');
      INSERT INTO findings(site_id,rule_id,subject,severity,message,status) VALUES (1,'missing_description','https://luvory.com.mx/','warn','Missing','muted');
      INSERT INTO runs(id,site_id,status,finished_at,stats_json) VALUES (1,1,'ok',datetime('now'),'{}');
      INSERT INTO pages(id,site_id,url) VALUES (1,1,'https://luvory.com.mx/blog/example');
      INSERT INTO snapshots(page_id,run_id,status,extract_json) VALUES (1,1,200,'{"h1":["Example"],"title":"Example"}');
      INSERT INTO metrics(site_id,source,date,page,impressions,clicks,position) VALUES (1,'gsc_page',date('now'),'https://luvory.com.mx/blog/example',100,0,6);
      INSERT INTO competitor_candidates(site_id,domain,url,status) VALUES (1,'rival.com','https://rival.com','active');
      INSERT INTO agent_queue(agent,site_id,state) VALUES ('writer',1,'failed');`);
    const site = (id: number) => db.prepare('SELECT * FROM sites WHERE id = ?').get(id) as Site;
    const tabs = ['overview','content','issues','competitors','settings','changes','checks','pages','win'];
    const pages = tabs.map(tab => sitePage(db, site(1), tab, false));
    assert.ok(pages[0].indexOf('class="site-actions"') < pages[0].indexOf('<nav class="tabs"'));
    assert.ok(pages[0].indexOf('<nav class="tabs"') < pages[0].indexOf('class="stats site-stats"'));
    assert.ok(pages[0].indexOf('Four') < pages[0].indexOf('class="stats site-stats"'));
    for (const page of pages.slice(1)) assert.doesNotMatch(page, /class="stats site-stats"/);
    for (const tab of tabs) for (const id of [1,2]) assert.match(sitePage(db, site(id), tab, false), /<!doctype html>/i, `${id} ${tab}`);
    assert.match(pages[0], /Four/);
    const html = pages.join('') + fleetPage(db) + killCard(db).__html + approvePage(db);
    for (const action of ['/agents/question','/agents/decide','/agents/approve-safe','/agents/fix-all','/agents/write-topic','/agents/improve-low','/agents/improve','/agents/toggle','/agents/autonomy','/agents/run','/agents/kill','/agents/retry','/site/1/run','/site/1/resubmit','/site/1/fix','/site/1/mute','/site/1/unmute','/site/1/discover','/site/1/competitor-add','/site/1/competitor','/site/1/profile','/site/1/gsc']) assert.ok(html.includes(`action="${action}"`), action);
    assert.doesNotMatch(html, /href="\/agents\/[a-z]+/);
    assert.match(sitePage(db, site(2), 'overview', false), /Check now/);
    assert.doesNotMatch(sitePage(db, site(2), 'overview', false), /Fix all issues/);
  } finally { if (oldKey === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = oldKey; if (oldSerper === undefined) delete process.env.SERPER_API_KEY; else process.env.SERPER_API_KEY = oldSerper; db.close(); rmSync(dir, { recursive: true, force: true }); }
});
