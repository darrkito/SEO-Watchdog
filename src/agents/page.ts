// Dashboard "Agents" tab: what each agent did, what waits for approval, and the controls (pause, autonomy, run now, kill switch).
import type { DatabaseSync } from 'node:sqlite';
import { h, raw, layout, chip, ago, type Html, type Sev } from '../html.ts';
import { SCHEDULE, ALL_AGENTS, agentSites, decide, runAgent, inFlight, cfgOf, capable, isPaused, resumeQueued } from './scheduler.ts';
import { LLM_AGENTS, executorMode, measuring } from './agents.ts';
import { blogScores } from './blogscore.ts';
import { postEffects, effectsSummary, type Effect } from './effects.ts';
import { TARGET, type Segment } from './audience.ts';
import type { Site } from '../db.ts';
import { listJobs } from './jobs.ts';
import { aiSummary } from './ai.ts';
import { sellingPages } from './selling.ts';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const when = (a: string) => { const e = SCHEDULE.find((s) => s.agent === a)!; return `${e.days.length === 7 ? 'daily' : e.days.map((d) => DAYS[d]).join(' + ')} ${e.at} (Mexico City)`; };
const LABEL: Record<string, string> = { ai: 'AI traffic (Clarity)', improver: 'Post improver', crawl: 'Site check', collect: 'Data collector (Search Console + Bing)', analyst: 'Analyst', fixer: 'Fixer', researcher: 'Topic researcher', writer: 'Writer (Mon + Wed posts)' };
const SEG: Record<Segment, string> = { event: 'Event (target)', planner: 'Planners (target)', 'corporate-event': 'Company event (target)', bulk: 'Bulk / industrial', labels: 'Labels & stickers', other: '-' };
const blogSection = (db: DatabaseSync, s: Site, all: boolean, short: string): Html => {
  const rows = blogScores(db, s), done = measuring(db, s.id);
  const working = new Set(inFlight().filter((k) => k.startsWith(`improver:${s.id}:`)).map((k) => k.split(':').slice(2).join(':')));
  const waiting = new Map((db.prepare("SELECT id, json_extract(payload_json, '$.slug') slug FROM approvals WHERE site_id = ? AND kind = 'post' AND status = 'pending'").all(s.id) as { id: number; slug: string }[]).map((r) => [r.slug, r.id]));
  if (!rows.length) return h`<p class="muted small">No blog posts crawled yet.</p>`;
  const labels = { retitle: 'Retitle', improve: "Add what's missing", competes: 'Merge (your call)', invisible: 'No traffic', measuring: 'Measuring', winner: 'Winner: leave it', leave: 'Leave it' } as const;
  const counts = Object.entries(labels).map(([key, label]) => `${label}: ${rows.filter((r) => r.action === key).length}`).join(' · ');
  return h`<h2 id="blogs">Blog quality · ${new URL(s.url).hostname}</h2>
    <p class="muted small">Retitle: improve the search result title and description. Add what's missing: fill gaps for a page on page two. Merge (your call): posts compete for the same query. No traffic: the post has fewer than 10 impressions. Measuring: a recent change needs time. Winner: leave it because it is working. Leave it: no change is needed now.</p>
    <p class="muted small">${counts}</p>
    <div class="row" style="justify-content:flex-start;margin-bottom:10px">
      <form method="post" action="/agents/improve-low"><input type="hidden" name="site" value="${s.id}"><input type="hidden" name="target" value="1"><button class="btn primary">Work on the 3 that need it most (target customers)</button></form>
      <form method="post" action="/agents/improve-low"><input type="hidden" name="site" value="${s.id}"><button class="btn">Work on the 3 that need it most</button></form></div>
    <div class="card" style="overflow-x:auto"><table><thead><tr><th>Action</th><th>Post</th><th>Speaks to</th><th>Why</th><th class="num">Google 28d</th><th></th></tr></thead><tbody>
    ${(all ? rows : rows.slice(0, 25)).map((r) => h`<tr><td>${chip('info', labels[r.action])}</td>
      <td><a href="${r.url}" target="_blank" rel="noopener">${r.title}</a></td><td class="small">${TARGET.has(r.segment) ? chip('good', SEG[r.segment]) : SEG[r.segment]}</td><td class="small">${r.reasons.join('. ')}${r.rivals.length ? ` · ${r.rivals.join(', ')}` : ''}</td>
      <td class="num small">${r.impressions ? `${r.impressions} views · ${r.clicks} clicks` : '-'}</td>
      <td>${working.has(r.slug) ? chip('info', 'Working on it…') : waiting.has(r.slug) ? h`<a class="small" href="#approval-${waiting.get(r.slug)}">Draft waiting for you ↓</a>` : ['retitle', 'improve', 'measuring'].includes(r.action) ? h`${done.has(r.slug) ? h`<span class="muted small">Changed ${done.get(r.slug)!.changed}, measuring until ${done.get(r.slug)!.until}</span>` : ''}<form method="post" action="/agents/improve"><input type="hidden" name="site" value="${s.id}"><input type="hidden" name="slug" value="${r.slug}"><button class="btn link">${r.action === 'measuring' ? 'Improve anyway' : r.action === 'retitle' ? 'Rewrite title' : "Add what's missing"}</button></form>` : ''}</td></tr>`)}
    </tbody></table>${rows.length > 25 ? h`<p class="muted small">${all ? `Showing all ${rows.length}.` : `Showing the first 25 of ${rows.length}.`} <a href="/agents/${short}?${all ? '' : 'all=1'}#blogs">${all ? 'Show only the first 25' : `Show all ${rows.length}`}</a></p>` : ''}</div>`;
};

