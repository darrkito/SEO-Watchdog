import type { DatabaseSync } from 'node:sqlite';
import type { Site } from '../db.ts';
import { inspectUrl } from '../gsc.ts';
import { sendAlert } from '../alert.ts';

export async function checkIndex(db: DatabaseSync, site: Site, inspect: typeof inspectUrl = inspectUrl, alert: typeof sendAlert = sendAlert): Promise<string> {
  if (!site.gsc_key || !site.gsc_property) return 'Search Console is not connected';
  const rows = db.prepare(`SELECT u.url, i.verdict FROM (SELECT url FROM pages WHERE site_id = ? AND in_sitemap = 1 UNION SELECT ?) u
    LEFT JOIN index_status i ON i.site_id = ? AND i.url = u.url ORDER BY i.checked_at IS NOT NULL, i.checked_at, u.url LIMIT 150`).all(site.id, site.url, site.id) as { url: string; verdict: string | null }[];
  const put = db.prepare(`INSERT INTO index_status (site_id,url,verdict,state,last_crawl,checked_at,dropped_at) VALUES (?,?,?,?,?,datetime('now'),?)
    ON CONFLICT(site_id,url) DO UPDATE SET verdict=excluded.verdict, state=excluded.state, last_crawl=excluded.last_crawl, checked_at=excluded.checked_at,
    dropped_at=CASE WHEN excluded.verdict = 'PASS' THEN NULL WHEN index_status.verdict = 'PASS' THEN excluded.dropped_at ELSE index_status.dropped_at END`);
  const dropped: string[] = []; let checked = 0, stopped = '';
  for (const row of rows) {
    try {
      const result = await inspect(site.gsc_key, site.gsc_property, row.url);
      const verdict = result.verdict ?? '';
      const drop = row.verdict === 'PASS' && verdict !== 'PASS';
      put.run(site.id, row.url, verdict, result.coverageState ?? '', result.lastCrawlTime ?? null, drop ? new Date().toISOString() : null);
      // Deleted, not 'done': a done row blocks a new task for 28 days if the page drops again, and counts toward the site's daily dispatch cap.
      if (verdict === 'PASS') db.prepare("DELETE FROM opportunities WHERE site_id = ? AND kind = 'deindexed' AND subject = ? AND status = 'open'").run(site.id, row.url);
      checked++; if (drop) dropped.push(row.url);
    } catch (e) {
      const message = String((e as Error).message ?? e);
      if (/\b(429|401|403)\b|Google auth failed/i.test(message)) { stopped = message; break; }
    }
  }
  if (dropped.length) await alert(`Google index: ${site.url} lost ${dropped.length} page(s)\n${dropped.slice(0, 5).join('\n')}${dropped.length > 5 ? `\nand ${dropped.length - 5} more` : ''}`);
  return `Checked ${checked} pages${stopped ? `; stopped: ${stopped}` : ''}`;
}
