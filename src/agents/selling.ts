import type { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { DATA_DIR, type Site } from '../db.ts';

const key = (url: string, base: string) => { try { const u = new URL(url, base); const b = new URL(base); return u.hostname.replace(/^www\./, '') === b.hostname.replace(/^www\./, '') ? (u.pathname.replace(/\/$/, '') || '/') : u.href; } catch { return url; } };
export function missingFacts(html: string | null, types: string[]): string[] | null {
  if (html == null) return null;
  const text = html.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>|<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ');
  return [
    ['price', /(?:[$€£]|\b(?:MXN|USD|EUR)\b)\s*\d|\d[\d.,]*\s*(?:MXN|USD|EUR|pesos|dollars|euros)\b/i.test(text)],
    ['delivery time', /\b\d+\s*(?:-|a|to)?\s*\d*\s*(?:d[ií]as?|semanas?|horas?|days?|weeks?|hours?)\b/i.test(text)],
    ['reviews', /reseñas|resenas|opiniones|testimonios|reviews|testimonials/i.test(text) || types.some((t) => /^(Review|AggregateRating)$/i.test(t))],
    ['how to order', /how to (?:order|book|quote)|c[oó]mo (?:pedir|comprar|cotizar|funciona)|cotiza|add to cart|agregar al carrito|whatsapp/i.test(text)],
  ].filter(([, found]) => !found).map(([name]) => name as string);
}
export function sellingPages(db: DatabaseSync, site: Site, dataDir = DATA_DIR) {
  const run = db.prepare("SELECT id FROM runs WHERE site_id = ? AND status = 'ok' ORDER BY id DESC LIMIT 1").get(site.id) as { id: number } | undefined;
  const snapshots = run ? db.prepare('SELECT p.url, p.in_sitemap, s.status, s.html_hash, s.extract_json FROM snapshots s JOIN pages p ON p.id = s.page_id WHERE s.run_id = ?').all(run.id) as { url: string; in_sitemap: number; status: number; html_hash: string | null; extract_json: string }[] : [];
  const crawled = snapshots.map((r) => ({ ...r, ex: JSON.parse(r.extract_json) }));
  const metrics = db.prepare("SELECT page, SUM(clicks) clicks FROM metrics WHERE site_id = ? AND source = 'gsc_page' AND date >= date('now', '-28 days') AND date <= date('now') GROUP BY page").all(site.id) as { page: string; clicks: number }[];
  const report = db.prepare("SELECT data_json FROM ai_reports WHERE site_id = ? AND source = 'gsc_ai' ORDER BY date DESC LIMIT 1").get(site.id) as { data_json: string } | undefined;
  const aiReport = report ? JSON.parse(report.data_json) as { pages: { page: string; clicks: number; impressions: number }[]; partial?: boolean } : null;
  const ai = aiReport?.pages ?? null;
  const clarity = db.prepare('SELECT leads, data_json FROM ai_traffic WHERE site_id = ? AND days = 30 ORDER BY date DESC LIMIT 1').get(site.id) as { leads: number | null; data_json: string } | undefined;
  const chat = clarity ? JSON.parse(clarity.data_json).chatgpt?.topPages ?? {} : {};
  const inbound = new Map<string, number>(), contentInbound = new Map<string, number>(), unknownContent = new Map<string, number>();
  let unknownCount = 0;
  for (const p of crawled) {
    const source = key(p.url, site.url);
    const count = (links: string[], map: Map<string, number>) => { for (const target of new Set(links.map((u) => key(u, p.url)))) if (target !== source) map.set(target, (map.get(target) ?? 0) + 1); };
    count(p.ex.links ?? [], inbound);
    if (Array.isArray(p.ex.content_links)) count(p.ex.content_links, contentInbound);
    else { unknownCount++; unknownContent.set(source, (unknownContent.get(source) ?? 0) + 1); }
  }
  const metricIndex = new Map<string, number>();
  for (const m of metrics) { const k = key(m.page, site.url); metricIndex.set(k, (metricIndex.get(k) ?? 0) + m.clicks); }
  const aiIndex = new Map<string, { clicks: number; impressions: number }>();
  for (const a of ai ?? []) { const k = key(a.page, site.url); if (!aiIndex.has(k)) aiIndex.set(k, a); }
  const chatIndex = new Map<string, number>();
  for (const [page, value] of Object.entries(chat)) { const k = key(page, site.url); if (!chatIndex.has(k)) chatIndex.set(k, value as number); }
  const rows = crawled.filter((r) => r.status === 200 && r.in_sitemap && r.ex.is_html !== false && !r.ex.noindex && (!r.ex.canonical || key(r.ex.canonical, r.url) === key(r.ex.final_url ?? r.url, r.url)) && !/\/(?:blog|privacy|privacidad|terms|terminos|términos|aviso-de-privacidad|returns|devoluciones)(?:\/|$)|\/nft\/[^/]+/i.test(new URL(r.url).pathname)).map((r) => {
    const k = key(r.url, site.url), contentKnown = unknownCount === (unknownContent.get(k) ?? 0);
    let html: string | null = null; try { if (r.html_hash && /^[a-f\d]+$/i.test(r.html_hash)) html = gunzipSync(readFileSync(join(dataDir, 'html', `${r.html_hash}.gz`))).toString(); } catch { /* archive unavailable */ }
    const a = aiIndex.get(k);
    return { page: r.url, clicks: metricIndex.get(k) ?? 0, aiClicks: a?.clicks ?? (ai && !aiReport?.partial ? 0 : null), aiImpressions: a?.impressions ?? (ai && !aiReport?.partial ? 0 : null), chatgpt: chatIndex.get(k) ?? null, links: inbound.get(k) ?? 0, contentLinks: contentKnown ? contentInbound.get(k) ?? 0 : null, missing: missingFacts(html, r.ex.jsonld_types ?? []) };
  }).sort((a, b) => b.clicks + (b.aiClicks ?? 0) - a.clicks - (a.aiClicks ?? 0));
  return { rows, whatsapp: clarity?.leads ?? null };
}
