import type { DatabaseSync } from 'node:sqlite';
import type { Site } from './db.ts';
import { h, safeHref, type Html } from './html.ts';
import { grade } from './agents/speed.ts';
import { domain } from './agents/answers.ts';

export function speedTab(db: DatabaseSync, site: Site): Html {
  const rows = db.prepare('SELECT rowid,* FROM speed WHERE site_id = ? ORDER BY checked_at DESC, rowid DESC').all(site.id) as any[];
  const urls = [...new Set(rows.map(r => r.url))];
  const metric = (name: string, value: number | null, old: number | null, good: number, poor: number, unit = '', higher = false) => h`<p>${name}: ${value == null ? 'Not available' : `${Math.round(value * 100) / 100}${unit} — ${grade(value, good, poor, higher)}`} · ${value == null || old == null ? 'No comparison' : `change ${Math.round((value - old) * 100) / 100}${unit}`}</p>`;
  return h`<h2>Page speed</h2>${urls.length ? urls.map(url => { const [r, p] = rows.filter(x => x.url === url); return h`<div class="card"><h3><a href="${safeHref(url)}">${url}</a></h3><p>Checked ${r.checked_at}</p><p>Lab test</p>${metric('Score',r.score,p?.score,90,50,'',true)}${metric('LCP',r.lcp_ms,p?.lcp_ms,2500,4000,' ms')}${metric('CLS',r.cls,p?.cls,0.1,0.25)}${metric('TBT',r.tbt_ms,p?.tbt_ms,200,600,' ms')}<p>${r.field_lcp_ms != null || r.field_inp_ms != null || r.field_cls != null ? 'Real visitors' : 'Lab test (not enough real visitors)'}</p>${r.field_lcp_ms != null || r.field_inp_ms != null || r.field_cls != null ? h`${metric('LCP',r.field_lcp_ms,p?.field_lcp_ms,2500,4000,' ms')}${metric('INP',r.field_inp_ms,p?.field_inp_ms,200,500,' ms')}${metric('CLS',r.field_cls,p?.field_cls,0.1,0.25)}` : ''}</div>`; }) : h`<p>No speed checks yet.</p>`}`;
}
export function answersTab(db: DatabaseSync, site: Site): Html {
  const rows = db.prepare('SELECT rowid,* FROM ai_answers WHERE site_id = ? ORDER BY checked_at DESC, rowid DESC').all(site.id) as any[];
  const competitors = new Set((db.prepare("SELECT domain FROM competitor_candidates WHERE site_id = ? AND status IN ('active','pinned','user_added')").all(site.id) as any[]).map(x => domain('https://' + x.domain)));
  const list = (json: string): string[] => { try { const a = JSON.parse(json); return Array.isArray(a) ? a.filter(x => typeof x === 'string') : []; } catch { return []; } };
  const own = domain(site.url);
  return h`<h2>Do AI answers name you?</h2><p>Checked with Claude's web search. ChatGPT, Gemini and Perplexity can answer differently.</p>${[...new Set(rows.map(r => r.question))].map(q => { const [r,p] = rows.filter(x => x.question === q), sources = list(r.cited_json).filter(u => /^https?:\/\//i.test(u)), ours = sources.filter(u => domain(u) === own), others = sources.filter(u => domain(u) !== own); return h`<div class="card"><h3>${q}</h3><p>${r.named ? 'Named' : 'Not named'} · checked ${r.checked_at} · Previous result: ${p ? p.named ? 'Named' : 'Not named' : 'No previous check'}</p><p>${r.answer}</p><p>Our pages cited: ${ours.length ? ours.map(u => h`<a href="${safeHref(u)}">${u}</a> `) : 'None'}</p><p>Recommended: ${list(r.recommended_json).length ? list(r.recommended_json).map((name, i) => h`${i ? ', ' : ''}${name}${[...competitors].some(d => d.split('.')[0].toLowerCase() === name.toLowerCase()) ? ' (competitor)' : ''}`) : 'None'}</p><p>Other sources: ${others.length ? others.map(u => h`<a href="${safeHref(u)}">${u}</a>${competitors.has(domain(u)) ? ' (competitor)' : ''} `) : 'None'}</p></div>`; })}${rows.length ? '' : h`<p>No AI answer checks yet.</p>`}`;
}
