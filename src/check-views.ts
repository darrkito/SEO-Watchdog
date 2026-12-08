import type { DatabaseSync } from 'node:sqlite';
import type { Site } from './db.ts';
import { h, safeHref, ago, type Html } from './html.ts';
import { grade } from './agents/speed.ts';
import { domain } from './agents/answers.ts';

export function speedTab(db: DatabaseSync, site: Site): Html {
  const rows = db.prepare('SELECT rowid,* FROM speed WHERE site_id = ? ORDER BY checked_at DESC, rowid DESC').all(site.id) as any[];
  const path = (url: string) => { try { return new URL(url).pathname; } catch { return url; } };
  const urls = [...new Set<string>(rows.map(r => r.url))].sort((a, b) => path(a) === '/' ? (path(b) === '/' ? 0 : -1) : path(b) === '/' ? 1 : path(a).localeCompare(path(b)));
  const metric = (name: string, value: number | null, old: number | null, good: number, poor: number, unit = '', higher = false, scale = 1) => h`<p>${name}: ${value == null ? 'Not available' : `${Math.round(value / scale * 100) / 100}${unit} — ${grade(value, good, poor, higher)}`}${value != null && old != null ? ` · change ${Math.round((value - old) / scale * 100) / 100}${unit}` : ''}</p>`;
  const good = urls.filter(url => { const r = rows.find(x => x.url === url); return r.score != null && grade(r.score, 90, 50, true) === 'Good'; }).length;
  return h`<h2>Page speed</h2>${urls.length ? h`<p>${good} of ${urls.length} pages good</p>${urls.map(url => { const [r, p] = rows.filter(x => x.url === url), field = r.field_lcp_ms != null || r.field_inp_ms != null || r.field_cls != null; return h`<div class="card speed-card"><h3><a href="${safeHref(url)}">${path(url) === '/' ? 'Home page' : path(url)}</a></h3><p>Checked ${ago(r.checked_at)}</p><p><b>Lab test</b></p>${metric('Speed score',r.score,p?.score,90,50,'',true)}${metric('Main content appears',r.lcp_ms,p?.lcp_ms,2500,4000,' s',false,1000)}${metric('Page jumps around',r.cls,p?.cls,0.1,0.25)}${metric('Delay before taps work',r.tbt_ms,p?.tbt_ms,200,600,' ms')}${field ? h`<p><b>Real visitors</b></p>${metric('Main content appears',r.field_lcp_ms,p?.field_lcp_ms,2500,4000,' s',false,1000)}${metric('Response to taps',r.field_inp_ms,p?.field_inp_ms,200,500,' ms')}${metric('Page jumps around',r.field_cls,p?.field_cls,0.1,0.25)}` : h`<p>Not enough real visitors for field data</p>`}</div>`; })}` : h`<p>No speed checks yet.</p>`}`;
}
export function answersTab(db: DatabaseSync, site: Site): Html {
  const rows = db.prepare('SELECT rowid,* FROM ai_answers WHERE site_id = ? ORDER BY checked_at DESC, rowid DESC').all(site.id) as any[];
  const competitors = new Set((db.prepare("SELECT domain FROM competitor_candidates WHERE site_id = ? AND status IN ('active','pinned','user_added')").all(site.id) as any[]).map(x => domain('https://' + x.domain)));
  const list = (json: string): string[] => { try { const a = JSON.parse(json); return Array.isArray(a) ? a.filter(x => typeof x === 'string') : []; } catch { return []; } };
  const own = domain(site.url);
  return h`<h2>Do AI answers name you?</h2><p>Checked with Claude's web search. ChatGPT, Gemini and Perplexity can answer differently.</p>${[...new Set(rows.map(r => r.question))].map(q => { const [r,p] = rows.filter(x => x.question === q), sources = list(r.cited_json).filter(u => /^https?:\/\//i.test(u)), ours = sources.filter(u => domain(u) === own), others = sources.filter(u => domain(u) !== own); return h`<div class="card"><h3>${q}</h3><p>${r.named ? 'Named' : 'Not named'} · checked ${ago(r.checked_at)} · Previous result: ${p ? p.named ? 'Named' : 'Not named' : 'No previous check'}</p><p>Recommended: ${list(r.recommended_json).length ? list(r.recommended_json).map((name, i) => h`${i ? ', ' : ''}${name}${[...competitors].some(d => d.split('.')[0].toLowerCase() === name.toLowerCase()) ? ' (competitor)' : ''}`) : 'None'}</p><p>Our pages cited: ${ours.length ? ours.map(u => h`<a href="${safeHref(u)}">${u}</a> `) : 'None'}</p><details><summary>What it answered</summary><p>${r.answer}</p></details><p>Other sources: ${others.length ? others.map(u => h`<a href="${safeHref(u)}">${u}</a>${competitors.has(domain(u)) ? ' (competitor)' : ''} `) : 'None'}</p></div>`; })}${rows.length ? '' : h`<p>No AI answer checks yet.</p>`}`;
}
