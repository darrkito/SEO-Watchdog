const URL = 'https://status.search.google.com/incidents.json';

export function rankingUpdates(incidents: unknown, now = new Date()): { name: string; began: string; ended: string | null; announced?: true }[] {
  if (!Array.isArray(incidents) || !Number.isFinite(now.getTime())) return [];
  return incidents.flatMap((item) => {
    if (!item || typeof item !== 'object' || item.service_name !== 'Ranking' || typeof item.external_desc !== 'string' || !item.external_desc.trim() || typeof item.begin !== 'string' || !(item.end == null || typeof item.end === 'string')) return [];
    const began = Date.parse(item.begin), ended = item.end == null ? null : Date.parse(item.end), age = now.getTime() - began;
    if (!Number.isFinite(began) || age < 0 || age > 180 * 86_400_000 || (ended !== null && (!Number.isFinite(ended) || ended < began || ended > now.getTime() || now.getTime() - ended > 7 * 86_400_000))) return [];
    const announced = item.end == null && Array.isArray(item.updates) && item.updates.length > 0 && item.updates.every((u: any) => typeof u?.text === 'string' && /^\s*pre-?announced/i.test(u.text));
    return [{ name: item.external_desc, began: item.begin, ended: item.end ?? null, ...(announced ? { announced: true as const } : {}) }];
  });
}

export async function fetchRankingUpdates(fetchImpl = fetch): Promise<ReturnType<typeof rankingUpdates> | null> {
  try {
    const response = await fetchImpl(URL, { headers: { 'User-Agent': 'seo-watchdog' }, signal: AbortSignal.timeout(15_000) });
    if (!response.ok) return null;
    const data: unknown = await response.json();
    return Array.isArray(data) ? rankingUpdates(data) : null;
  } catch { return null; }
}
