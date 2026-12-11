import type { DatabaseSync } from 'node:sqlite';
import { h, layout } from '../html.ts';
import { agentSites, cfgOf, inFlight } from '../agents/scheduler.ts';
import { listJobs } from '../agents/jobs.ts';
import { workingBanner, killCard } from '../agents/page.ts';
import { safeControl } from './approve.ts';

export function todayPage(db: DatabaseSync, msg?: { error?: string; ok?: string }): string {
  const sites = db.prepare("SELECT * FROM sites WHERE kind = 'own' ORDER BY id").all() as any[], configured = agentSites(db);
  const name = (id: number) => { const s = sites.find(x => x.id === id), a = configured.find(x => x.id === id); return (a && cfgOf(a)?.label) || s?.url || 'Site'; };
  const pending = db.prepare("SELECT * FROM approvals WHERE status = 'pending' ORDER BY id DESC").all() as any[];
  const questions = db.prepare("SELECT * FROM questions WHERE status = 'open' ORDER BY created_at, id").all() as any[];
  const jobs = listJobs(db), delayed = jobs.waiting.filter(j => j.note), trouble = [...jobs.failed, ...delayed];
  const urgent = db.prepare("SELECT site_id, COUNT(*) n, group_concat(message, char(10)) messages FROM findings WHERE status = 'open' AND severity = 'critical' GROUP BY site_id ORDER BY site_id").all() as any[];
  const dropped = db.prepare("SELECT site_id, COUNT(*) n FROM index_status WHERE dropped_at IS NOT NULL AND verdict != 'PASS' GROUP BY site_id").all() as any[];
  const autoSites = configured.filter(s => (db.prepare("SELECT mode FROM auto_settings WHERE site_id = ?").get(s.id) as any)?.mode === 'auto');
  const holds = pending.filter(a => { try { return !!JSON.parse(a.payload_json).autoAt; } catch { return false; } }).length;
  return layout('Today', h`<h1>Today</h1>${msg?.error ? h`<div class="banner warn">${msg.error}</div>` : ''}${msg?.ok ? h`<div class="banner info">${msg.ok}</div>` : ''}
    <p><a href="/settings">${autoSites.length ? `Auto mode: ${autoSites.map(s => name(s.id)).join(', ')} · ${holds} draft${holds === 1 ? '' : 's'} on hold` : 'Auto mode: off. Turn it on'}</a></p>
    <p><a href="/company">Team: ${(db.prepare("SELECT COUNT(*) n FROM opportunities WHERE status = 'open' AND action = 'owner'").get() as any).n} things for you · ${(db.prepare("SELECT COUNT(*) n FROM opportunities WHERE status = 'open' AND action != 'owner'").get() as any).n} in the backlog</a></p>
    ${!pending.length && !questions.length && !trouble.length && !urgent.length && !dropped.length ? h`<div class="card empty">Nothing needs you.</div>` : ''}
    ${pending.length ? h`<h2>Waiting for approval (${pending.length})</h2><div class="card"><ul>${pending.slice(0, 3).map(a => h`<li>${a.title}</li>`)}</ul><a class="btn primary" href="/approve">Review drafts</a></div>${safeControl(db, pending)}` : ''}
    ${questions.length ? h`<h2>Questions for you</h2>${questions.map(q => h`<div class="card"><b>${name(q.site_id)} · ${q.topic_title}</b><p>${q.question}</p><form method="post" action="/agents/question"><input type="hidden" name="site" value="${q.site_id}"><input type="hidden" name="id" value="${q.id}"><textarea aria-label="Answer: ${q.question}" name="answer" maxlength="1000"></textarea><div><button class="btn primary" name="action" value="answer">Save answer</button> <button class="btn" name="action" value="drop">No answer, drop it</button></div></form></div>`)}` : ''}
    ${trouble.length ? h`<h2>Failed or delayed jobs</h2>${trouble.map(j => h`<div class="card"><b>${name(j.siteId)} · ${j.label}</b><p>${j.error ?? j.note ?? ''}</p>${j.kind === 'failed' ? h`<form method="post" action="/agents/retry"><input type="hidden" name="id" value="${j.id}"><button class="btn">Retry</button></form>` : ''}</div>`)}` : ''}
    ${urgent.length ? h`<h2>Urgent problems</h2><div class="card">${urgent.map(x => h`<p><a href="/site/${x.site_id}?tab=issues">${name(x.site_id)}: ${x.n} urgent issue${x.n === 1 ? '' : 's'}</a><br><span class="small" style="white-space:pre-line">${x.messages.split('\n').slice(0, 3).join('\n')}${x.n > 3 ? `\nand ${x.n - 3} more` : ''}</span></p>`)}</div>` : ''}
    ${dropped.length ? h`<h2>Pages dropped from Google</h2><div class="card">${dropped.map(x => h`<p><a href="/site/${x.site_id}?tab=search">${name(x.site_id)}: ${x.n} dropped page${x.n === 1 ? '' : 's'}</a></p>`)}</div>` : ''}
    ${workingBanner(db)}${killCard(db)}<h2>At a glance</h2><div class="card">${sites.map(s => { const traffic = db.prepare('SELECT ai_sessions, leads FROM ai_traffic WHERE site_id = ? AND days = 7 ORDER BY date DESC LIMIT 1').get(s.id) as any, count = db.prepare("SELECT COUNT(*) n FROM findings WHERE site_id = ? AND status = 'open' AND severity != 'info'").get(s.id) as any; return h`<p><a href="/site/${s.id}">${name(s.id)}</a> · ${traffic ? `${traffic.ai_sessions} AI visits · ${traffic.leads ?? '–'} WhatsApp clicks` : 'Traffic not measured'} · ${count.n} open issues</p>`; })}</div>`, { refresh: inFlight().length ? 6 : undefined });
}
