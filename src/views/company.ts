import { OWNER_NEEDS } from '../agents/triage.ts';
import { KIT_KINDS } from '../agents/kits.ts';
import type { DatabaseSync } from 'node:sqlite';
import { h, layout, safeHref, ago } from '../html.ts';
import { agentSites, cfgOf } from '../agents/scheduler.ts';
import { EXPERTS, oppScore, sitePriority, hostOf, todayTokens, dailyBudget, lastDispatch } from '../agents/company.ts';

export function itemName(o: any): string {
  if (o.kind === 'maps_missing') return 'Google Maps';
  if (o.kind === 'reviews_gap') return 'Google reviews';
  if (/^https?:\/\//i.test(o.subject)) {
    try { const url = new URL(o.subject); return `Page ${url.pathname === '/' ? url.hostname : url.pathname}`; } catch {}
  }
  return o.subject;
}

export function firstSentence(s: string): string {
  const sentence = s.match(/^.*?[.!?](?=\s|$)/s)?.[0] ?? s;
  if (sentence.length <= 160) return sentence;
  const shortened = sentence.slice(0, 159);
  const space = shortened.lastIndexOf(' ');
  return (space > 0 ? shortened.slice(0, space) : shortened) + '…';
}

export function companyPage(db: DatabaseSync, msg?: { error?: string; ok?: string }): string {
  const configured = agentSites(db).filter(s => cfgOf(s));
  const sites = db.prepare('SELECT id, url FROM sites').all() as any[];
  const site = (id: number) => sites.find(s => s.id === id) ?? configured.find(s => s.id === id);
  const host = (id: number) => { const s = site(id); return s ? hostOf(s) : `#${id}`; };
  const priority = (id: number) => { const s = site(id); return s ? sitePriority(s) : Number.MAX_SAFE_INTEGER; };
  const expert = (key: string) => EXPERTS[key] ?? key;
  const all = db.prepare('SELECT * FROM opportunities').all() as any[];
  const snoozed = (o: any) => o.snooze_until && o.snooze_until > new Date().toISOString().replace('T', ' ').slice(0, 19);
  const team = all.filter(o => o.status === 'open' && ((o.action === 'owner' && !o.triaged_at) || snoozed(o)));
  const owner = all.filter(o => o.status === 'open' && o.action === 'owner' && o.triaged_at && !snoozed(o)).sort((a, b) => priority(a.site_id) - priority(b.site_id) || oppScore(b) - oppScore(a));
  const backlog = all.filter(o => o.status === 'open' && o.action !== 'owner' && !snoozed(o)).sort((a, b) => oppScore(b) - oppScore(a) || priority(a.site_id) - priority(b.site_id)).slice(0, 40);
  const recent = db.prepare("SELECT * FROM opportunities WHERE status IN ('done','failed') OR (status = 'dismissed' AND result IS NOT NULL) ORDER BY updated_at DESC LIMIT 30").all() as any[];
  const standup = db.prepare("SELECT * FROM director_reports WHERE kind = 'standup' ORDER BY day DESC, id DESC LIMIT 1").get() as any;
  const weekly = (db.prepare("SELECT * FROM director_reports r WHERE kind = 'weekly' AND id = (SELECT id FROM director_reports WHERE kind = 'weekly' AND site_id = r.site_id ORDER BY day DESC, id DESC LIMIT 1)").all() as any[]).sort((a, b) => priority(a.site_id) - priority(b.site_id));
  const gate = db.prepare("SELECT COUNT(*) reviewed, COALESCE(SUM(json_extract(payload_json,'$.director.verdict') = 'ok'),0) passed, AVG(json_extract(payload_json,'$.director.score')) score FROM approvals WHERE json_extract(payload_json,'$.director.at') >= ?").get(new Date(Date.now() - 7 * 86400000).toISOString()) as any;
  const stats = db.prepare("SELECT expert, SUM(status = 'open') open, SUM(status = 'done' AND updated_at >= datetime('now','-7 days')) done, SUM(status = 'failed' AND updated_at >= datetime('now','-7 days')) failed, SUM(outcome = 'better') better, SUM(outcome = 'same') same, SUM(outcome = 'worse') worse FROM opportunities GROUP BY expert").all() as any[];
  const proposals = db.prepare('SELECT * FROM knowledge_proposals ORDER BY id DESC LIMIT 10').all() as any[];
  const spend = db.prepare("SELECT agent, site_id, SUM(tokens_in + tokens_out) t, COUNT(*) runs FROM agent_runs WHERE started_at >= datetime('now','-7 days') GROUP BY agent, site_id ORDER BY t DESC LIMIT 40").all() as any[];
  const button = (id: number) => h`<form method="post" action="/company/opp"><input type="hidden" name="id" value="${id}"><button class="btn" name="do" value="dismiss">Skip</button></form>`;
  return layout('Team', h`<h1>Team</h1>${msg?.error ? h`<div class="banner warn">${msg.error}</div>` : ''}${msg?.ok ? h`<div class="banner info">${msg.ok}</div>` : ''}
    <h2>100% needs you</h2><p>The team checked these and cannot do them without you.</p>${owner.length ? [...new Set(owner.map(o => o.site_id))].map(id => { const rows = owner.filter(o => o.site_id === id); return h`<div class="card"><b>${host(id)}</b> · ${rows.length} to do<table style="table-layout:fixed"><thead><tr><th style="overflow-wrap:anywhere">Item</th><th style="overflow-wrap:anywhere">Decision</th></tr></thead><tbody>${rows.map(o => { let evidence: any = {}, kit: any = null; try { evidence = JSON.parse(o.evidence_json) ?? {}; } catch {} try { const k = JSON.parse(o.kit); if (k && Array.isArray(k.steps) && Array.isArray(k.texts)) kit = k; } catch {} return h`<tr><td style="overflow-wrap:anywhere"><b>${itemName(o)}</b>${o.owner_needs && OWNER_NEEDS[o.owner_needs as keyof typeof OWNER_NEEDS] ? h`<br><small>${OWNER_NEEDS[o.owner_needs as keyof typeof OWNER_NEEDS]}</small>` : ''}</td><td style="overflow-wrap:anywhere">Yours: ${firstSentence(o.owner_ask || o.hypothesis)}<details><summary>How to do it</summary>${o.owner_ask ? h`<p>${o.owner_ask}</p>` : ''}${kit ? h`<ol>${kit.steps.map((step: string) => h`<li>${step}</li>`)}</ol>${kit.texts.map((t: any) => h`<details><summary>${t.label}</summary><pre style="white-space:pre-wrap">${t.text}</pre></details>`)}` : KIT_KINDS.includes(o.kind) ? h`<p class="small">Preparing the kit…</p>` : ''}${evidence.how ? h`<p>${evidence.how}</p>` : ''}${evidence.url ? h`<p><a href="${safeHref(String(evidence.url))}" rel="noopener" target="_blank">${evidence.url}</a></p>` : evidence.query ? h`<p>${evidence.query}</p>` : ''}${o.result ? h`<p>What the team checked: ${o.result}</p>` : ''}</details><form method="post" action="/company/opp"><input type="hidden" name="id" value="${o.id}"><button class="btn primary" name="do" value="done">Done</button> <button class="btn" name="do" value="dismiss">Not doing it</button></form></td></tr>`; })}</tbody></table></div>`; }) : h`<div class="card empty">Nothing needs you right now.</div>`}
    <div class="card"><p>Tokens today: ${todayTokens(db).toLocaleString('en-US')} of ${dailyBudget().toLocaleString('en-US')}</p><p>Dispatcher: ${lastDispatch?.result ?? '–'} (${lastDispatch ? ago(new Date(lastDispatch.at).toISOString().slice(0, 19)) : 'not run yet'})</p></div>
    <h2>Director</h2><div class="card">${standup ? h`<pre style="white-space:pre-wrap">${standup.text}</pre>` : ''}${weekly.map(r => h`<details><summary>${host(r.site_id)} · weekly report ${r.day}</summary><pre style="white-space:pre-wrap">${r.text}</pre></details>`)}${!standup && !weekly.length ? h`<p class="empty">The Director has not reported yet.</p>` : ''}<p>Quality gate, last 7 days: ${gate.reviewed} reviewed, ${gate.passed} passed, average score ${gate.score == null ? '–' : Number(gate.score).toFixed(1)}</p></div>
    <h2>The team is on it</h2><div class="card"><p>${team.filter(o => o.action === 'owner' && !o.triaged_at && !snoozed(o)).length} waiting for an expert</p><table><thead><tr><th>Site</th><th>Expert</th><th>What</th><th>State</th></tr></thead><tbody>${team.slice(0, 40).map(o => h`<tr><td>${host(o.site_id)}</td><td>${expert(o.expert)}</td><td>${o.kind}: ${o.subject}</td><td>${snoozed(o) ? `Waiting until ${o.snooze_until.slice(0, 10)}: ${o.result ?? ''}` : 'Being checked'}</td></tr>`)}</tbody></table></div>
    <h2>Team</h2>${Object.keys(EXPERTS).filter(k => k !== 'director').map(k => { const s = stats.find(x => x.expert === k); if (!s) return ''; const running = all.find(o => o.expert === k && o.status === 'running'); return h`<div class="card"><b>${expert(k)}</b><p>Open ${s.open} · done 7d ${s.done} · failed 7d ${s.failed} · results: better ${s.better ?? 0}, same ${s.same ?? 0}, worse ${s.worse ?? 0}</p>${running ? h`<p>Working on: ${running.kind} ${running.subject} (${host(running.site_id)})</p>` : ''}</div>`; })}
    <h2>Backlog</h2><div class="card"><table><thead><tr><th>Site</th><th>Expert</th><th>What</th><th>Action</th><th>Score</th><th></th></tr></thead><tbody>${backlog.map(o => h`<tr><td>${host(o.site_id)}</td><td>${expert(o.expert)}</td><td>${o.kind}: ${o.subject}</td><td>${o.action}</td><td>${oppScore(o).toFixed(1)}</td><td>${button(o.id)}</td></tr>`)}</tbody></table></div>
    <h2>Recent work</h2><div class="card"><table><thead><tr><th>When</th><th>Site</th><th>Expert</th><th>What</th><th>Status</th><th>Result</th><th>Outcome</th></tr></thead><tbody>${recent.map(o => h`<tr><td>${o.updated_at}</td><td>${host(o.site_id)}</td><td>${expert(o.expert)}</td><td>${o.kind}: ${o.subject}</td><td>${o.status === 'dismissed' ? 'closed' : o.status}${o.status === 'dismissed' ? h`<form method="post" action="/company/opp"><input type="hidden" name="id" value="${o.id}"><button class="btn" name="do" value="reopen">Reopen</button></form>` : ''}</td><td>${(o.result ?? '').slice(0, 160)}</td><td>${o.outcome ?? (o.measure_at ? 'measuring until ' + o.measure_at.slice(0, 10) : '–')}</td></tr>`)}</tbody></table></div>
    <h2>Playbook updates</h2>${proposals.length ? proposals.map(p => h`<div class="card"><b>${p.title}</b><p>${p.status} · ${p.reason}</p><p><a href="${safeHref(p.source_url)}" rel="noopener" target="_blank">${p.source_url}</a></p><p>${p.evidence}</p></div>`) : h`<div class="card empty">No proposals yet (the explorer runs on Fridays).</div>`}
    <h2>Spend, last 7 days</h2><div class="card"><table><thead><tr><th>Agent</th><th>Site</th><th>Runs</th><th>Tokens</th></tr></thead><tbody>${spend.map(r => h`<tr><td>${r.agent}</td><td>${host(r.site_id)}</td><td>${r.runs}</td><td>${Number(r.t).toLocaleString('en-US')}</td></tr>`)}</tbody></table></div>`, { refresh: 600 });
}

