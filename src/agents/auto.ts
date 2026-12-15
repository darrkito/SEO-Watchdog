import type { DatabaseSync } from 'node:sqlite';
import { sendAlert } from '../alert.ts';
import { h } from '../html.ts';
import { fetchRankingUpdates } from './googleupdates.ts';
import { decide, isPaused } from './scheduler.ts';
import { draftWarnings } from './warnings.ts';

type Updates = Awaited<ReturnType<typeof fetchRankingUpdates>>;
const payload = (a: any): any => { const p = JSON.parse(a.payload_json); if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error('Invalid draft'); return p; };
export const autoSettings = (db: DatabaseSync, site: number): any => db.prepare('SELECT * FROM auto_settings WHERE site_id = ?').get(site) ?? { mode: 'manual', new_posts: 2, rewrites: 3, retitles: 5, hold_hours: 3 };
const draftType = (a: any): 'new' | 'rewrite' | 'retitle' | 'fix' => a.kind === 'fix' ? 'fix' : String(a.title).startsWith('New post:') ? 'new' : payload(a).retitle === true ? 'retitle' : 'rewrite';
export function autoBlockers(db: DatabaseSync, a: any, coreUpdate: Updates | undefined, now = Date.now()): string[] {
  const out: string[] = [], settings = autoSettings(db, a.site_id);
  if (settings.mode !== 'auto') out.push('Auto mode is off for this site.');
  if (!['new_posts', 'rewrites', 'retitles'].every(k => Number.isInteger(settings[k]) && settings[k] >= 0 && settings[k] <= 20) || !Number.isInteger(settings.hold_hours) || settings.hold_hours < 1 || settings.hold_hours > 48) out.push('Auto settings are invalid.');
  if (isPaused(db)) out.push('Agents are paused.');
  if (!['post', 'fix'].includes(a.kind)) out.push('Only posts and fixes can publish automatically.');
  out.push(...draftWarnings(db, a));
  const p = payload(a), type = draftType(a);
  const others = db.prepare('SELECT * FROM approvals WHERE site_id = ? AND id != ?').all(a.site_id, a.id) as any[];
  if (p.slug && others.some(x => { const q = payload(x); return q.slug === p.slug && (x.status === 'approved' || (x.status === 'pending' && x.id < a.id && q.autoAt)); })) out.push('Another draft for this page is already approved or on hold.');
  if (a.kind === 'post') {
    const limit = settings[type === 'new' ? 'new_posts' : type === 'retitle' ? 'retitles' : 'rewrites'];
    const count = others.filter(x => x.kind === 'post' && draftType(x) === type && ((['approved', 'published'].includes(x.status) && x.decided_at && Date.parse(x.decided_at.replace(' ', 'T') + (x.decided_at.includes('T') ? '' : 'Z')) >= now - 7 * 86400000) || (x.status === 'pending' && x.id < a.id && payload(x).autoAt))).length;
    if (count >= limit) out.push(`Weekly ${type} limit reached.`);
  }
  if (a.kind === 'post' && (type === 'new' || type === 'rewrite') && coreUpdate !== undefined) {
    if (coreUpdate === null) out.push('Could not check Google updates.');
    else if (coreUpdate.some(x => /core update/i.test(x.name) && x.ended == null && !x.announced)) out.push('Google core update in progress.');
  }
  return out;
}
export function saveAuto(db: DatabaseSync, site: number, form: URLSearchParams): void {
  const mode = form.get('mode'); if (mode !== 'manual' && mode !== 'auto') throw new Error('Invalid mode.');
  const number = (key: string, min: number, max: number) => { const s = form.get(key); if (!s || !/^\d+$/.test(s) || Number(s) < min || Number(s) > max) throw new Error(`Invalid ${key}.`); return Number(s); };
  const values = [number('new_posts', 0, 20), number('rewrites', 0, 20), number('retitles', 0, 20), number('hold_hours', 1, 48)];
  db.prepare('INSERT INTO auto_settings (site_id, mode, new_posts, rewrites, retitles, hold_hours) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(site_id) DO UPDATE SET mode=excluded.mode, new_posts=excluded.new_posts, rewrites=excluded.rewrites, retitles=excluded.retitles, hold_hours=excluded.hold_hours').run(site, mode, ...values);
  if (mode === 'manual') for (const a of db.prepare("SELECT * FROM approvals WHERE site_id = ? AND status = 'pending'").all(site) as any[]) { try { const p = payload(a); if (p.autoAt) { delete p.autoAt; db.prepare('UPDATE approvals SET payload_json = ? WHERE id = ?').run(JSON.stringify(p), a.id); } } catch {} }
}
export function autoExplanation() {
  return h`<p>Auto publishes eligible drafts after a waiting period.</p>${!process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID ? h`<p>Telegram is not set up: you will only see holds in this app.</p>` : ''}`;
}
export function autoCard(db: DatabaseSync, site: any) {
  const s = autoSettings(db, site.id);
  let hostname: string; try { hostname = new URL(site.url).hostname; } catch { hostname = site.url; }
  return h`<form class="card" method="post" action="/agents/auto"><input type="hidden" name="site" value="${site.id}"><div class="row"><b>${hostname}</b><label>Mode <select name="mode">${s.mode === 'manual' ? h`<option value="manual" selected>Manual</option><option value="auto">Auto</option>` : h`<option value="manual">Manual</option><option value="auto" selected>Auto</option>`}</select></label><button class="btn" aria-label="Save auto mode for ${hostname}">Save</button></div><details><summary>Weekly limits and waiting time</summary>${([['new_posts','New posts per week'],['rewrites','Rewrites per week'],['retitles','Retitles per week'],['hold_hours','Hours to wait before publishing']] as const).map(([key, label]) => h`<label style="display:block">${label}<input style="display:block;width:100%;box-sizing:border-box" type="number" name="${key}" min="${key === 'hold_hours' ? 1 : 0}" max="${key === 'hold_hours' ? 48 : 20}" value="${s[key]}" required></label>`)}</details></form>`;
}
let running = false;
export async function autoTick(db: DatabaseSync, now: number | Date = Date.now(), deps: { fetchUpdates?: typeof fetchRankingUpdates; alert?: typeof sendAlert; decide?: typeof decide } = {}): Promise<void> {
  if (running) return; running = true;
  try {
    const ms = +now, rows = db.prepare("SELECT a.* FROM approvals a JOIN auto_settings s ON s.site_id = a.site_id WHERE s.mode = 'auto' AND a.status = 'pending' ORDER BY a.id").all() as any[];
    let updates: Updates | undefined;
    for (const original of rows) try {
      const a = db.prepare("SELECT * FROM approvals WHERE id = ? AND status = 'pending'").get(original.id) as any; if (!a) continue;
      const p = payload(a); if (p.autoCancelled) continue;
      const at = p.autoAt ? Date.parse(p.autoAt) : null;
      if (p.autoAt && (at === null || !Number.isFinite(at))) { delete p.autoAt; db.prepare('UPDATE approvals SET payload_json = ? WHERE id = ?').run(JSON.stringify(p), a.id); continue; }
      if (at !== null && at > ms) continue;
      let blockers = autoBlockers(db, a, undefined, ms);
      if (!blockers.length && a.kind === 'post' && ['new', 'rewrite'].includes(draftType(a))) { if (updates === undefined) { const result = await (deps.fetchUpdates ?? fetchRankingUpdates)(); updates = Array.isArray(result) ? result : null; } blockers = autoBlockers(db, a, updates, ms); }
      const fresh = db.prepare("SELECT * FROM approvals WHERE id = ? AND status = 'pending'").get(a.id) as any;
      if (!fresh || fresh.payload_json !== a.payload_json) continue;
      blockers = [...blockers, ...autoBlockers(db, fresh, updates, ms)];
      if (blockers.length) { if (at !== null) { delete p.autoAt; db.prepare('UPDATE approvals SET payload_json = ? WHERE id = ?').run(JSON.stringify(p), a.id); } continue; }
      if (at === null || ms - at > 15 * 60000) {
        p.autoAt = new Date(ms + autoSettings(db, a.site_id).hold_hours * 3600000).toISOString();
        const sent = await (deps.alert ?? sendAlert)(`${a.title} · ${(db.prepare('SELECT url FROM sites WHERE id = ?').get(a.site_id) as any)?.url ?? a.site_id} · publishes ${p.autoAt} (cancel on /approve)`);
        if (!sent && process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID) continue;
        db.prepare("UPDATE approvals SET payload_json = ? WHERE id = ? AND status = 'pending' AND payload_json = ? AND EXISTS (SELECT 1 FROM auto_settings WHERE site_id = ? AND mode = 'auto') AND NOT EXISTS (SELECT 1 FROM agent_settings WHERE agent = '*' AND site_id = 0 AND enabled = 0)").run(JSON.stringify(p), a.id, a.payload_json, a.site_id);
      } else { (deps.decide ?? decide)(db, a.id, 'approve'); db.prepare("UPDATE approvals SET note = CASE WHEN note IS NULL OR note = '' THEN 'published by auto mode' ELSE note || ' · published by auto mode' END WHERE id = ? AND status IN ('approved','published')").run(a.id); }
    } catch (e) {
      console.error(`auto #${original.id}:`, e);
      try { const current = db.prepare("SELECT * FROM approvals WHERE id = ? AND status = 'pending'").get(original.id) as any; if (current) { const p = payload(current); if (p.autoAt) { delete p.autoAt; db.prepare('UPDATE approvals SET payload_json = ? WHERE id = ?').run(JSON.stringify(p), current.id); } } } catch { /* leave unreadable drafts for the owner */ }
    }
  } finally { running = false; }
}
