import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db.ts';
import { autoBlockers, autoTick, saveAuto } from '../src/agents/auto.ts';
import { agentsPost } from '../src/agents/page.ts';

function fixture(fn: (db: any, add: (options?: any) => any) => void | Promise<void>) {
  return async () => { const dir = mkdtempSync(join(tmpdir(), 'auto-')), db = openDb(join(dir, 'db'));
    try { db.exec("INSERT INTO sites (id,url) VALUES (1,'https://example.com'); INSERT INTO auto_settings (site_id,mode) VALUES (1,'auto')");
      const add = (o: any = {}) => { const id = Number(db.prepare("INSERT INTO approvals (site_id,agent,kind,title,payload_json,status,decided_at) VALUES (1,'writer',?,?,?,?,?)").run(o.kind ?? 'post', o.title ?? 'New post: Test', JSON.stringify(o.payload ?? { slug: Math.random().toString(), director: { verdict: 'ok', score: 9 } }), o.status ?? 'pending', o.decided_at ?? null).lastInsertRowid); return db.prepare('SELECT * FROM approvals WHERE id = ?').get(id); };
      await fn(db, add);
    } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
  };
}
const now = Date.now(), okay = { fetchUpdates: async () => [], alert: async () => true, decide: (db: any, id: number) => { db.prepare("UPDATE approvals SET status='approved' WHERE id=?").run(id); } };
for (const [name, setup, match] of [
  ['manual', (db: any) => db.exec("UPDATE auto_settings SET mode='manual'"), /mode is off/i],
  ['paused', (db: any) => db.exec("INSERT INTO agent_settings (agent,site_id,enabled) VALUES ('*',0,0)"), /paused/i],
  ['page', (_: any, a: any) => a.kind = 'page', /only posts/i],
  ['warning', (_: any, a: any) => a.payload_json = JSON.stringify({hybrid:{problems:['bad']}}), /reviewer/i],
  ['same slug', (db: any, a: any, add: any) => { add({payload: JSON.parse(a.payload_json), status:'approved'}); }, /another draft/i],
] as const) test(`blocks ${name}`, fixture((db, add) => { const a = add(); setup(db, a, add); assert.match(autoBlockers(db, a, []).join(' '), match); }));
for (const [type, field, title, payload] of [['new','new_posts','New post: A',{}],['rewrite','rewrites','Improve: A',{}],['retitle','retitles','Improve: A',{retitle:true}]] as const) test(`blocks ${type} limit`, fixture((db, add) => { db.exec(`UPDATE auto_settings SET ${field}=1`); add({title,payload,status:'published',decided_at:new Date(now).toISOString()}); const a = add({title,payload}); assert.match(autoBlockers(db,a,[],now).join(' '), /limit reached/i); }));
test('Google update checks and retitles', fixture((db, add) => { const a = add(); assert.match(autoBlockers(db,a,null).join(' '), /could not check/i); assert.match(autoBlockers(db,a,[{name:'Core update',began:'',ended:null}]).join(' '), /in progress/i); const b = add({title:'Improve',payload:{retitle:true,director:{verdict:'ok',score:9}}}); assert.deepEqual(autoBlockers(db,b,null), []); }));
test('hold once, publish after hold, preserve note', fixture(async (db, add) => { const a = add(); let alerts=0; const deps = {...okay, alert: async () => { alerts++; return true; }}; await autoTick(db,now,deps); await autoTick(db,now+1000,deps); assert.equal(alerts,1); assert.equal(db.prepare('SELECT status FROM approvals WHERE id=?').get(a.id).status,'pending'); await autoTick(db,now+3*3600000,deps); const row = db.prepare('SELECT * FROM approvals WHERE id=?').get(a.id); assert.equal(row.status,'approved'); assert.match(row.note,/published by auto mode/); }));
test('overdue hold renewed', fixture(async (db, add) => { const a = add({payload:{autoAt:new Date(now-16*60000).toISOString(),director:{verdict:'ok',score:9}}}); await autoTick(db,now,okay); const row = db.prepare('SELECT * FROM approvals WHERE id=?').get(a.id); assert.equal(row.status,'pending'); assert.equal(JSON.parse(row.payload_json).autoAt,new Date(now+3*3600000).toISOString()); }));
test('cancellation is permanent', fixture(async (db, add) => { const a = add(); await autoTick(db,now,okay); agentsPost(db,'auto-cancel',new URLSearchParams(`id=${a.id}`)); await autoTick(db,now+4*3600000,okay); const row = db.prepare('SELECT * FROM approvals WHERE id=?').get(a.id); assert.equal(JSON.parse(row.payload_json).autoCancelled,true); assert.equal(row.status,'pending'); }));
test('manual clears holds and rejects bad settings', fixture((db, add) => { const a = add({payload:{autoAt:new Date(now).toISOString()}}); const form = new URLSearchParams('mode=manual&new_posts=2&rewrites=3&retitles=5&hold_hours=3'); saveAuto(db,1,form); assert.equal(JSON.parse(db.prepare('SELECT payload_json FROM approvals WHERE id=?').get(a.id).payload_json).autoAt,undefined); for (const [key,value] of [['new_posts','21'],['rewrites','-1'],['retitles','1.5'],['hold_hours','0'],['hold_hours','49']]) { const bad = new URLSearchParams(form); bad.set(key,value); assert.throws(() => saveAuto(db,1,bad)); } }));
test('throwing dependency does not publish and other drafts continue', fixture(async (db, add) => { const a=add(), b=add({title:'Improve',payload:{retitle:true,director:{verdict:'ok',score:9}}}); await autoTick(db,now,{...okay,fetchUpdates:async()=>{throw Error('offline');}}); assert.equal(db.prepare('SELECT status FROM approvals WHERE id=?').get(a.id).status,'pending'); assert.ok(JSON.parse(db.prepare('SELECT payload_json FROM approvals WHERE id=?').get(b.id).payload_json).autoAt); }));

for (const configured of [false, true]) test(`failed alert ${configured ? 'with' : 'without'} Telegram configuration`, fixture(async (db, add) => {
  const token = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID;
  try {
    if (configured) { process.env.TELEGRAM_BOT_TOKEN = 'test'; process.env.TELEGRAM_CHAT_ID = 'test'; }
    else { delete process.env.TELEGRAM_BOT_TOKEN; delete process.env.TELEGRAM_CHAT_ID; }
    const a = add(); let alerts = 0;
    await autoTick(db, now, { ...okay, alert: async () => { alerts++; return false; } });
    const row = db.prepare('SELECT payload_json, status FROM approvals WHERE id=?').get(a.id);
    assert.equal(alerts, 1);
    assert.equal(row.status, 'pending');
    assert.equal(JSON.parse(row.payload_json).autoAt, configured ? undefined : new Date(now + 3 * 3600000).toISOString());
  } finally {
    if (token === undefined) delete process.env.TELEGRAM_BOT_TOKEN; else process.env.TELEGRAM_BOT_TOKEN = token;
    if (chat === undefined) delete process.env.TELEGRAM_CHAT_ID; else process.env.TELEGRAM_CHAT_ID = chat;
  }
}));