export function companyPost(db: DatabaseSync, form: URLSearchParams): string {
  const rawId = form.get('id') ?? '', id = Number(rawId), action = form.get('do');
  if (!/^\d+$/.test(rawId) || !Number.isSafeInteger(id) || id <= 0 || !['done', 'dismiss', 'reopen'].includes(action ?? '')) throw new Error('Invalid request.');
  const row = db.prepare('SELECT status FROM opportunities WHERE id = ?').get(id) as any;
  if (!row) throw new Error('Invalid request.');
  if (action === 'reopen') { if (row.status !== 'dismissed') throw new Error('That item is not closed.'); db.prepare("UPDATE opportunities SET status='open', triaged_at=datetime('now'), action='owner', owner_needs=NULL, snooze_until=NULL, updated_at=datetime('now') WHERE id = ?").run(id); return 'Reopened. It is in your list again.'; }
  if (row.status !== 'open') throw new Error('That item is no longer open.');
  if (action === 'done') { db.prepare("UPDATE opportunities SET status = 'done', result = 'done by owner', updated_at = datetime('now') WHERE id = ?").run(id); return 'Marked as done.'; }
  db.prepare("UPDATE opportunities SET status = 'dismissed', updated_at = datetime('now') WHERE id = ?").run(id); return 'Skipped. It will not come back.';
}
