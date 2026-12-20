import { promises as dns } from 'node:dns';
import { isIP } from 'node:net';
import { fetchRaw } from './vendor/claude-seo-ai/fetch.mjs';
import { robotsFromFetch, isAllowed } from './vendor/claude-seo-ai/robots.mjs';
import { discoverSitemaps } from './vendor/claude-seo-ai/sitemaps.mjs';
import { flattenNodes, typesOf } from './vendor/claude-seo-ai/jsonld.mjs';
import { BOTS } from './vendor/claude-seo-ai/bots.mjs';
import { extractPage, type Extract } from './extract.ts';
import { pageRules, siteRules, type Finding } from './rules.ts';
import { sslCheck } from './crawl.ts';
import { RULES } from './catalog.ts';

export function isPublicIp(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) {
    const [a, b] = ip.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)));
  }
  if (kind !== 6 || ip.includes('%')) return false;
  // URL canonicalization expands dotted mapped addresses into hexadecimal groups.
  const canonical = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
  const halves = canonical.split('::');
  const left = halves[0] ? halves[0].split(':') : [], right = halves[1] ? halves[1].split(':') : [];
  const words = [...left, ...Array(halves.length === 2 ? 8 - left.length - right.length : 0).fill('0'), ...right].map(x => parseInt(x, 16));
  if (words.slice(0, 5).every(x => x === 0) && words[5] === 0xffff) return isPublicIp(`${words[6] >> 8}.${words[6] & 255}.${words[7] >> 8}.${words[7] & 255}`);
  if (words.slice(0, 7).every(x => x === 0) && (words[7] === 0 || words[7] === 1)) return false;
  return (words[0] & 0xfe00) !== 0xfc00 && (words[0] & 0xffc0) !== 0xfe80;
}
export async function assertPublicHost(host: string, lookup: (h: string) => Promise<{ address: string }[]> = h => dns.lookup(h, { all: true })): Promise<void> {
  const name = host.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '');
  if (name === 'localhost' || name.endsWith('.localhost') || name.endsWith('.local') || name.endsWith('.internal')) throw new Error('private-host');
  if (isIP(name)) { if (!isPublicIp(name)) throw new Error('private-host'); return; }
  const addresses = await lookup(name);
  if (!addresses.length || addresses.some(a => !isPublicIp(a.address))) throw new Error('private-host');
}
export function normalizeInput(input: string): string {
  try {
    const value = input.trim();
    if (!value || value.length > 200 || /[\x00-\x20\x7f]/.test(value)) throw 0;
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : 'https://' + value);
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || (u.port && !['80', '443'].includes(u.port)) || !u.hostname.includes('.')) throw 0;
    return u.origin + '/';
  } catch { throw new Error('bad-url'); }
}
export async function safeGet(url: string, opts: Record<string, unknown> = {}, lookup?: (h: string) => Promise<{ address: string }[]>, fetcher: typeof fetchRaw = fetchRaw): Promise<any> {
  let u = url, result: any;
  for (let hop = 0; hop < 5; hop++) {
    const target = new URL(u);
    if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password || (target.port && !['80', '443'].includes(target.port))) throw new Error('bad-url');
    // ponytail: DNS is checked before each hop but fetch resolves again (rebinding window); pin the IP with a custom agent if this ever runs on a network with sensitive internal hosts.
    await assertPublicHost(target.hostname, lookup);
    result = await fetcher(u, { ua: 'googlebot', timeoutMs: 10000, retries: 0, maxBytes: 2_000_000, ...opts, follow: false });
    if (!(result.status >= 300 && result.status < 400 && result.headers?.location)) return result;
    u = new URL(result.headers.location, u).href;
  }
  return { ...result, error: 'too many redirects' };
}
export function localFindings(ex: Extract, html: string): Finding[] {
  let business: any;
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (!/\btype\s*=\s*(?:["']application\/ld\+json["']|application\/ld\+json(?=\s|$))/i.test(match[1])) continue;
    try {
      business = flattenNodes(JSON.parse(match[2])).map((x: any) => x.node).find((node: any) => typesOf(node).some((t: string) => /(?:Business|Store|Restaurant|Service)$/.test(t) || ['Organization', 'Dentist', 'Physician', 'Hotel', 'AutoDealer', 'RealEstateAgent'].includes(t)));
      if (business) break;
    } catch { /* Ignore malformed structured data. */ }
  }
  const finding = (rule: string, severity: 'warn' | 'info'): Finding => ({ rule, severity, subject: ex.url, message: RULES[rule].title });
  if (!business) return [finding('local.missing', 'warn')];
  return [!business.address && finding('local.no_address', 'warn'), !business.telephone && finding('local.no_phone', 'warn'), !business.openingHoursSpecification && !business.openingHours && finding('local.no_hours', 'info'), !business.geo && finding('local.no_geo', 'info')].filter(Boolean) as Finding[];
}
export async function freeCheck(url: string, deps: { get?: typeof safeGet; ssl?: (host: string) => Promise<{ daysLeft?: number; error?: string }> } = {}): Promise<{ url: string; host: string; findings: Finding[]; title: string | null; description: string | null }> {
  const get = deps.get ?? safeGet, home = await get(url);
  const origin = new URL(home.final_url || url).origin, host = new URL(origin).hostname;
  if (home.error || home.status === 0) return { url, host, findings: [{ rule: 'fetch.error', severity: 'critical', subject: url, message: `Fetch failed: ${home.error || 'unknown error'}` }], title: null, description: null };
  const ex = extractPage(home), robots = robotsFromFetch(await get(origin + '/robots.txt', { accept: 'text/plain,*/*' }));
  const sm = await discoverSitemaps(origin, robots, get, { maxFiles: 3, maxUrls: 5000 });
  const https = origin.startsWith('https:');
  const ssl = https ? await (deps.ssl ?? sslCheck)(host) : {};
  const blockedAiBots = BOTS.filter((b: any) => ['retrieval', 'user'].includes(b.class) && !isAllowed(robots, b.name, '/').allowed).map((b: any) => b.name);
  const findings = [...pageRules({ ex, inSitemap: true }), ...siteRules({ robotsMode: robots.mode, robotsReason: robots.reason, googleAllowed: isAllowed(robots, 'Googlebot', '/').allowed, blockedAiBots, sitemapFound: sm.found, sslDaysLeft: ssl.daysLeft ?? null, sslError: ssl.error ?? null, domainDaysLeft: null }), ...localFindings(ex, home.body.text)].filter(f => Object.hasOwn(RULES, f.rule));
  return { url, host, findings, title: ex.title, description: ex.meta_description };
}
// ponytail: in-memory, resets on restart; move to the DB if abuse shows up.
const checks = new Map<string, number[]>();
export function allowCheck(ip: string, now = Date.now()): boolean {
  let total = 0;
  for (const [key, times] of checks) { const recent = times.filter(t => t > now - 3600000); if (recent.length) { checks.set(key, recent); total += recent.length; } else checks.delete(key); }
  const own = checks.get(ip) ?? [];
  if (own.length >= 5 || total >= 60) return false;
  own.push(now); checks.set(ip, own); return true;
}