const effectsSection = (db: DatabaseSync, siteId: number): Html => {
  const rows = postEffects(db, siteId); if (!rows.length) return h``;
  const { counts } = effectsSummary(rows), judged = rows.filter((r) => ['worse', 'better', 'same'].includes(r.verdict)).slice(0, 30);
  const tone = (v: Effect['verdict']): Sev => v === 'worse' ? 'critical' : v === 'better' ? 'good' : v === 'same' ? 'info' : 'warn';
  return h`<h2>Did our rewrites work?</h2>
    <p class="muted small">Impressions per day, 28 days before the first rewrite against the days since the last change, compared with pages we did not touch. A verdict needs 28 days.</p>
    <div class="row" style="justify-content:flex-start;margin-bottom:10px">${(Object.keys(counts) as Effect['verdict'][]).map((v) => chip(tone(v), `${v}: ${counts[v]}`))}</div>
    ${judged.length ? h`<div class="card" style="overflow-x:auto"><table><thead><tr><th>Post</th><th>Last change</th><th>Impressions/day</th><th>Clicks/day</th><th>vs untouched</th><th>Verdict</th></tr></thead><tbody>${judged.map((r) => h`<tr><td><a href="${r.url}" target="_blank" rel="noopener">${r.post}</a></td><td>${r.last}</td><td>${r.impressionsPerDay}</td><td>${r.clicksPerDay}</td><td>${r.vsUntouched?.toFixed(2)}x</td><td>${chip(tone(r.verdict), r.verdict)}</td></tr>`)}</tbody></table></div>` : h`<p class="muted small">${counts.measuring} still measuring.</p>`}`;
};

/** "Fix now": queue the fixer for the picked findings (or every open critical/warn one). It prepares a change; approval still decides what goes live. */
export function queueFix(db: DatabaseSync, siteId: number, picked: number[] | 'all'): string {
  const site = agentSites(db).find((x) => x.id === siteId);
  if (!site || !capable(site, 'fixer')) throw new Error('The fix agent is not enabled for this site yet.');
  const open = db.prepare("SELECT id, severity FROM findings WHERE site_id = ? AND status = 'open' ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'warn' THEN 1 ELSE 2 END, id").all(siteId) as { id: number; severity: string }[];
  const ids = (picked === 'all' ? open.filter((f) => f.severity !== 'info') : open.filter((f) => picked.includes(f.id))).map((f) => f.id);
  if (!ids.length) throw new Error(picked === 'all' ? 'There is nothing to fix: no open critical or warning issues.' : 'Select at least one open issue first.');
  const batch = ids.slice(0, 40);
  void runAgent(db, 'fixer', site, null, { ids: batch });
  return `Fixer queued for ${batch.length} issue${batch.length === 1 ? '' : 's'}${ids.length > batch.length ? ` (the first 40 of ${ids.length}: click again when it finishes)` : ''}. It prepares the change in about 2 to 3 minutes and shows it under "Waiting for you" for you to approve.`;
}

const sev = (s: string): Sev => (s === 'ok' ? 'good' : s === 'failed' ? 'critical' : s === 'limited' ? 'warn' : 'info');

const fmt = (n: number) => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n ?? 0));
const hostOf = (s: Site) => new URL(s.url).hostname;

