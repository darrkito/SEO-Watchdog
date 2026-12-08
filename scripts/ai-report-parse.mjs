const noData = (text) => /no data available|no hay datos|no se han encontrado datos|sin datos/i.test(text);
const es = (s) => { const m = s?.trim().match(/^([\d.,]+)\s*(mil|M)?$/i); if (!m) return null; return Math.round(Number(m[1].replace(/\./g, '').replace(',', '.')) * (m[2]?.toLowerCase() === 'mil' ? 1000 : m[2] ? 1000000 : 1)); };
const en = (s) => s == null ? null : Number(s.replace(/,/g, ''));
export function checkReport(source, url, text, resource) {
  let u; try { u = new URL(url); } catch { throw new Error(`${source === 'gsc' ? 'Google' : 'Bing'} login needed`); }
  if (source === 'gsc' ? u.hostname !== 'search.google.com' || !u.pathname.startsWith('/search-console/performance/search-analytics/ai') : u.hostname !== 'www.bing.com' || !u.pathname.toLowerCase().startsWith('/webmasters/aiperformance')) throw new Error(`${source === 'gsc' ? 'Google' : 'Bing'} login needed`);
  if (/please sign in|sign in to|inicia sesi[oó]n|your session has expired/i.test(text)) throw new Error(`${source === 'gsc' ? 'Google' : 'Bing'} login needed`);
  if (source === 'bing' && u.searchParams.get('siteUrl') !== resource) throw new Error('Bing report site mismatch');
}
export function parseGsc(text) {
  const get = (label) => text.match(new RegExp(label + '\\s*\\n\\s*([\\d.,]+\\s*(?:mil|M)?)', 'i'))?.[1];
  const clicks = es(get('Clics totales')), impressions = es(get('Impresiones totales'));
  const ctrRaw = text.match(/CTR medio\s*\n\s*([\d.,]+)\s*%/i)?.[1], ctr = ctrRaw == null ? null : Number(ctrRaw.replace(',', '.'));
  if (clicks == null || impressions == null || ctr == null) { if (noData(text)) return { source: 'gsc_ai', clicks: 0, impressions: 0, ctr: 0, pages: [] }; throw new Error('report did not load'); }
  const pages = []; for (const line of text.split('\n')) { const m = line.trim().match(/^(https?:\/\/[^\s]+)\s*\t\s*([\d.,]+\s*(?:mil|M)?)\s*\t\s*([\d.,]+\s*(?:mil|M)?)\s*$/i); if (m) pages.push({ page: m[1], clicks: es(m[2]), impressions: es(m[3]) }); }
  const pager = text.match(/\b[\d.,]+\s*[-–]\s*([\d.,]+)\s+de\s+([\d.,]+)/i);
  const end = pager && Number(pager[1].replace(/[.,]/g, ''));
  const partial = pager ? end < Number(pager[2].replace(/[.,]/g, '')) || pages.length < end : pages.length > 0;
  return { source: 'gsc_ai', clicks, impressions, ctr, pages, partial };
}
export function parseBing(text) {
  const raw = text.match(/Total Citations[^\d]{0,20}([\d,]+(?:\.\d+)?)/i)?.[1], citations = en(raw);
  if (citations == null) { if (noData(text)) return { source: 'bing_ai', citations: 0, pages: [] }; throw new Error('report did not load'); }
  const section = text.slice(Math.max(0, text.indexOf('List By'))), pages = [];
  const re = /(https?:\/\/[^\s]+)[^\d]{0,40}([\d,]+)/g; let m; while ((m = re.exec(section))) pages.push({ page: m[1], citations: en(m[2]) });
  return { source: 'bing_ai', citations, pages };
}
