import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { Site } from '../db.ts';
import { positions } from '../search.ts';
import { sendAlert } from '../alert.ts';

export const grade = (v: number | null, good: number, poor: number, higher = false) => v == null ? 'Not available' : higher ? v >= good ? 'Good' : v >= poor ? 'Needs work' : 'Poor' : v <= good ? 'Good' : v <= poor ? 'Needs work' : 'Poor';
const num = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) ? v : null;
export function parseSpeed(data: any) {
  const a = data?.lighthouseResult?.audits, f = data?.loadingExperience?.metrics;
  const score = num(data?.lighthouseResult?.categories?.performance?.score);
  const cls = num(f?.CUMULATIVE_LAYOUT_SHIFT_SCORE?.percentile);
  return { score: score == null ? null : score * 100, lcp_ms: num(a?.['largest-contentful-paint']?.numericValue), cls: num(a?.['cumulative-layout-shift']?.numericValue), tbt_ms: num(a?.['total-blocking-time']?.numericValue), field_lcp_ms: num(f?.LARGEST_CONTENTFUL_PAINT_MS?.percentile), field_inp_ms: num(f?.INTERACTION_TO_NEXT_PAINT?.percentile), field_cls: cls == null ? null : cls / 100 };
}
export async function fetchSpeed(url: string, key: string) {
  const api = new URL('https://www.googleapis.com/pagespeedonline/v5/runPagespeed');
  api.search = new URLSearchParams({ url, strategy: 'mobile', category: 'performance', key }).toString();
  let response: Response;
  try { response = await fetch(api, { signal: AbortSignal.timeout(120_000) }); } catch { throw new Error('PageSpeed request failed'); }
  if (!response.ok) throw new Error(`PageSpeed HTTP ${response.status}`);
  try { return parseSpeed(await response.json()); } catch { throw new Error('Invalid PageSpeed response'); }
}
export async function checkSpeed(db: DatabaseSync, site: Site, request = fetchSpeed, alert = sendAlert): Promise<string> {
  let key: string;
  try { const path = process.env.PSI_KEY_FILE || join(homedir(), 'blockchains-click-secrets/psi-api-key.txt'); key = readFileSync(path.startsWith('~/') ? join(homedir(), path.slice(2)) : path, 'utf8').trim(); if (!key) throw Error(); } catch { throw new Error('Could not read PageSpeed key'); }
  const home = new URL(site.url); home.searchParams.delete('key');
  if (home.toString().includes(key) || decodeURIComponent(home.toString()).includes(key)) throw new Error('Invalid page URL');
  const urls = [home.toString()];
  for (const p of positions(db, site.id)?.pages ?? []) { try { const u = new URL(p.key, home); u.searchParams.delete('key'); if (u.origin === home.origin && !u.toString().includes(key) && !decodeURIComponent(u.toString()).includes(key) && !urls.includes(u.toString())) urls.push(u.toString()); } catch {} if (urls.length >= 6) break; }
  const previous = db.prepare('SELECT * FROM speed WHERE site_id = ? AND url = ? ORDER BY checked_at DESC, rowid DESC LIMIT 1');
  const put = db.prepare("INSERT INTO speed (site_id,url,score,lcp_ms,cls,tbt_ms,field_lcp_ms,field_inp_ms,field_cls) VALUES (?,?,?,?,?,?,?,?,?)");
  const drops: string[] = []; let count = 0, stopped = false;
  for (const url of urls) {
    try {
      const old = previous.get(site.id, url) as any, v = await request(url, key);
      put.run(site.id, url, v.score, v.lcp_ms, v.cls, v.tbt_ms, v.field_lcp_ms, v.field_inp_ms, v.field_cls); count++;
      if (old && ((old.score != null && v.score != null && old.score - v.score >= 15) || ([['field_lcp_ms',2500,4000],['field_inp_ms',200,500],['field_cls',0.1,0.25]] as const).some(([k,g,p]) => old[k] != null && v[k] != null && grade(old[k],g,p) === 'Good' && grade(v[k],g,p) !== 'Good'))) drops.push(url);
    } catch (e) { if (/\b429\b/.test(String((e as Error)?.message))) { stopped = true; break; } }
  }
  if (drops.length) await alert(`Page speed worsened on ${drops.length} page(s):\n${drops.join('\n')}`);
  return `Checked ${count} pages${stopped ? '; stopped: HTTP 429' : ''}`;
}
