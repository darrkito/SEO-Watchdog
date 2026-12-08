import type { DatabaseSync } from 'node:sqlite';
import type { Site } from '../db.ts';
import { segmentOf, type Segment } from './audience.ts';
import { measuring } from './measuring.ts';

export type BlogAction = 'measuring' | 'winner' | 'competes' | 'retitle' | 'improve' | 'invisible' | 'leave';
export type BlogRow = { segment: Segment; url: string; slug: string; title: string; action: BlogAction; reasons: string[]; words: number; impressions: number; clicks: number; position: number; topQuery: string | null; rivals: string[] };
const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
const norm = (url: string) => url.replace(/\/$/, '');

/** Canonical posts and their crawled and published language twins. */
export function blogTwins(db: DatabaseSync, site: Site): { url: string; slug: string; ex: any; urls: Set<string> }[] {
  const run = (db.prepare("SELECT id FROM runs WHERE site_id = ? AND status = 'ok' ORDER BY id DESC LIMIT 1").get(site.id) as { id: number } | undefined)?.id;
  if (!run) return [];
  const rows = db.prepare('SELECT p.url, s.extract_json FROM snapshots s JOIN pages p ON p.id = s.page_id WHERE s.run_id = ? AND s.status = 200').all(run) as { url: string; extract_json: string }[];
  const approvals = db.prepare("SELECT payload_json FROM approvals WHERE site_id = ? AND kind = 'post' AND status = 'published'").all(site.id) as { payload_json: string }[];
  return rows.flatMap((r) => {
    const m = new URL(r.url).pathname.match(/^\/blog\/([^/]+)\/?$/); if (!m) return [];
    const ex = JSON.parse(r.extract_json), urls = new Set<string>([norm(r.url)]);
    for (const h of ex.hreflang ?? []) if (h.href) urls.add(norm(new URL(h.href, r.url).href));
    for (const a of approvals) { const p = JSON.parse(a.payload_json); if (p.slug === m[1] && Array.isArray(p.urls)) for (const u of p.urls) if (typeof u === 'string') urls.add(norm(new URL(u, r.url).href)); }
    return [{ url: r.url, slug: m[1], ex, urls }];
  });
}

export function blogScores(db: DatabaseSync, site: Site, ignoreMeasuring = false): BlogRow[] {
  const posts = blogTwins(db, site), host = new URL(site.url).hostname.replace(/^www\./, ''), recent = measuring(db, site.id);
  const hasGsc = !!db.prepare("SELECT 1 FROM metrics WHERE site_id = ? AND source = 'gsc_page' LIMIT 1").get(site.id);
  const metrics = db.prepare("SELECT source, page, query, impressions, clicks, position, date FROM metrics WHERE site_id = ? AND source IN ('gsc', 'gsc_page') AND date >= ?").all(site.id, day(90)) as { source: string; page: string; query: string; impressions: number; clicks: number; position: number; date: string }[];
  const newPosts = new Set((db.prepare("SELECT json_extract(payload_json, '$.slug') slug FROM approvals WHERE site_id = ? AND kind = 'post' AND status = 'published' AND title LIKE 'New post:%' AND datetime(COALESCE(decided_at, created_at)) >= datetime('now', '-60 days')").all(site.id) as { slug: string }[]).map((r) => r.slug));
  const queries = posts.map((p) => { const q = new Map<string, number>(); for (const m of metrics) if (m.source === 'gsc' && m.date >= day(28) && m.page && p.urls.has(norm(m.page)) && m.query) { const key = m.query.toLowerCase(); q.set(key, (q.get(key) ?? 0) + m.impressions); } return q; });
  const out = posts.map((p, i): BlogRow => {
    const ms = metrics.filter((m) => m.page && p.urls.has(norm(m.page))), pages = ms.filter((m) => m.source === 'gsc_page' && m.date >= day(28));
    const impressions = pages.reduce((n, m) => n + m.impressions, 0), clicks = pages.reduce((n, m) => n + m.clicks, 0), position = impressions ? pages.reduce((n, m) => n + m.position * m.impressions, 0) / impressions : 0;
    const top = new Map<string, number>(); for (const m of ms) if (m.source === 'gsc' && m.query) top.set(m.query, (top.get(m.query) ?? 0) + m.impressions);
    const rivals = posts.filter((other, j) => j !== i && other.slug !== p.slug && [...queries[i]].some(([q, n]) => n >= 10 && (queries[j].get(q) ?? 0) >= 10)).map((x) => x.slug);
    const action: BlogAction = !hasGsc ? 'leave' : !ignoreMeasuring && recent.has(p.slug) ? 'measuring' : clicks >= 3 || (impressions >= 20 && position <= 5) ? 'winner' : rivals.length ? 'competes' : impressions >= 100 && position <= 10 && clicks / impressions < .01 ? 'retitle' : impressions >= 20 && position > 10 && position <= 20 ? 'improve' : impressions < 10 && !newPosts.has(p.slug) ? 'invisible' : 'leave';
    const pos = position.toFixed(1), reasons: string[] = !hasGsc ? ['sin datos de Search Console'] : action === 'retitle' ? [`${impressions} impresiones en 28 días en posición ${pos} y casi sin clics: cambia solo title y meta description`] : action === 'improve' ? [`página 2 (posición ${pos}, ${impressions} impresiones): agrega la información que falta y enlaces internos`] : action === 'winner' ? [`${clicks} clics y ${impressions} impresiones en posición ${pos} en 28 días: deja la página como está`] : action === 'competes' ? [`consultas compartidas con al menos 10 impresiones en 28 días: revisa ${rivals.join(', ')}`] : action === 'invisible' ? [`${impressions} impresiones en 28 días: revisa si merece atención`] : action === 'measuring' ? ['cambio reciente: espera a medir su efecto'] : [`${impressions} impresiones y ${clicks} clics en 28 días: deja la página como está`];
    if (action === 'retitle' || action === 'improve') {
      const ex = p.ex, tl = (ex.title ?? '').length, dl = (ex.meta_description ?? '').length;
      if (action === 'improve' && !(ex.jsonld_types ?? []).some((t: string) => /^(BlogPosting|Article)$/.test(t))) reasons.push('sin schema BlogPosting');
      if (tl < 30 || tl > 65) reasons.push(`title de ${tl} caracteres (ideal 30 a 65)`);
      if (dl < 110 || dl > 160) reasons.push(`meta description de ${dl} caracteres (ideal 110 a 160)`);
      if (action === 'improve') { if ((ex.h1 ?? []).length !== 1) reasons.push(`${(ex.h1 ?? []).length} H1 (debe haber 1)`); const internal = (ex.links ?? []).filter((l: string) => { try { return new URL(l).hostname.replace(/^www\./, '') === host; } catch { return false; } }).length; if (internal < 8) reasons.push(`solo ${internal} enlaces internos`); }
    }
    return { segment: segmentOf(`${p.slug.replace(/-/g, ' ')} ${p.ex.h1?.[0] ?? ''}`), url: p.url, slug: p.slug, title: p.ex.h1?.[0] ?? p.ex.title ?? p.slug, action, reasons, words: p.ex.word_count, impressions, clicks, position: Math.round(position * 10) / 10, topQuery: [...top].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null, rivals: action === 'competes' ? rivals : [] };
  });
  const order: BlogAction[] = ['retitle', 'improve', 'competes', 'invisible', 'measuring', 'winner', 'leave'];
  return out.sort((a, b) => order.indexOf(a.action) - order.indexOf(b.action) || (['retitle', 'improve'].includes(a.action) ? b.impressions - a.impressions : 0));
}
