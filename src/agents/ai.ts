import { execFile } from 'node:child_process';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { sendAlert } from '../alert.ts';
import type { Ctx } from './agents.ts';

type Panel = { sessions: number; events: Record<string, number>; topPages: Record<string, number> };
export type ClarityWindow = { all: Panel; channels: Record<string, number>; sources: Record<string, number>; chatgpt: Panel };
type Snapshot = { project: string; windows: Record<string, ClarityWindow> };
export function clarityRow(window: ClarityWindow, leads: boolean) {
  const count = (events: Record<string, number>) => Object.entries(events).filter(([name]) => name.startsWith('wa_click') || name.endsWith('_wa')).reduce((n, [, value]) => n + value, 0);
  return { sessions: window.all.sessions - (window.sources['lovable.dev'] ?? 0) - (window.sources['vercel.com'] ?? 0), ai_sessions: window.channels.AIPlatform ?? window.sources.ChatGPT ?? 0,
    leads: leads ? count(window.all.events) : null, ai_leads: leads ? count(window.chatgpt.events) : null, data_json: JSON.stringify(window) };
}
const runSnapshot = (project: string): Promise<string> => new Promise((resolve, reject) => {
  execFile(process.execPath, [join(import.meta.dirname, '../../scripts/clarity-snapshot.mjs'), project], { timeout: 300_000, maxBuffer: 4 << 20 }, (err, stdout, stderr) => err ? reject(new Error(stderr.trim() || err.message)) : resolve(stdout));
});
const runReport = (source: string, resource: string): Promise<string> => new Promise((resolve, reject) => {
  execFile(process.execPath, [join(import.meta.dirname, '../../scripts/ai-report.mjs'), source, resource], { timeout: 300_000, maxBuffer: 4 << 20 }, (err, stdout, stderr) => err ? reject(new Error(stderr.trim() || err.message)) : resolve(stdout));
});
export async function aiAgent(c: Ctx, deps: { runner?: (project: string) => Promise<string>; reportRunner?: (source: string, resource: string) => Promise<string>; alert?: (text: string) => Promise<unknown>; date?: string } = {}): Promise<string> {
  if (!c.cfg?.clarity) throw new Error('no Clarity project for this site');
  const alert = deps.alert ?? sendAlert, date = deps.date ?? new Date().toISOString().slice(0, 10), project = c.cfg.clarity.project;
  let snapshot: Snapshot;
  try { snapshot = JSON.parse(await (deps.runner ?? runSnapshot)(project)); }
  catch (e) { if (String(e).includes('Clarity login needed')) await alert(`${c.site.url}: Clarity login needed. Please log in again to the Clarity browser profile.`); throw e; }
  if (snapshot.project !== project || !snapshot.windows?.['7'] || !snapshot.windows?.['30']) throw new Error('Invalid Clarity snapshot');
  const rows = [7, 30].map((days) => ({ days, ...clarityRow(snapshot.windows[String(days)], !!c.cfg!.clarity!.leads) }));
  const prior = c.db.prepare("SELECT ai_sessions FROM ai_traffic WHERE site_id = ? AND days = 7 AND date <= date(?, '-6 days') ORDER BY date DESC LIMIT 1").get(c.site.id, date) as { ai_sessions: number } | undefined;
  c.db.exec('BEGIN');
  try { const put = c.db.prepare('INSERT OR REPLACE INTO ai_traffic (site_id, date, days, sessions, ai_sessions, leads, ai_leads, data_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    for (const r of rows) put.run(c.site.id, date, r.days, r.sessions, r.ai_sessions, r.leads, r.ai_leads, r.data_json);
    c.db.exec('COMMIT');
  } catch (e) { c.db.exec('ROLLBACK'); throw e; }
  if (prior && prior.ai_sessions >= 20 && rows[0].ai_sessions < prior.ai_sessions * 0.6) await alert(`📉 ${c.site.url}: AI visits (7 days) ${prior.ai_sessions} -> ${rows[0].ai_sessions}`);
  const reports: string[] = [];
  for (const [source, resource] of [['gsc', c.site.gsc_property], ['bing', c.site.url]] as const) {
    try {
      if (!resource) throw new Error('no Search Console property');
      const report = JSON.parse(await (deps.reportRunner ?? runReport)(source, resource));
      if (report.source !== `${source}_ai` || !Array.isArray(report.pages) || (source === 'gsc' ? ![report.clicks, report.impressions, report.ctr].every(Number.isFinite) : !Number.isFinite(report.citations))) throw new Error('invalid report');
      c.db.prepare('INSERT OR REPLACE INTO ai_reports (site_id, date, source, clicks, impressions, ctr, citations, data_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(c.site.id, date, report.source, report.clicks ?? null, report.impressions ?? null, report.ctr ?? null, report.citations ?? null, JSON.stringify(report));
      reports.push(`${source} AI: saved`);
    } catch (e) { const msg = e instanceof Error ? e.message : String(e); reports.push(`${source} AI: failed (${msg})`); if (/login needed/i.test(msg)) { try { await alert(`${c.site.url}: ${msg}`); } catch { /* reporting must not fail the agent */ } } }
  }
  return `Clarity: 7d ${rows[0].sessions} visits, ${rows[0].ai_sessions} from AI; 30d ${rows[1].sessions} visits, ${rows[1].ai_sessions} from AI; ${reports.join('; ')}`;
}
export function formCount(dataJson: string, date: string, formsSince?: string): number | null {
  if (!formsSince || date < formsSince) return null;
  try { return JSON.parse(dataJson)?.all?.events?.form_lead ?? 0; } catch { return null; }
}
export function aiSummary(db: DatabaseSync, siteId: number, formsSince?: string) {
  type Row = { date: string; sessions: number; ai_sessions: number; leads: number | null; ai_leads: number | null; data_json: string };
  const get = (days: number, limit: number) => db.prepare('SELECT date, sessions, ai_sessions, leads, ai_leads, data_json FROM ai_traffic WHERE site_id = ? AND days = ? ORDER BY date DESC LIMIT ?').all(siteId, days, limit) as Row[];
  const seven = get(7, 2), thirty = get(30, 1), clean = (r: Row | undefined) => { if (!r) return null; const forms = formCount(r.data_json, r.date, formsSince); return { date: r.date, sessions: r.sessions, ai_sessions: r.ai_sessions, leads: r.leads, ai_leads: r.ai_leads, ...(forms !== null ? { forms } : {}) }; };
  const reports = Object.fromEntries(['gsc_ai', 'bing_ai'].map((source) => {
    const rows = db.prepare('SELECT date, clicks, impressions, ctr, citations, data_json FROM ai_reports WHERE site_id = ? AND source = ? ORDER BY date DESC LIMIT 2').all(siteId, source) as { date: string; clicks: number | null; impressions: number | null; ctr: number | null; citations: number | null; data_json: string }[];
    const totals = (r: typeof rows[number]) => ({ date: r.date, clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, citations: r.citations });
    return [source, rows.length ? { ...totals(rows[0]), pages: JSON.parse(rows[0].data_json).pages.slice().sort((a: any, b: any) => (b.clicks ?? b.citations ?? 0) - (a.clicks ?? a.citations ?? 0)).slice(0, 10), previous: rows[1] ? totals(rows[1]) : null } : null];
  }));
  if (!seven.length && !thirty.length && !reports.gsc_ai && !reports.bing_ai) return null;
  let topChatGptPages: Record<string, number> = {};
  try { if (thirty[0]) topChatGptPages = (JSON.parse(thirty[0].data_json) as ClarityWindow).chatgpt.topPages; } catch { /* unreadable snapshot */ }
  return { reports, latest7: clean(seven[0]), previous7: clean(seven[1]), latest30: clean(thirty[0]), topChatGptPages };
}
