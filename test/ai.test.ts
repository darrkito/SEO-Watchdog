import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { parseGsc, parseBing, checkReport } from '../scripts/ai-report-parse.mjs';
import { sellingPages } from '../src/agents/selling.ts';
import { aiSection } from '../src/agents/page.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { panel, pairs, block } from '../scripts/clarity-parse.mjs';
import { aiAgent, aiSummary, clarityRow, formCount } from '../src/agents/ai.ts';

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
test('formCount respects the measurement date and handles missing or unreadable data', () => {
  const data = JSON.stringify({ all: { events: { form_lead: 3 } } });
  assert.equal(formCount(data, '2026-12-15'), null);
  assert.equal(formCount(data, '2026-12-14', '2026-12-15'), null);
  assert.equal(formCount(JSON.stringify({ all: { events: {} } }), '2026-12-15', '2026-12-15'), 0);
  assert.equal(formCount(data, '2026-12-15', '2026-12-15'), 3);
  assert.equal(formCount('{', '2026-12-15', '2026-12-15'), null);
});
test('aiSummary includes forms only for measured snapshots', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE ai_traffic (site_id INTEGER, date TEXT, days INTEGER, sessions INTEGER, ai_sessions INTEGER, leads INTEGER, ai_leads INTEGER, data_json TEXT); CREATE TABLE ai_reports (site_id INTEGER, source TEXT, date TEXT, clicks INTEGER, impressions INTEGER, ctr REAL, citations INTEGER, data_json TEXT)');
    const put = db.prepare('INSERT INTO ai_traffic VALUES (1, ?, ?, 100, 30, 9, 3, ?)');
    const data = JSON.stringify({ ...window, all: { ...window.all, events: { ...window.all.events, form_lead: 3 } } });
    put.run('2026-12-16', 7, data); put.run('2026-12-14', 7, data); put.run('2026-12-16', 30, data);
    const measured = aiSummary(db, 1, '2026-12-15')!;
    assert.equal(measured.latest7?.forms, 3); assert.equal(measured.latest30?.forms, 3);
    assert.equal('forms' in measured.previous7!, false);
    const unmeasured = aiSummary(db, 1)!;
    for (const row of [unmeasured.latest7, unmeasured.previous7, unmeasured.latest30]) assert.equal('forms' in row!, false);
    assert.equal(measured.latest7?.leads, 9);
  } finally { db.close(); }
});
test('AI visits table shows forms only for configured sites', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE sites (id INTEGER, url TEXT); CREATE TABLE ai_traffic (site_id INTEGER, date TEXT, days INTEGER, sessions INTEGER, ai_sessions INTEGER, leads INTEGER, ai_leads INTEGER, data_json TEXT); CREATE TABLE ai_reports (site_id INTEGER, source TEXT, date TEXT, clicks INTEGER, impressions INTEGER, ctr REAL, citations INTEGER, data_json TEXT); INSERT INTO sites VALUES (1, 'https://www.dizaynseo.com'), (2, 'https://luvory.com.mx');`);
    const put = db.prepare('INSERT INTO ai_traffic VALUES (?, ?, 7, 100, 30, 9, 3, ?)');
    const data = JSON.stringify({ ...window, all: { ...window.all, events: { form_lead: 3 } } });
    put.run(1, '2026-12-15', data); put.run(1, '2026-12-14', data); put.run(2, '2026-12-15', data);
    const html = aiSection(db, 1, true).__html;
    assert.match(html, /<th>WhatsApp clicks<\/th><th>Forms sent<\/th>/);
    assert.match(html, /<td>9<\/td><td>3<\/td>/); assert.match(html, /<td>9<\/td><td>–<\/td>/);
    assert.doesNotMatch(aiSection(db, 2, true).__html, /Forms sent/);
  } finally { db.close(); }
});
test('AI agent stores both windows, alerts on login failure and on a substantial drop', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE ai_traffic (site_id INTEGER NOT NULL, date TEXT NOT NULL, days INTEGER NOT NULL, sessions INTEGER NOT NULL, ai_sessions INTEGER NOT NULL, leads INTEGER, ai_leads INTEGER, data_json TEXT NOT NULL, PRIMARY KEY (site_id, date, days))');
  db.exec('CREATE TABLE ai_reports (site_id INTEGER, date TEXT, source TEXT, clicks INTEGER, impressions INTEGER, ctr REAL, citations INTEGER, data_json TEXT, PRIMARY KEY(site_id,date,source))');
  const ctx = { db, site: { id: 1, url: 'https://example.com/', gsc_property: 'sc-domain:example.com' }, cfg: { clarity: { project: 'abc', leads: true } }, usage: [], log: () => {} } as any;
  const alerts: string[] = [], alert = async (s: string) => { alerts.push(s); };
  const runner = async () => JSON.stringify({ project: 'abc', windows: { 7: window, 30: window } });
  const reportRunner = async (source: string) => JSON.stringify(source === 'gsc' ? { source: 'gsc_ai', clicks: 2, impressions: 20, ctr: 10, pages: [] } : { source: 'bing_ai', citations: 3, pages: [] });
  await aiAgent(ctx, { runner, reportRunner, alert, date: '2026-11-01' });
  assert.equal((db.prepare('SELECT COUNT(*) n FROM ai_reports').get() as any).n, 2);
  assert.equal((db.prepare('SELECT COUNT(*) n FROM ai_traffic').get() as any).n, 2);
  const reduced = { ...window, channels: { AIPlatform: 10 } };
  await aiAgent(ctx, { runner: async () => JSON.stringify({ project: 'abc', windows: { 7: reduced, 30: window } }), reportRunner: async (source) => { if (source === 'gsc') throw new Error('Google login needed'); return reportRunner(source); }, alert, date: '2026-11-07' });
  assert.match(alerts[0], /30 -> 10/);
  assert.deepEqual(aiSummary(db, 1)?.topChatGptPages, { '/blog': 12 });
  assert.equal(aiSummary(db, 1)?.previous7?.ai_sessions, 30);
  await assert.rejects(aiAgent(ctx, { runner: async () => { throw new Error('Clarity login needed'); }, alert }), /Clarity login needed/);
  assert.match(alerts[1], /Google login needed/);
  assert.match(alerts[2], /log in again/);
  assert.equal((db.prepare('SELECT COUNT(*) n FROM ai_reports').get() as any).n, 3);
  assert.equal((db.prepare('SELECT COUNT(*) n FROM ai_traffic').get() as any).n, 4);
  db.close();
});

test('AI report parsers validate totals and login', () => {
  const report = parseGsc(readFileSync(new URL('./fixtures/gsc-ai-report.txt', import.meta.url), 'utf8'));
  assert.deepEqual([report.clicks, report.impressions, report.ctr], [46, 2460, 1.9]);
  assert.deepEqual(report.pages.slice(0, 2), [{ page: 'https://studioyume.mx/productos/placa-resena-google-nfc', clicks: 10, impressions: 133 }, { page: 'https://studioyume.mx/blog/donde-imprimir-stickers-personalizados-mexico', clicks: 9, impressions: 373 }]);
  assert.equal(parseGsc('Clics totales\n1\nImpresiones totales\n2\nCTR medio\n50%\n1-500 de 1.234').partial, true);
  const totals = 'Clics totales\n1\nImpresiones totales\n2\nCTR medio\n50%';
  const row = '\nhttps://example.com/\t1\t2';
  assert.equal(parseGsc(`${totals}\n1-1 de 1`).partial, true);
  assert.equal(parseGsc(`${totals}${row}\n1-1 de 1`).partial, false);
  assert.equal(parseGsc(`${totals}${row}`).partial, true);
  assert.equal(parseGsc(totals).partial, false);
  assert.throws(() => parseGsc('loading'), /report did not load/);
  assert.throws(() => parseBing('loading'), /report did not load/);
  assert.equal(parseBing('No data available').citations, 0);
  assert.throws(() => checkReport('bing', 'https://www.bing.com/webmasters/about', '', 'https://x.test/'), /Bing login needed/);
  assert.throws(() => checkReport('gsc', 'https://accounts.google.com/', '', 'x'), /Google login needed/);
  assert.throws(() => checkReport('bing', 'https://www.bing.com/webmasters/aiperformance?siteUrl=https%3A%2F%2Fother.test%2F', '', 'https://x.test/'), /site mismatch/);
});
test('selling pages filter paths, inspect archives and distinguish missing HTML', () => {
  const dir = mkdtempSync(join(tmpdir(), 'selling-')), db = new DatabaseSync(':memory:');
  try {
    mkdirSync(join(dir, 'html')); writeFileSync(join(dir, 'html', 'abc.gz'), gzipSync('<p>$500. Delivery in 3 days. Reviews. Add to cart.</p>')); writeFileSync(join(dir, 'html', 'def.gz'), gzipSync('<p>Welcome</p><script>WhatsApp $50 reviews 2 days</script>'));
    db.exec(`CREATE TABLE runs(id INTEGER, site_id INTEGER, status TEXT); CREATE TABLE pages(id INTEGER, url TEXT, in_sitemap INTEGER); CREATE TABLE snapshots(page_id INTEGER, run_id INTEGER, status INTEGER, html_hash TEXT, extract_json TEXT); CREATE TABLE metrics(site_id INTEGER, source TEXT, date TEXT, page TEXT, clicks REAL); CREATE TABLE ai_reports(site_id INTEGER, source TEXT, date TEXT, data_json TEXT); CREATE TABLE ai_traffic(site_id INTEGER, days INTEGER, date TEXT, leads INTEGER, data_json TEXT); INSERT INTO runs VALUES(1, 1, 'ok');`);
    const add = (id: number, path: string, hash: string | null, ex = {}) => { db.prepare('INSERT INTO pages VALUES (?, ?, 1)').run(id, `https://x.test${path}`); db.prepare('INSERT INTO snapshots VALUES (?, 1, 200, ?, ?)').run(id, hash, JSON.stringify(ex)); };
    add(1, '/product', 'abc', { links: ['https://x.test/empty'], content_links: ['https://x.test/empty'] }); add(2, '/empty', 'def', { links: [], content_links: [] }); add(3, '/unknown', null, { links: [], content_links: [] }); add(4, '/blog/post', null, { links: [], content_links: [] }); add(5, '/privacidad', null, { links: [], content_links: [] });
    db.prepare('INSERT INTO ai_reports VALUES (?, ?, ?, ?)').run(1, 'gsc_ai', '2026-01-01', JSON.stringify({ partial: true, pages: [{ page: '/product', clicks: 3, impressions: 8 }] }));
    const { rows } = sellingPages(db, { id: 1, url: 'https://x.test/' } as any, dir);
    assert.deepEqual([rows.find((r) => r.page.endsWith('/product'))?.aiClicks, rows.find((r) => r.page.endsWith('/empty'))?.aiClicks, rows.find((r) => r.page.endsWith('/empty'))?.aiImpressions], [3, null, null]);
    assert.equal(rows.length, 3); assert.deepEqual(rows.find((r) => r.page.endsWith('/product'))?.missing, []); assert.deepEqual(rows.find((r) => r.page.endsWith('/empty'))?.missing, ['price', 'delivery time', 'reviews', 'how to order']); assert.equal(rows.find((r) => r.page.endsWith('/unknown'))?.missing, null); assert.equal(rows.find((r) => r.page.endsWith('/empty'))?.contentLinks, 1);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});
