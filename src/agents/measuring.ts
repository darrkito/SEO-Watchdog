import type { DatabaseSync } from 'node:sqlite';

export function measuring(db: DatabaseSync, siteId: number, exceptApprovalId?: number): Map<string, { changed: string; until: string }> {
  const rows = db.prepare("SELECT json_extract(payload_json, '$.slug') slug, COALESCE(decided_at, created_at) changed FROM approvals WHERE site_id = ? AND kind = 'post' AND status IN ('published', 'approved') AND id != ? AND datetime(COALESCE(decided_at, created_at)) >= datetime('now', '-42 days') ORDER BY datetime(COALESCE(decided_at, created_at)) DESC").all(siteId, exceptApprovalId ?? -1) as { slug: string | null; changed: string }[];
  const out = new Map<string, { changed: string; until: string }>();
  for (const r of rows) if (r.slug && !out.has(r.slug)) { const date = new Date(r.changed.replace(' ', 'T') + (r.changed.includes('T') ? '' : 'Z')); out.set(r.slug, { changed: date.toISOString().slice(0, 10), until: new Date(date.getTime() + 42 * 86_400_000).toISOString().slice(0, 10) }); }
  return out;
}


export function changedRecently(text: string, today: string, days = 42): string | null {
  const dates = text.split(/\r?\n/).filter(line => /\b(modifiedAt|dateModified|updatedDate|updated|lastmod|publishedAt|datePublished|pubDate|date)\b/i.test(line)).flatMap(line => line.match(/\b\d{4}-\d{2}-\d{2}\b/g) ?? []).filter(date => date <= today && Number.isFinite(Date.parse(date + 'T00:00:00Z'))).sort();
  const latest = dates.at(-1); if (!latest) return null;
  const until = new Date(Date.parse(latest + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
  return until > today ? until : null;
}