export function approvalCard(db: DatabaseSync, a: any, siteName?: string): Html {
  const p = JSON.parse(a.payload_json);
  const recent = a.kind === 'post' && p.slug ? measuring(db, a.site_id, a.id).get(p.slug) : undefined;
  const newPosts = a.kind === 'post' && a.title.startsWith('New post:') ? (db.prepare("SELECT COUNT(*) n FROM approvals WHERE site_id = ? AND kind = 'post' AND status = 'published' AND title LIKE 'New post:%' AND datetime(decided_at) >= datetime('now', '-7 days')").get(a.site_id) as { n: number }).n : null;
  return h`<div class="card" id="approval-${a.id}" style="margin-bottom:12px">
    <div class="row"><h3>${chip('info', a.kind === 'post' ? 'Post' : a.kind === 'page' ? 'Page' : 'Fix')} ${a.title}</h3><span class="muted small">${siteName ? `${siteName} · ` : ''}#${a.id} · ${ago(a.created_at)}</span></div>
    ${recent ? h`<div class="banner warn">This post was changed on ${recent.changed}. Rewriting it again before ${recent.until} means we cannot tell whether either change worked. You can still publish.</div>` : ''}
    ${newPosts !== null ? h`<p class="small muted">${newPosts} new posts published on this site in the last 7 days.</p>` : ''}
    ${p.urls?.[0] ? h`<p class="small">Post being changed: <a href="${p.urls[0]}" target="_blank" rel="noopener">${p.urls[0]}</a></p>` : ''}
    ${p.publishAt ? h`<p class="small">Scheduled for <b>${p.publishAt}</b>. Files: ${(p.files ?? []).join(', ')}</p>` : h`<p class="small">Files: ${(p.files ?? []).join(', ')}</p>`}
    ${p.hybrid ? h`<p class="small">Built in hybrid mode: ${p.hybrid.plans} plan, ${p.hybrid.executions} Codex run(s), ${p.hybrid.reviews} review(s), ${p.hybrid.rounds} extra round(s).</p>
    <details><summary class="small">Claude's analysis and review</summary>${p.hybrid.analysis ? h`<p>${p.hybrid.analysis}</p>` : ''}${p.hybrid.reviewNotes?.length ? h`<ul>${p.hybrid.reviewNotes.map((note: string) => h`<li>${note}</li>`)}</ul>` : ''}</details>` : ''}
    ${p.claims?.length ? h`<details><summary class="small">Facts the writer relied on (${p.claims.length})</summary><ul class="urls">${p.claims.map((c: any) => h`<li><span class="u">${c.claim}<br><span class="m">${c.source}</span></span></li>`)}</ul></details>` : ''}
    <details><summary class="small">Diff</summary><pre style="overflow-x:auto;font-size:12px;max-height:520px">${a.diff.slice(0, 60_000)}</pre></details>
    <div class="row" style="justify-content:flex-start;margin-top:8px">
      <form method="post" action="/agents/decide"><input type="hidden" name="id" value="${a.id}"><input type="hidden" name="action" value="approve"><button class="btn primary">Approve and publish</button></form>
      <form method="post" action="/agents/decide"><input type="hidden" name="id" value="${a.id}"><input type="hidden" name="action" value="reject"><button class="btn">Reject</button></form></div></div>`;
}

/** "Working now" banner for the given sites (all when none given), naming the post or issues being worked on. */
function workingBanner(db: DatabaseSync, only?: number): Html | '' {
  const items = inFlight().map((k) => { const [agent, siteId, ...d] = k.split(':'); return { agent, siteId: Number(siteId), slug: d.join(':') }; }).filter((i) => only == null || i.siteId === only);
  if (!items.length) return '';
  const label = items.map(({ agent, siteId, slug }) => {
    const site = agentSites(db).find((x) => x.id === siteId);
    const topic = slug.startsWith('topic:') ? (db.prepare('SELECT title FROM topics WHERE id = ?').get(Number(slug.slice(6))) as { title: string } | undefined) : undefined;
    const row = slug && !slug.startsWith('ids:') && !topic && site ? blogScores(db, site).find((r) => r.slug === slug) : null;
    return `${LABEL[agent] ?? agent}${only == null && site ? ` (${cfgOf(site)?.short})` : ''}${slug.startsWith('ids:') ? `: ${slug.slice(4).split(',').length} issue(s)` : slug ? `: ${topic?.title ?? row?.title ?? slug}` : ''}`;
  }).join(' · ');
  return h`<div class="banner info"><b>Working now:</b> ${label}. This page refreshes by itself; a draft appears under "Waiting for you" (newest first) when it is ready.</div>`;
}

export function killCard(db: DatabaseSync, siteId?: number): Html {
  const paused = isPaused(db), waiting = (db.prepare('SELECT COUNT(*) n FROM agent_queue').get() as { n: number }).n;
  const retrying = listJobs(db, siteId).waiting.filter((job) => job.note);
  return h`<div class="card row">${paused ? h`<span>${chip('warn', 'Paused')} <span class="small">${waiting} job${waiting === 1 ? '' : 's'} waiting in the queue. Nothing is cancelled; Resume continues them in order.</span></span>` : h`<span>${chip('good', 'Fleet running')}${waiting ? h` <span class="small muted">${waiting} in the queue</span>` : ''}</span>`}
    <form method="post" action="/agents/kill"><input type="hidden" name="enabled" value="${paused ? 1 : 0}"><button class="btn ${paused ? 'primary' : ''}">${paused ? 'Resume all agents' : 'Pause all agents'}</button></form></div>
    ${retrying.map((job) => h`<p class="small muted">${job.label}: ${job.note}</p>`)}
    <p class="small muted">${executorMode() === 'hybrid' ? 'Executor: hybrid (Claude plans and reviews, Codex builds)' : 'Executor: Claude only (Codex is not available, or AGENT_EXECUTOR=claude)'}</p>`;
}

const runsList = (db: DatabaseSync, siteId?: number): Html => {
  const runs = (siteId == null ? db.prepare('SELECT * FROM agent_runs ORDER BY id DESC LIMIT 20').all() : db.prepare('SELECT * FROM agent_runs WHERE site_id = ? ORDER BY id DESC LIMIT 20').all(siteId)) as any[];
  return h`<h2>Recent runs</h2><div class="card"><ul class="urls">${runs.length ? runs.map((r) => h`<li><span class="u"><details><summary>${chip(sev(r.status), r.status)} ${LABEL[r.agent] ?? r.agent} <span class="muted small">· ${ago(r.started_at)} · ${fmt(r.tokens_in)} in / ${fmt(r.tokens_out)} out</span></summary>
    <pre style="white-space:pre-wrap;font-size:12px">${r.error ?? ''}${r.output ?? ''}</pre></details></span></li>`) : h`<li class="muted small">No runs yet.</li>`}</ul></div>`;
};

const decidedList = (db: DatabaseSync, siteId?: number): Html | '' => {
  const done = (siteId == null ? db.prepare("SELECT * FROM approvals WHERE status != 'pending' ORDER BY id DESC LIMIT 8").all() : db.prepare("SELECT * FROM approvals WHERE status != 'pending' AND site_id = ? ORDER BY id DESC LIMIT 8").all(siteId)) as any[];
  return done.length ? h`<h2>Decided</h2><div class="card"><ul class="urls">${done.map((a) => h`<li><span class="u">${a.title}<br><span class="m">${a.note ?? ''}</span></span>${chip(a.status === 'published' ? 'good' : a.status === 'failed' ? 'critical' : 'info', a.status)}</li>`)}</ul></div>` : '';
};

/** Overview of the whole fleet: global controls, everything waiting for approval, one card per site, and token usage. */
export function agentsPage(db: DatabaseSync, msg?: { error?: string; ok?: string }): string {
  const sites = agentSites(db);
  const pending = db.prepare("SELECT * FROM approvals WHERE status = 'pending' ORDER BY id DESC").all() as any[];
  const week = db.prepare("SELECT agent, COUNT(*) runs, SUM(tokens_in) tin, SUM(tokens_out) tout, ROUND(SUM(cost_usd),2) cost, SUM(status != 'ok') bad FROM agent_runs WHERE started_at >= datetime('now', '-7 days') GROUP BY agent").all() as any[];
  const nameOf = (id: number) => { const s = sites.find((x) => x.id === id); return s ? cfgOf(s)?.short : undefined; };
  const card = (s: Site) => {
    const cfg = cfgOf(s)!, c = (q: string) => (db.prepare(q).get(s.id) as { n: number }).n;
    const questions = c("SELECT COUNT(*) n FROM questions WHERE site_id = ? AND status = 'open'");
    const last = db.prepare("SELECT * FROM agent_runs WHERE site_id = ? AND status != 'running' ORDER BY id DESC LIMIT 1").get(s.id) as any;
    return h`<a class="card site-card" href="/agents/${cfg.short}"><div class="row"><span class="host">${cfg.label}</span></div>
      <div class="verdict">${c("SELECT COUNT(*) n FROM approvals WHERE site_id = ? AND status = 'pending'") ? chip('warn', `${c("SELECT COUNT(*) n FROM approvals WHERE site_id = ? AND status = 'pending'")} waiting for you`) : chip('good', 'Nothing waiting')}
        ${c("SELECT COUNT(*) n FROM findings WHERE site_id = ? AND status = 'open' AND severity != 'info'")} open issues ${questions ? ` · ${questions} questions` : ''}</div>
      <div class="muted small">Last run: ${last ? `${LABEL[last.agent] ?? last.agent} ${last.status} ${ago(last.finished_at ?? last.started_at)}` : 'never'} · agents on: ${cfg.capabilities.filter((a) => ALL_AGENTS.includes(a)).length}</div></a>`;
  };
  return layout('Agents', h`<p class="small"><a href="/">← All sites</a></p>
    <h1>Agents</h1>
    <p class="muted">Run on your Claude subscription, never the API. One job at a time, lowest CPU priority. Each site has its own page.</p>
    ${msg?.error ? h`<div class="banner warn">${msg.error}</div>` : ''}${msg?.ok ? h`<div class="banner info">${msg.ok}</div>` : ''}
    ${workingBanner(db)}${killCard(db)}
    <h2>Sites</h2><div class="grid-sites">${sites.map(card)}</div>
    <h2>Waiting for you${pending.length ? ` (${pending.length})` : ''}</h2>
    ${pending.length ? pending.map((a) => approvalCard(db, a, nameOf(a.site_id))) : h`<div class="card empty">Nothing to approve.</div>`}
    <h2>Usage, last 7 days</h2>
    <div class="card" style="overflow-x:auto">${week.length ? h`<table><thead><tr><th>Agent</th><th class="num">Runs</th><th class="num">Tokens in</th><th class="num">Tokens out</th><th class="num">List-price value</th><th class="num">Not ok</th></tr></thead><tbody>
      ${week.map((w) => h`<tr><td>${LABEL[w.agent] ?? w.agent}</td><td class="num">${w.runs}</td><td class="num">${fmt(w.tin)}</td><td class="num">${fmt(w.tout)}</td><td class="num">${LLM_AGENTS.has(w.agent) ? `$${w.cost}` : '-'}</td><td class="num">${w.bad || ''}</td></tr>`)}</tbody></table>
      <p class="muted small">Subscription usage: nothing is billed per token. "List-price value" is what the same tokens would cost on the API, to compare weeks.</p>` : h`<p class="muted small">No runs yet.</p>`}</div>
    ${runsList(db)}${decidedList(db)}`, { refresh: inFlight().length ? 6 : undefined });
}

export function fleetPage(db: DatabaseSync, place: 'approve' | 'activity', msg?: { error?: string; ok?: string }): string {
  const flash = h`${msg?.error ? h`<div class="banner warn">${msg.error}</div>` : ''}${msg?.ok ? h`<div class="banner info">${msg.ok}</div>` : ''}`;
  if (place === 'approve') {
    const sites = agentSites(db), pending = db.prepare("SELECT * FROM approvals WHERE status = 'pending' ORDER BY id DESC").all() as any[];
    return layout('Approve', h`<h1>Approve</h1>${flash}${pending.length ? pending.map(a => approvalCard(db, a, (() => { const site = sites.find(s => s.id === a.site_id); return site ? cfgOf(site)?.short : undefined; })())) : h`<div class="card empty">Nothing to approve.</div>`}`, { refresh: inFlight().length ? 6 : undefined });
  }
  const week = db.prepare("SELECT agent, COUNT(*) runs, SUM(tokens_in) tin, SUM(tokens_out) tout, ROUND(SUM(cost_usd),2) cost, SUM(status != 'ok') bad FROM agent_runs WHERE started_at >= datetime('now', '-7 days') GROUP BY agent").all() as any[];
  const jobs = listJobs(db).waiting;
  return layout('Activity', h`<h1>Activity</h1>${flash}${workingBanner(db)}<h2>Queue</h2><div class="card">${jobs.length ? jobs.map(j => h`<p>${j.label}${j.note ? ` · ${j.note}` : ''}</p>`) : h`<p class="muted">Nothing waiting.</p>`}</div>${runsList(db)}${decidedList(db)}<h2>Usage, last 7 days</h2><div class="card">${week.length ? h`<table><thead><tr><th>Agent</th><th>Runs</th><th>Tokens in</th><th>Tokens out</th><th>List-price value</th><th>Not ok</th></tr></thead><tbody>${week.map(w => h`<tr><td>${LABEL[w.agent] ?? w.agent}</td><td>${w.runs}</td><td>${fmt(w.tin)}</td><td>${fmt(w.tout)}</td><td>${LLM_AGENTS.has(w.agent) ? `$${w.cost}` : '-'}</td><td>${w.bad || ''}</td></tr>`)}</tbody></table><p class="muted small">Subscription usage: nothing is billed per token. List-price value compares API costs.</p>` : h`<p class="muted small">No runs yet.</p>`}</div>`, { refresh: inFlight().length ? 6 : undefined });
}

const aiSection = (db: DatabaseSync, siteId: number, measured: boolean): Html => {
  if (!measured) return h`<h2>AI visits and WhatsApp clicks</h2><p class="muted small">Not measured: this site has no Clarity project.</p>`;
  const rows = db.prepare('SELECT date, sessions, ai_sessions, leads, ai_leads FROM ai_traffic WHERE site_id = ? AND days = 7 ORDER BY date DESC LIMIT 8').all(siteId) as { date: string; sessions: number; ai_sessions: number; leads: number | null; ai_leads: number | null }[];
  const pages = Object.entries(aiSummary(db, siteId)?.topChatGptPages ?? {});
  return h`<h2>AI visits and WhatsApp clicks</h2><div class="card" style="overflow-x:auto">${rows.length ? h`<table><thead><tr><th>Date</th><th>Visits</th><th>From AI</th><th>WhatsApp clicks</th><th>From ChatGPT</th></tr></thead><tbody>${rows.map((r) => h`<tr><td>${r.date}</td><td>${r.sessions}</td><td>${r.ai_sessions}</td><td>${r.leads ?? '–'}</td><td>${r.ai_leads ?? '–'}</td></tr>`)}</tbody></table>` : h`<p class="muted small">No snapshots yet.</p>`}
    <p class="muted small">WhatsApp clicks are approximate: a visit that used two buttons counts twice.</p><h3>Where ChatGPT visitors land (30 days)</h3>${pages.length ? h`<ul>${pages.map(([page, n]) => h`<li>${page}: ${n}</li>`)}</ul>` : h`<p class="muted small">No pages recorded yet.</p>`}</div>`;
};

const sellingSection = (db: DatabaseSync, site: Site, all: boolean, short: string): Html => {
  const { rows, whatsapp } = sellingPages(db, site);
  return h`<details id="selling" ${all ? raw('open') : ''}><summary>Selling pages</summary><p class="muted small">Missing facts are a word check; verify before acting. WhatsApp clicks (site total, 30 days): ${whatsapp ?? '–'}; per-page clicks are not available.</p>
    <div class="card" style="overflow-x:auto"><table><thead><tr><th>Page</th><th>Google clicks 28d</th><th>AI clicks</th><th>AI impressions</th><th>ChatGPT visits</th><th>Links in</th><th>From content</th><th>Missing facts</th></tr></thead><tbody>${(all ? rows : rows.slice(0, 25)).map((r) => h`<tr><td><a href="${r.page}" target="_blank" rel="noopener">${r.page}</a></td><td>${r.clicks}</td><td>${r.aiClicks ?? ''}</td><td>${r.aiImpressions ?? ''}</td><td>${r.chatgpt ?? ''}</td><td>${r.links}</td><td>${r.contentLinks ?? ''}</td><td>${r.missing === null ? 'not checked' : r.missing.join(', ') || 'none'}</td></tr>`)}</tbody></table>
    ${rows.length > 25 ? h`<p class="small"><a href="/agents/${short}?${all ? '' : 'all=1'}#selling">${all ? 'Show only the first 25' : `Show all ${rows.length}`}</a></p>` : ''}</div></details>`;
};

/** One page per site: its approvals, agents and controls, blog quality (when the site has a blog), topics and runs. */
export function siteAgentsPage(db: DatabaseSync, short: string, msg?: { error?: string; ok?: string }, showAll = false, allTopics = false): string | null {
  const site = agentSites(db).find((s) => cfgOf(s)?.short === short);
  if (!site) return null;
  const cfg = cfgOf(site)!, id = site.id;
  const pending = db.prepare("SELECT * FROM approvals WHERE status = 'pending' AND site_id = ? ORDER BY id DESC").all(id) as any[];
  const questions = db.prepare("SELECT * FROM questions WHERE site_id = ? AND status = 'open' ORDER BY created_at, id").all(id) as any[];
  const topicCount = (db.prepare("SELECT COUNT(*) n FROM topics WHERE site_id = ? AND status = 'new'").get(id) as { n: number }).n;
  const topics = db.prepare(`SELECT * FROM topics WHERE site_id = ? AND status = 'new' ORDER BY score DESC, id${allTopics ? '' : ' LIMIT 10'}`).all(id) as any[];
  const writing = new Set(inFlight().filter((k) => k.startsWith(`writer:${id}:topic:`)).map((k) => Number(k.split(':')[3])));
  const canWrite = cfg.capabilities.includes('writer');
  const writeCell = (t: any): Html => writing.has(t.id) ? chip('info', 'Writing…')
    : canWrite ? h`<form method="post" action="/agents/write-topic" style="margin:0"><input type="hidden" name="site" value="${id}"><input type="hidden" name="topic" value="${t.id}"><button class="btn link" title="The writer drafts this post now. You still approve it before anything goes live.">Write now</button></form>`
    : h`<span class="muted small" title="${cfg.pendingNote ?? ''}">Writer off</span>`;
  const issues = (db.prepare("SELECT COUNT(*) n FROM findings WHERE site_id = ? AND status = 'open' AND severity != 'info'").get(id) as { n: number }).n;
  const agentRow = (a: string) => {
    const last = db.prepare('SELECT * FROM agent_runs WHERE agent = ? AND site_id = ? ORDER BY id DESC LIMIT 1').get(a, id) as any;
    const st = db.prepare('SELECT enabled, autonomy FROM agent_settings WHERE agent = ? AND site_id = ?').get(a, id) as { enabled: number; autonomy: string } | undefined;
    return h`<tr><td><b>${LABEL[a]}</b><br><span class="muted small">${when(a)}</span></td>
      <td>${last ? h`${chip(sev(last.status), last.status)} <span class="muted small">${ago(last.finished_at ?? last.started_at)}</span>` : h`<span class="muted small">never</span>`}</td>
      <td><form method="post" action="/agents/toggle"><input type="hidden" name="agent" value="${a}"><input type="hidden" name="site" value="${id}"><input type="hidden" name="enabled" value="${st?.enabled ? 0 : 1}"><button class="btn link">${st?.enabled ? 'On (pause)' : 'Paused (resume)'}</button></form></td>
      <td>${a === 'fixer' ? h`<form method="post" action="/agents/autonomy"><input type="hidden" name="agent" value="${a}"><input type="hidden" name="site" value="${id}">
          <select name="autonomy" aria-label="Fixer autonomy" onchange="this.form.submit()">${['approve', 'auto'].map((v) => h`<option value="${v}" ${v === st?.autonomy ? raw('selected') : ''}>${v === 'approve' ? 'Ask me first' : 'Auto-publish low-risk'}</option>`)}</select></form>`
        : a === 'writer' ? h`<span class="muted small">Ask me first</span>` : ''}</td>
      <td><form method="post" action="/agents/run"><input type="hidden" name="agent" value="${a}"><input type="hidden" name="site" value="${id}"><button class="btn link">Run now</button></form></td></tr>`;
  };
  const canFix = cfg.capabilities.includes('fixer');
  return layout(`Agents · ${cfg.label}`, h`<p class="small"><a href="/agents">← All agents</a> · <a href="/site/${id}">Site health →</a></p>
    <h1>${cfg.label}</h1>
    ${msg?.error ? h`<div class="banner warn">${msg.error}</div>` : ''}${msg?.ok ? h`<div class="banner info">${msg.ok}</div>` : ''}
    ${workingBanner(db, id)}${killCard(db, id)}
    ${questions.length ? h`<h2 id="questions">Questions for you</h2>` : ''}
    ${questions.slice(0, 3).map((q) => h`<div class="card"><b>${q.topic_title}</b><p>${q.question}</p><form method="post" action="/agents/question"><input type="hidden" name="site" value="${id}"><input type="hidden" name="id" value="${q.id}"><textarea name="answer" maxlength="1000"></textarea><div><button class="btn primary" name="action" value="answer">Save answer</button> <button class="btn" name="action" value="drop">No answer, drop it</button></div></form></div>`)}
    ${questions.length > 3 ? h`<p>${questions.length - 3} more waiting.</p>` : ''}
    <h2>Waiting for you${pending.length ? ` (${pending.length})` : ''}</h2>
    ${pending.length ? pending.map((a) => approvalCard(db, a)) : h`<div class="card empty">Nothing to approve.</div>`}
    <h2>Agents</h2>
    ${canFix ? h`<div class="row" style="justify-content:flex-start;margin-bottom:10px"><form method="post" action="/agents/fix-all"><input type="hidden" name="site" value="${id}"><button class="btn primary" ${issues ? '' : raw('disabled')}>Fix all issues now${issues ? ` (${issues})` : ''}</button></form>
      <a class="small" href="/site/${id}?tab=issues">Pick which ones to fix →</a></div>` : ''}
    ${cfg.pendingNote ? h`<div class="banner info">${cfg.pendingNote}</div>` : ''}
    <div class="card" style="overflow-x:auto"><table><thead><tr><th>Agent</th><th>Last run</th><th>Status</th><th>Autonomy</th><th></th></tr></thead><tbody>
      ${ALL_AGENTS.filter((a) => cfg.capabilities.includes(a)).map(agentRow)}</tbody></table></div>
    ${cfg.capabilities.includes('improver') ? blogSection(db, site, showAll, cfg.short) : ''}
    ${aiSection(db, id, !!cfg.clarity)}
    ${sellingSection(db, site, showAll, cfg.short)}
    ${effectsSection(db, id)}
    <h2 id="topics">Topic backlog</h2>
    <p class="muted small">"Write now" sends one topic to the writer immediately (about 5 to 10 minutes). The draft appears under "Waiting for you"; nothing goes live until you approve it.</p>
    <div class="card">${topics.length ? h`<ul class="urls">${topics.map((t) => h`<li><span class="u"><b>${t.title}</b> ${t.action !== 'new' ? chip('info', t.action) : ''}<br><span class="m" style="white-space:pre-line">${t.query ? `“${t.query}” · ` : ''}${t.why}</span></span><span class="m">score ${t.score}</span>${writeCell(t)}</li>`)}</ul>
      ${topicCount > topics.length || allTopics ? h`<p class="muted small">${allTopics ? `Showing all ${topicCount}.` : `Showing the top 10 of ${topicCount}.`} <a href="/agents/${cfg.short}?${allTopics ? '' : 'topics=all'}#topics">${allTopics ? 'Show only the top 10' : `Show all ${topicCount}`}</a></p>` : ''}` : h`<p class="muted small">Empty. The researcher fills it on Sundays.</p>`}</div>
    ${runsList(db, id)}${decidedList(db, id)}`, { refresh: inFlight().length ? 6 : undefined });
}

/** Form handlers. Throw a plain-language Error on bad input. */
export function agentsPost(db: DatabaseSync, action: string, form: URLSearchParams): string {
  const agent = form.get('agent') ?? '', site = Number(form.get('site'));
  const known = () => { if (!ALL_AGENTS.includes(agent) || !agentSites(db).some((s) => s.id === site)) throw new Error('Unknown agent or site.'); };
  if (action === 'question') {
    if (!agentSites(db).some((s) => s.id === site)) throw new Error('Unknown site.');
    const id = Number(form.get('id')), choice = form.get('action'), answer = (form.get('answer') ?? '').trim();
    if (choice !== 'answer' && choice !== 'drop') throw new Error('Bad action.');
    if (choice === 'answer' && (!answer || answer.length > 1000)) throw new Error('Answer must be 1 to 1000 characters.');
    const result = db.prepare("UPDATE questions SET status = ?, answer = ?, answered_at = datetime('now') WHERE id = ? AND site_id = ? AND status = 'open'").run(choice === 'answer' ? 'answered' : 'dismissed', choice === 'answer' ? answer : null, id, site);
    if (!result.changes) throw new Error('Question is no longer open.');
    return choice === 'answer' ? 'Answer saved.' : 'Question dropped.';
  }
  if (action === 'kill') { db.prepare("INSERT INTO agent_settings (agent, site_id, enabled) VALUES ('*', 0, ?) ON CONFLICT(agent, site_id) DO UPDATE SET enabled = excluded.enabled").run(form.get('enabled') === '1' ? 1 : 0); if (form.get('enabled') === '1') { const n = resumeQueued(db); return `Agents resumed${n ? `: ${n} queued job${n === 1 ? '' : 's'} continue in order` : ''}.`; } return 'Paused. Jobs already running finish; everything else waits in the queue and nothing is cancelled.'; }
  if (action === 'decide') { const id = Number(form.get('id')), a = form.get('action'); if (a !== 'approve' && a !== 'reject') throw new Error('Bad action.'); decide(db, id, a); return a === 'approve' ? 'Approved. Publishing now: it goes live after the deploy is confirmed.' : 'Rejected.'; }
  if (action === 'fix-all') return queueFix(db, site, 'all');
  if (action === 'write-topic') {
    const s = agentSites(db).find((x) => x.id === site); if (!s || !capable(s, 'writer')) throw new Error('The writer is not enabled for this site.');
    const t = db.prepare('SELECT id, title, status FROM topics WHERE id = ? AND site_id = ?').get(Number(form.get('topic')), site) as { id: number; title: string; status: string } | undefined;
    if (!t) throw new Error('That topic is not in this site\'s backlog.');
    if (t.status !== 'new') throw new Error(`"${t.title}" is already ${t.status}.`);
    void runAgent(db, 'writer', s, null, { topicId: t.id });
    if (isPaused(db)) return `Saved in the queue: "${t.title}". The fleet is paused, so it starts when you press Resume.`;
    return `Writer started on "${t.title}". It takes about 5 to 10 minutes; the draft then appears under "Waiting for you". Nothing is published until you approve it.`;
  }
  if (action !== 'improve' && action !== 'improve-low') known();
  if (action === 'toggle') { db.prepare('UPDATE agent_settings SET enabled = ? WHERE agent = ? AND site_id = ?').run(form.get('enabled') === '1' ? 1 : 0, agent, site); return `${LABEL[agent]} ${form.get('enabled') === '1' ? 'resumed' : 'paused'}.`; }
  if (action === 'autonomy') {
    const v = form.get('autonomy'); if (agent !== 'fixer' || (v !== 'approve' && v !== 'auto')) throw new Error('Only the fixer has an autonomy setting.');
    db.prepare('UPDATE agent_settings SET autonomy = ? WHERE agent = ? AND site_id = ?').run(v, agent, site); return `Fixer: ${v === 'auto' ? 'auto-publishes low-risk content fixes' : 'asks you first'}.`;
  }
  if (action === 'improve' || action === 'improve-low') {
    const s = agentSites(db).find((x) => x.id === site); if (!s || !capable(s, 'improver')) throw new Error('Post improvement is not enabled for this site.');
    const rows = blogScores(db, s);
    const waiting = new Set((db.prepare("SELECT json_extract(payload_json, '$.slug') slug FROM approvals WHERE site_id = ? AND kind = 'post' AND status = 'pending'").all(s.id) as { slug: string }[]).map((r) => r.slug));
    const working = new Set(inFlight().filter((k) => k.startsWith(`improver:${s.id}:`)).map((k) => k.split(':').slice(2).join(':')));
    const onlyTarget = form.get('target') === '1';
    const slugs = action === 'improve' ? [form.get('slug') ?? ''] : rows.filter((r) => ['retitle', 'improve'].includes(r.action) && !waiting.has(r.slug) && !working.has(r.slug) && (!onlyTarget || TARGET.has(r.segment))).slice(0, 3).map((r) => r.slug);
    if (!slugs.length) throw new Error('No posts need title or content work, or they already have drafts or are in progress.');
    if (slugs.some((x) => !rows.some((r) => r.slug === x))) throw new Error('That post is not in the latest crawl.');
    for (const slug of slugs) void runAgent(db, 'improver', s, null, { slug });
    if (isPaused(db)) return `Saved in the queue (${slugs.length} post${slugs.length === 1 ? '' : 's'}). The fleet is paused, so they start when you press Resume.`;
    const names = slugs.map((x) => `"${rows.find((r) => r.slug === x)!.title}"`).join(', ');
    return `Queued for the writer: ${names}. Each takes about 2 minutes, then appears under "Waiting for you" as "Improve: <post name>".`;
  }
  if (action === 'run') {
    const target = agentSites(db).find((x) => x.id === site)!;
    if (!capable(target, agent)) throw new Error(`${LABEL[agent]} is not enabled for this site.`);
    void runAgent(db, agent, target); return `${LABEL[agent]} queued.`;
  }
  throw new Error('Unknown action.');
}
