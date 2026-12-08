import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { panel, pairs, block } from '../scripts/clarity-parse.mjs';
import { aiAgent, aiSummary, clarityRow } from '../src/agents/ai.ts';

test('Clarity text parsing reads panels and referrer pairs', () => {
  const text = 'Sessions\n1,234\n12 bot sessions excluded\nSessions with new users\n42.5%\nPages per session\n1.8\nSmart events\nwa_click\n23 sessions\ncontact_wa\n3 sessions\nFunnels\nSort by: Most popular\n/blog/one\n1,002\n/\n42\nJavaScript errors';
  assert.deepEqual(panel(text), { sessions: 1234, botExcluded: 12, newUsersPct: 42.5, pagesPerSession: 1.8, events: { wa_click: 23, contact_wa: 3 }, topPages: { '/blog/one': 1002, '/': 42 } });
  assert.deepEqual(pairs(block('Referrer\nChannel\nCampaign\nSource\nChatGPT\n25\nGoogle\n1,200\nBrowsers', 'Referrer\nChannel\nCampaign\nSource', 'Browsers')), { ChatGPT: 25, Google: 1200 });
});
const window = { all: { sessions: 100, events: { wa_click: 4, wa_click_footer: 2, contact_wa: 3, other: 10 }, topPages: {} }, channels: { AIPlatform: 30 }, sources: { ChatGPT: 25, 'lovable.dev': 5, 'vercel.com': 7 }, chatgpt: { sessions: 25, events: { wa_click: 2, contact_wa: 1 }, topPages: { '/blog': 12 } } };
test('clarityRow excludes previews and counts WhatsApp events only for lead sites', () => {
  assert.deepEqual(clarityRow(window, true), { sessions: 88, ai_sessions: 30, leads: 9, ai_leads: 3, data_json: JSON.stringify(window) });
  assert.deepEqual(clarityRow({ ...window, channels: {} }, false), { sessions: 88, ai_sessions: 25, leads: null, ai_leads: null, data_json: JSON.stringify({ ...window, channels: {} }) });
});
test('AI agent stores both windows, alerts on login failure and on a substantial drop', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE ai_traffic (site_id INTEGER NOT NULL, date TEXT NOT NULL, days INTEGER NOT NULL, sessions INTEGER NOT NULL, ai_sessions INTEGER NOT NULL, leads INTEGER, ai_leads INTEGER, data_json TEXT NOT NULL, PRIMARY KEY (site_id, date, days))');
  const ctx = { db, site: { id: 1, url: 'https://example.com/' }, cfg: { clarity: { project: 'abc', leads: true } }, usage: [], log: () => {} } as any;
  const alerts: string[] = [], alert = async (s: string) => { alerts.push(s); };
  const runner = async () => JSON.stringify({ project: 'abc', windows: { 7: window, 30: window } });
  await aiAgent(ctx, { runner, alert, date: '2026-11-01' });
  assert.equal((db.prepare('SELECT COUNT(*) n FROM ai_traffic').get() as any).n, 2);
  const reduced = { ...window, channels: { AIPlatform: 10 } };
  await aiAgent(ctx, { runner: async () => JSON.stringify({ project: 'abc', windows: { 7: reduced, 30: window } }), alert, date: '2026-11-07' });
  assert.match(alerts[0], /30 -> 10/);
  assert.deepEqual(aiSummary(db, 1)?.topChatGptPages, { '/blog': 12 });
  assert.equal(aiSummary(db, 1)?.previous7?.ai_sessions, 30);
  await assert.rejects(aiAgent(ctx, { runner: async () => { throw new Error('Clarity login needed'); }, alert }), /Clarity login needed/);
  assert.match(alerts[1], /log in again/);
  assert.equal((db.prepare('SELECT COUNT(*) n FROM ai_traffic').get() as any).n, 4);
  db.close();
});
