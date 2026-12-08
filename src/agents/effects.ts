import type { DatabaseSync } from 'node:sqlite';

type Verdict = 'worse' | 'better' | 'same' | 'measuring' | 'too little data';
export type Effect = { post: string; slug: string; url: string; changes: number; last: string; impressionsPerDay: string; clicksPerDay: string; vsUntouched: number | null; verdict: Verdict };
const verdicts: Verdict[] = ['worse', 'better', 'same', 'measuring', 'too little data'];
const norm = (url: string) => url.replace(/\/$/, '');
const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
const round = (n: number) => Math.round(n * 10) / 10;

export function postEffects(db: DatabaseSync, siteId: number): Effect[] {
  const approvals = db.prepare("SELECT title, payload_json, substr(decided_at, 1, 10) d FROM approvals WHERE site_id = ? AND kind = 'post' AND status = 'published' AND decided_at IS NOT NULL ORDER BY decided_at").all(siteId) as { title: string; payload_json: string; d: string }[];
  const posts = new Map<string, { title: string; first: string; last: string; changes: number; urls: Set<string> }>();
  const changed = new Set<string>(), paths = new Set<string>();
  for (const a of approvals) {
    let p: any; try { p = JSON.parse(a.payload_json); } catch { continue; }
    const urls: string[] = Array.isArray(p.urls) ? p.urls.filter((u: unknown) => typeof u === 'string' && u) : [];
    for (const u of urls) changed.add(norm(u));
    for (const slug of [p.slug, p.enSlug]) if (typeof slug === 'string' && slug) paths.add(`/blog/${slug}`);
    if (typeof p.slug !== 'string' || !p.slug) continue;
    let post = posts.get(p.slug);
    if (!post) { post = { title: a.title, first: '', last: a.d, changes: 0, urls: new Set() }; posts.set(p.slug, post); }
    post.last = a.d; post.changes++; for (const u of urls) post.urls.add(norm(u));
    if (/^(Improve|Update):/.test(a.title)) { if (!post.first) { post.first = a.d; post.title = a.title.replace(/^(Improve|Update):\s*/, ''); } }
  }
  const metrics = db.prepare("SELECT date, page, impressions, clicks FROM metrics WHERE site_id = ? AND source = 'gsc_page'").all(siteId) as { date: string; page: string | null; impressions: number; clicks: number }[];
  const until = metrics.reduce((d, r) => r.date > d ? r.date : d, '');
  const rows: (Effect & { before: number })[] = [];
  for (const [slug, p] of posts) {
    if (!p.first) continue;
    const from = addDays(p.first, -28), beforeEnd = addDays(p.first, -1), afterStart = addDays(p.last, 1);
    const days = until ? Math.max(0, Math.round((Date.parse(until) - Date.parse(p.last)) / 86_400_000)) : 0;
    const control = new Set<string>();
    const pathOf = (u: string) => { try { return norm(new URL(u).pathname); } catch { return norm(u.split(/[?#]/)[0]); } };
    for (const r of metrics) if (r.page && r.date >= from && r.date <= beforeEnd && r.impressions > 0) {
      const u = norm(r.page), path = pathOf(u);
      if (!changed.has(u) && ![...paths].some((p) => path.endsWith(p))) control.add(u);
    }
    let bi = 0, bc = 0, ai = 0, ac = 0, ci = 0, ca = 0;
    for (const r of metrics) {
      if (!r.page) continue;
      const u = norm(r.page), before = r.date >= from && r.date <= beforeEnd, after = r.date >= afterStart && r.date <= until;
      if (p.urls.has(u)) { if (before) { bi += r.impressions; bc += r.clicks; } if (after) { ai += r.impressions; ac += r.clicks; } }
      if (control.has(u)) { if (before) ci += r.impressions; if (after) ca += r.impressions; }
    }
    const ratio = bi && ci && ca && days ? (ai / days / (bi / 28)) / (ca / days / (ci / 28)) : null;
    const verdict: Verdict = days < 28 ? 'measuring' : bi < 50 || ci < 200 || ratio === null ? 'too little data' : ratio >= 1.2 ? 'better' : ratio <= 0.8 ? 'worse' : 'same';
    rows.push({ post: p.title, slug, url: [...p.urls][0] ?? '', changes: p.changes, last: p.last, impressionsPerDay: `${round(bi / 28)} -> ${round(days ? ai / days : 0)}`, clicksPerDay: `${round(bc / 28)} -> ${round(days ? ac / days : 0)}`, vsUntouched: verdict === 'measuring' || verdict === 'too little data' || ratio === null ? null : Math.round(ratio * 100) / 100, verdict, before: bi });
  }
  return rows.sort((a, b) => verdicts.indexOf(a.verdict) - verdicts.indexOf(b.verdict) || b.before - a.before).map(({ before, ...row }) => row);
}

export function effectsSummary(rows: Effect[]) {
  const counts = Object.fromEntries(verdicts.map((v) => [v, rows.filter((r) => r.verdict === v).length])) as Record<Verdict, number>;
  return { counts, worse: rows.filter((r) => r.verdict === 'worse').slice(0, 6), better: rows.filter((r) => r.verdict === 'better').slice(0, 6) };
}
