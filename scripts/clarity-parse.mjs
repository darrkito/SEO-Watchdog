export const lines = (t) => t.split('\n').map((s) => s.trim()).filter(Boolean);
export const block = (t, from, to) => { const i = t.indexOf(from); if (i < 0) return ''; const j = to ? t.indexOf(to, i + from.length) : -1; return t.slice(i + from.length, j < 0 ? undefined : j); };
export const pairs = (t) => { const out = {}, l = lines(t); for (let i = 1; i < l.length; i++) if (/^[\d,]+$/.test(l[i]) && !/^[\d,]+$/.test(l[i - 1])) out[l[i - 1]] = Number(l[i].replace(/,/g, '')); return out; };
const num = (t, re) => { const m = t.match(re); return m ? Number(m[1].replace(/,/g, '')) : null; };
export function panel(t) {
  const events = {}, l = lines(block(t, 'Smart events', 'Funnels'));
  for (let i = 1; i < l.length; i++) { const m = l[i].match(/^([\d,]+) sessions$/); if (m) events[l[i - 1]] = Number(m[1].replace(/,/g, '')); }
  return { sessions: num(t, /Sessions\n([\d,]+)/), botExcluded: num(t, /([\d,]+) bot sessions excluded/), newUsersPct: num(t, /Sessions with new users\n([\d.]+)%/), pagesPerSession: num(t, /Pages per session\n([\d.]+)/), events, topPages: Object.fromEntries(Object.entries(pairs(block(t, 'Sort by: Most popular', 'JavaScript errors'))).slice(0, 8)) };
}
