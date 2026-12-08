import type { DatabaseSync } from 'node:sqlite';
import type { Site } from './db.ts';
import { h, type Html } from './html.ts';

type Metric = { date: string; query: string; page: string; clicks: number; impressions: number; position: number };
type Sum = { clicks: number; impressions: number; position: number | null };
const sum = (rows: Metric[]): Sum => { const impressions = rows.reduce((s, r) => s + r.impressions, 0); return { clicks: rows.reduce((s, r) => s + r.clicks, 0), impressions, position: impressions ? rows.reduce((s, r) => s + r.position * r.impressions, 0) / impressions : null }; };
const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export function positions(db: DatabaseSync, siteId: number) {
  const all = db.prepare("SELECT date, query, page, clicks, impressions, position FROM metrics WHERE site_id = ? AND source = 'gsc' ORDER BY date").all(siteId) as Metric[];
  const end = all.at(-1)?.date;
  if (!end) return null;
  const offset = (n: number) => new Date(Date.parse(end + 'T00:00:00Z') - n * 86400000).toISOString().slice(0, 10);
  // Prefer the most detailed rows per day, falling back to aggregates when those are unavailable.
  const choose = (rows: Metric[], dimension: 'total' | 'query' | 'page') => {
    const days = new Map<string, Metric[]>(); for (const r of rows) days.set(r.date, [...(days.get(r.date) ?? []), r]);
    return [...days.values()].flatMap(day => {
      const types = dimension === 'query' ? [(r: Metric) => !!r.query && !!r.page, (r: Metric) => !!r.query && !r.page] : dimension === 'page' ? [(r: Metric) => !!r.query && !!r.page, (r: Metric) => !r.query && !!r.page] : [(r: Metric) => !!r.query && !!r.page, (r: Metric) => !!r.query && !r.page, (r: Metric) => !r.query && !!r.page, (r: Metric) => !r.query && !r.page];
      return types.map(f => day.filter(f)).find(x => x.length) ?? [];
    });
  };
  const period = (a: number, b: number) => all.filter(r => r.date >= offset(a) && r.date <= offset(b));
  const now = period(27, 0), before = period(55, 28);
  const groups = (dimension: 'query' | 'page') => {
    const group = (rows: Metric[]) => { const m = new Map<string, Metric[]>(); for (const r of choose(rows, dimension)) if (r[dimension]) m.set(r[dimension], [...(m.get(r[dimension]) ?? []), r]); return m; };
    const a = group(now), b = group(before);
    return [...new Set([...a.keys(), ...b.keys()])].map(key => ({ key, now: sum(a.get(key) ?? []), before: sum(b.get(key) ?? []) }));
  };
  const queries = groups('query'), pages = groups('page');
  const profile = db.prepare('SELECT data_json FROM site_profiles WHERE site_id = ?').get(siteId) as { data_json: string } | undefined;
  let keywords: string[] = []; try { keywords = (JSON.parse(profile?.data_json ?? '{}').keywords ?? []).map((k: any) => typeof k === 'string' ? k : k.query).filter((k: any) => typeof k === 'string'); } catch {}
  const yours = keywords.map(key => { const matches = queries.filter(q => norm(q.key) === norm(key)); const combine = (which: 'now' | 'before') => { const values = matches.map(x => x[which]); const impressions = values.reduce((s, x) => s + x.impressions, 0); return { clicks: values.reduce((s, x) => s + x.clicks, 0), impressions, position: impressions ? values.reduce((s, x) => s + (x.position ?? 0) * x.impressions, 0) / impressions : null }; }; return { key, now: combine('now'), before: combine('before') }; });
  const delta = (x: typeof queries[number]) => x.before.position! - x.now.position!;
  const moving = queries.filter(x => x.now.position != null && x.before.position != null && (x.now.impressions >= 20 || x.before.impressions >= 20));
  const weeks = Array.from({ length: 8 }, (_, i) => ({ at: offset((7 - i) * 7), ...sum(choose(period((8 - i) * 7 - 1, (7 - i) * 7), 'total')) }));
  return { end, now: sum(choose(now, 'total')), before: sum(choose(before, 'total')), yours, up: moving.filter(x => delta(x) > 0).sort((a,b) => delta(b)-delta(a)).slice(0,10), down: moving.filter(x => delta(x) < 0).sort((a,b) => delta(a)-delta(b)).slice(0,10), pages: pages.filter(x => x.now.impressions > 0).sort((a,b) => b.now.clicks-a.now.clicks).slice(0,15), weeks };
}
const number = (n: number | null) => n == null ? '–' : n.toFixed(1);
const change = (now: number | null, before: number | null) => now == null || before == null ? 'No comparison' : now < before ? `↑ up ${number(before-now)}` : now > before ? `↓ down ${number(now-before)}` : 'No change';
export function searchTab(db: DatabaseSync, site: Site): Html {
  const index = db.prepare(`SELECT u.url, i.verdict, i.state, i.last_crawl, i.dropped_at, i.checked_at FROM (SELECT url FROM pages WHERE site_id = ? AND in_sitemap = 1 UNION SELECT ?) u LEFT JOIN index_status i ON i.site_id = ? AND i.url = u.url ORDER BY i.dropped_at DESC, u.url`).all(site.id, site.url, site.id) as any[];
  const dropped = index.filter(x => x.dropped_at && x.verdict !== 'PASS'), not = index.filter(x => x.verdict != null && x.verdict !== 'PASS' && !x.dropped_at);
  const list = (rows: any[]) => h`<ul>${rows.map(x => h`<li>${x.url} · ${x.state || 'Unknown reason'} · Last crawl: ${x.last_crawl ? x.last_crawl.slice(0,10) : 'unknown'}</li>`)}</ul>`;
  const reasons = [...new Set(not.map(x => x.state || 'Unknown reason'))];
  const p = positions(db, site.id);
  const tableRows = (rows: { key: string; now: Sum; before: Sum }[], pages = false) => rows.length ? h`<div class="card"><table><thead><tr><th>Search or page</th><th>Position</th><th>Change</th><th>Clicks</th></tr></thead><tbody>${rows.map(x => h`<tr><td>${pages ? h`<span title="${x.key}">${(() => { try { return new URL(x.key).pathname; } catch { return x.key; } })()}</span>` : x.key}</td><td>${number(x.now.position)}</td><td>${change(x.now.position, x.before.position)}</td><td>${x.now.clicks}</td></tr>`)}</tbody></table></div>` : h`<p class="muted">No data for this period.</p>`;
  const table = (rows: { key: string; now: Sum; before: Sum }[], pages = false) => h`${tableRows(rows.slice(0, 5), pages)}${rows.length > 5 ? h`<details><summary>Show all ${rows.length}</summary>${tableRows(rows.slice(5), pages)}</details>` : ''}`;
  const valid = p?.weeks.filter(x => x.position != null) ?? [], min = Math.min(...valid.map(x => x.position!)), max = Math.max(...valid.map(x => x.position!));
  const chart = valid.length > 1 ? h`<svg viewBox="0 0 400 110" role="img" aria-label="Weekly average position"><polyline fill="none" stroke="currentColor" stroke-width="2" points="${valid.map(x => `${20 + p!.weeks.indexOf(x)*50},${10 + (x.position!-min)/(max-min || 1)*80}`).join(' ')}"/>${valid.map(x => h`<circle cx="${20 + p!.weeks.indexOf(x)*50}" cy="${10 + (x.position!-min)/(max-min || 1)*80}" r="3"><title>${x.at}: ${number(x.position)}</title></circle>`)}</svg><p class="small">Higher on the chart means a better (lower-numbered) position. Weekly periods end on the dates shown in the points.</p>` : h`<p class="muted">Trend appears when two weeks have data.</p>`;
  const google = h`<h2>In Google</h2><div class="card">${!index.some(x => x.checked_at) ? h`<p>First check runs tonight at 04:00 (Mexico City), 150 pages a day.</p>` : h`<p>${index.filter(x => x.verdict === 'PASS').length} indexed · ${index.filter(x => x.verdict != null && x.verdict !== 'PASS').length} not indexed · ${index.filter(x => x.verdict == null).length} not checked yet</p>`}${dropped.length ? h`<h3>Dropped from Google</h3><details open><summary>${dropped.length} pages</summary>${list(dropped)}</details>` : ''}${reasons.map(reason => { const rows = not.filter(x => (x.state || 'Unknown reason') === reason); return h`<details><summary>${reason} (${rows.length})</summary>${list(rows)}</details>`; })}</div>`;
  const positionSection = h`<h2>Positions</h2>${!p ? h`<div class="card empty">No Search Console data yet.</div>` : h`<p>28 days through ${p.end}, compared with the previous 28 days.</p><div class="card"><p>Clicks: ${p.now.clicks} (${p.before.impressions ? `${p.now.clicks-p.before.clicks >= 0 ? '+' : ''}${p.now.clicks-p.before.clicks}` : 'no comparison'}) · Impressions: ${p.now.impressions} (${p.before.impressions ? `${p.now.impressions-p.before.impressions >= 0 ? '+' : ''}${p.now.impressions-p.before.impressions}` : 'no comparison'}) · Average position: ${number(p.now.position)} (${change(p.now.position,p.before.position)})</p><p>Only searches Google reports by name are counted, so totals are lower than in Search Console.</p>${chart}</div><h3>Your keywords</h3>${table(p.yours.filter(x => x.now.impressions || x.before.impressions))}${p.yours.some(x => !x.now.impressions && !x.before.impressions) ? h`<p>Not seen in Google yet: ${p.yours.filter(x => !x.now.impressions && !x.before.impressions).map(x => x.key).join(', ')}</p>` : ''}<h3>Moving up</h3>${table(p.up)}<h3>Moving down</h3>${table(p.down)}<h3>Top pages</h3>${table(p.pages, true)}`}`;
  return dropped.length ? h`${google}${positionSection}` : h`${positionSection}${google}`;
}
