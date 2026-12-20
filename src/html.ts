// HTML building blocks. Everything interpolated is escaped unless wrapped in raw(): crawled pages are untrusted.

export type Html = { __html: string };
export const raw = (s: string): Html => ({ __html: s });
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const part = (v: unknown): string =>
  v == null || v === false ? '' : Array.isArray(v) ? v.map(part).join('') : typeof v === 'object' && '__html' in (v as object) ? (v as Html).__html : esc(v);
export const h = (s: TemplateStringsArray, ...v: unknown[]): Html => raw(s.reduce((a, str, i) => a + str + (i < v.length ? part(v[i]) : ''), ''));

/** Only http(s) URLs become links; anything else renders as text. */
export const safeHref = (u: string) => (/^https?:\/\//i.test(u) ? u : '#');
export const pathOf = (u: string) => { try { const x = new URL(u); return x.pathname + x.search || '/'; } catch { return u; } };

export function ago(sqlTime: string | null): string {
  if (!sqlTime) return 'never';
  const s = (Date.now() - Date.parse(sqlTime.replace(' ', 'T') + 'Z')) / 1000;
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} days ago`;
}

export type Sev = 'critical' | 'warn' | 'info' | 'good';
const SEV_LABEL: Record<Sev, string> = { critical: 'Fix now', warn: 'Improve', info: 'Note', good: 'Healthy' };
const SEV_ICON: Record<Sev, string> = {
  critical: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5 15 14H1z" fill="currentColor"/><path d="M8 6v3.5M8 11.6v.1" stroke="var(--surface)" stroke-width="1.6" stroke-linecap="round"/></svg>',
  warn: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="currentColor"/><path d="M8 4.6v4M8 11v.1" stroke="var(--surface)" stroke-width="1.6" stroke-linecap="round"/></svg>',
  info: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 7.2v4M8 4.8v.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  good: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="currentColor"/><path d="m5 8.2 2 2 4-4.2" fill="none" stroke="var(--surface)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};
/** Status is never color alone: icon + word. */
export const chip = (sev: Sev, label = SEV_LABEL[sev]) => h`<span class="chip ${sev}">${raw(SEV_ICON[sev])}${label}</span>`;

/** Open issues over time: two status series, direct-labelled at the last point, native tooltip per run. */
export function trendChart(points: { at: string; critical: number; warn: number }[]): Html {
  if (points.length < 2) return h`<p class="muted small">The trend appears after the second check.</p>`;
  const max = Math.max(1, ...points.flatMap((p) => [p.critical, p.warn]));
  // Even top value so the midline tick is a whole number of issues.
  const nice = max <= 4 ? 4 : max <= 10 ? max + (max % 2) : Math.ceil(max / 10) * 10;
  const series = [
    { key: 'critical' as const, label: 'Fix now', color: 'var(--s-crit)' },
    { key: 'warn' as const, label: 'Improve', color: 'var(--s-warn)' },
  ];
  const day = (s: string) => new Date(s.replace(' ', 'T') + 'Z').toLocaleString('en', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const ticks = [0, nice / 2, nice];
  const last = points.length - 1;
  // Drawn at two native widths (CSS shows one) so text renders at true size on desktop and phone.
  const render = (W: number, H: number, cls: string) => {
    const L = 34, R = 104, T = 12, B = 26;
    const x = (i: number) => L + (i * (W - L - R)) / last;
    const y = (v: number) => T + (H - T - B) * (1 - v / nice);
    let ya = y(points[last].critical), yb = y(points[last].warn);
    if (Math.abs(ya - yb) < 16) { const mid = (ya + yb) / 2; [ya, yb] = ya <= yb ? [mid - 8, mid + 8] : [mid + 8, mid - 8]; }
    const labelY = { critical: ya, warn: yb };
    const w = (W - L - R) / last;
    return `<svg class="trend ${cls}" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Open issues over the last ${points.length} checks">
    ${ticks.map((t) => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" class="grid"/><text x="${L - 8}" y="${y(t) + 4}" class="tick" text-anchor="end">${t}</text>`).join('')}
    <line x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}" class="axis"/>
    <text x="${L}" y="${H - 6}" class="tick">${esc(day(points[0].at))}</text>
    <text x="${W - R}" y="${H - 6}" class="tick" text-anchor="end">${esc(day(points[last].at))}</text>
    ${series.map((s) => `<polyline fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${points.map((p, i) => `${x(i)},${y(p[s.key])}`).join(' ')}"/>
      ${points.map((p, i) => `<circle cx="${x(i)}" cy="${y(p[s.key])}" r="4" fill="${s.color}" stroke="var(--surface)" stroke-width="2"/>`).join('')}
      <text x="${x(last) + 10}" y="${labelY[s.key] + 4}" class="dlabel">${points[last][s.key]} ${s.label}</text>`).join('')}
    ${points.map((p, i) => `<rect x="${x(i) - w / 2}" y="${T}" width="${w}" height="${H - T - B}" class="hit"><title>${esc(day(p.at))}: ${p.critical} to fix now, ${p.warn} to improve</title></rect>`).join('')}
  </svg>`;
  };
  const svg = render(1000, 200, 'wide') + render(358, 170, 'narrow');
  return h`<figure class="chart">
    <figcaption><span class="legend"><i style="background:var(--s-crit)"></i>Fix now</span><span class="legend"><i style="background:var(--s-warn)"></i>Improve</span></figcaption>
    ${raw(svg)}
    <details class="small"><summary>Show as table</summary><table><thead><tr><th>Check</th><th>Fix now</th><th>Improve</th></tr></thead><tbody>
      ${points.map((p) => h`<tr><td>${day(p.at)}</td><td class="num">${p.critical}</td><td class="num">${p.warn}</td></tr>`)}
    </tbody></table></details>
  </figure>`;
}

export function layout(title: string, body: Html, opts: { refresh?: number; client?: boolean; lang?: string } = {}): string {
  const nav = [['/', 'Today', 'M3 10 12 3l9 7v10h-6v-6H9v6H3z'], ['/sites', 'Sites', 'M3 5h18v14H3z M3 9h18'], ['/approve', 'Approve', 'M4 12l5 5L20 6'], ['/company', 'Team', 'M16 11a3 3 0 1 0-3-3 M8 11a3 3 0 1 0-3-3 M2 20c0-3 3-5 6-5s6 2 6 5 M14 15c3 0 8 1 8 5'], ['/activity', 'Activity', 'M3 12h4l3-7 4 14 3-7h4'], ['/settings', 'Settings', 'M12 3v3m0 12v3M3 12h3m12 0h3M6 6l2 2m8 8 2 2M18 6l-2 2M8 16l-2 2 M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0']];
  return `<!doctype html><html lang="${esc(opts.lang ?? 'en')}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)} · SEO Watchdog</title><meta name="theme-color" content="#151b2b"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="default"><meta name="apple-mobile-web-app-title" content="Watchdog"><link rel="manifest" href="/manifest.webmanifest"><link rel="icon" href="/assets/icon-192.png"><link rel="apple-touch-icon" href="/assets/apple-touch-icon.png">
<style>${CSS}${SHELL_CSS}</style></head><body${opts.client ? ' class="client"' : ''}>
<header class="top"><a href="${opts.client ? '#' : '/'}" class="brand">${opts.client ? 'Watchdog' : 'SEO <span class="brand-pill">Watchdog</span>'}</a><!--PREVIEW--></header>
${opts.client ? '' : `<nav class="app-nav" aria-label="Main navigation">${nav.map(([url, label, icon]) => `<a href="${url}" data-place="${url}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icon}"/></svg><span>${label}</span>${url === '/approve' ? '<!--BADGE-->' : ''}</a>`).join('')}</nav>`}
<main${opts.refresh ? ` data-refresh="${Number(opts.refresh)}"` : ''}>${body.__html}</main>
<script>${SCRIPT}${opts.refresh ? POLL : ''}</script></body></html>`;
}

const SCRIPT = `
function labelTables(root=document){root.querySelectorAll('table').forEach(t=>{const heads=[...t.querySelectorAll('thead th')].map(x=>x.textContent.trim());t.querySelectorAll('tbody tr').forEach(r=>[...r.cells].forEach((c,i)=>{c.dataset.label=i?heads[i]||'':'';if(!c.dataset.wrapped){c.toggleAttribute('data-empty',!c.textContent.trim()&&!c.children.length);const cell=document.createElement('div');cell.className='cell';cell.append(...c.childNodes);c.append(cell);c.dataset.wrapped='true'}}))})}
labelTables();
if(location.pathname.startsWith('/site/') && ['#blogs','#topics','#selling'].includes(location.hash) && (!new URLSearchParams(location.search).has('tab') || location.hash==='#selling' && new URLSearchParams(location.search).get('tab')!=='overview')){const u=new URL(location.href);u.searchParams.set('tab',location.hash==='#selling'?'overview':'content');location.replace(u.href)}
document.querySelector('.tabs .on')?.scrollIntoView({block:'nearest',inline:'nearest'});
const path=location.pathname, place=path.startsWith('/site/')||/^\\/agents\\/[a-z]+$/.test(path)?'/sites':['/sites','/approve','/company','/activity','/settings'].includes(path)?path:'/';
document.querySelectorAll('.app-nav a').forEach(a=>{if(a.dataset.place===place)a.setAttribute('aria-current','page')});
const params=new URLSearchParams(location.search), flash=params.get('err')||params.get('ok')||params.get('msg');
if(flash){const banner=[...document.querySelectorAll('main .banner')].find(b=>b.textContent.includes(flash));if(banner){banner.classList.add('toast');banner.setAttribute('role','status');const close=document.createElement('button');close.type='button';close.className='toast-close';close.setAttribute('aria-label','Dismiss');close.textContent='×';close.onclick=()=>banner.remove();banner.append(close);if(!params.has('err'))setTimeout(()=>banner.remove(),5000)}['ok','err','msg'].forEach(k=>params.delete(k));history.replaceState(null,'',location.pathname+(params.size?'?'+params:'')+location.hash)}
`;
const POLL = `
let timer; function schedule(){const main=document.querySelector('main'), seconds=Number(main.dataset.refresh);if(!seconds)return;timer=setTimeout(async()=>{const fields=[...main.querySelectorAll('input,textarea,select')];const dirty=fields.some(f=>f.type==='checkbox'||f.type==='radio'?f.checked!==f.defaultChecked:f.tagName==='SELECT'?[...f.options].some((o,i)=>o.selected!==(o.defaultSelected||(!f.multiple&&![...f.options].some(x=>x.defaultSelected)&&i===0))):f.value!==f.defaultValue);if(main.contains(document.activeElement)&&document.activeElement.matches('input,textarea,select,button')||dirty||document.querySelector('dialog[open]')){schedule();return}try{const response=await fetch(location.href,{headers:{'X-Requested-With':'poll'}});if(response.ok){const doc=new DOMParser().parseFromString(await response.text(),'text/html'), next=doc.querySelector('main');if(next){const open=[...main.querySelectorAll('details')].map(d=>d.open), y=scrollY;main.replaceWith(next);next.querySelectorAll('details').forEach((d,i)=>{if(open[i]!==undefined)d.open=open[i]});labelTables(next);scrollTo(scrollX,y)}}}catch{}schedule()},seconds*1000)}schedule();
`;

const CSS = `
:root{color-scheme:light;--page:#f7f2e7;--surface:#fffdf7;--ink:#10261b;--ink-2:#3d5245;--muted:#5f6f64;--line:#e6e0d1;--line-2:#10261b;--frame:#10261b;--accent:#1f6b3a;--highlight:#f4d27a;--critical:#b91c1c;--critical-wash:#fde2e2;--warning:#d97706;--warning-ink:#a16207;--warning-wash:#fdf1d6;--good:#1f7a3a;--good-ink:#1f7a3a;--good-wash:#dff3e3;--ring:rgba(16,38,27,.12);--r:12px;--s-crit:#b91c1c;--s-warn:#d97706}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){color-scheme:dark;--page:#0f1712;--surface:#16211a;--ink:#f3eedf;--ink-2:#c9cdbf;--muted:#a3ab9f;--line:#2a3a30;--line-2:#c9cdbf;--frame:#c9cdbf;--accent:#7cc496;--highlight:#f4d27a;--critical:#f08a8a;--critical-wash:#3a1d1d;--warning:#f4b740;--warning-ink:#f4d27a;--warning-wash:#3a2e14;--good:#7cc496;--good-ink:#7cc496;--good-wash:#14301a;--ring:rgba(243,238,223,.12);--s-crit:#f08a8a;--s-warn:#f4b740}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--page);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
a:focus-visible,button:focus-visible,summary:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible{outline:3px solid var(--highlight);outline-offset:2px;border-radius:4px}
.top{border-bottom:2px solid var(--frame);background:var(--surface);display:flex;align-items:center;justify-content:space-between;height:var(--header-height)}
.brand{display:flex;align-items:center;gap:8px;padding:14px 16px;font-weight:650;color:var(--ink)}
.brand-pill{background:var(--highlight);color:#10261b;padding:0 6px;border-radius:4px}.brand svg{width:20px;height:20px}
main{max-width:1080px;margin:0 auto;padding:24px 16px 64px}
h1,h2,h3,.brand,.headline{font-family:ui-serif,Georgia,"Times New Roman",serif;font-weight:700;letter-spacing:-.01em}
h1{font-size:26px;line-height:1.25;margin:0 0 4px;letter-spacing:-.01em}h2{font-size:17px;margin:32px 0 12px}h3{font-size:15px;margin:0}
p{margin:0 0 8px}.muted{color:var(--muted)}.small{font-size:13px}.num{font-variant-numeric:tabular-nums;text-align:right}
.card,.site-card,.speed-card,.issue,.banner,.verdict{background:var(--surface);border:2px solid var(--frame);border-radius:12px;box-shadow:none}.card{padding:16px}
.grid-sites{display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(300px,1fr))}
.site-card{display:flex;flex-direction:column;gap:10px;color:inherit}.site-card:hover{border-color:var(--line-2);text-decoration:none}
.site-card .host{font-weight:650;font-size:16px;overflow-wrap:anywhere}
.verdict{font-size:15px;color:var(--ink)}
.chip{display:inline-flex;align-items:center;gap:5px;font-size:12.5px;font-weight:700;padding:2px 8px 2px 6px;border:1.5px solid currentColor;border-radius:99px;color:var(--ink-2);background:var(--surface);white-space:nowrap}
.chip svg{width:14px;height:14px}
.chip.critical{color:var(--critical);background:var(--critical-wash)}.chip.warn{color:var(--warning-ink);background:var(--warning-wash)}
.chip.good{color:var(--good-ink);background:var(--good-wash)}.chip.info{color:var(--ink-2);background:var(--surface)}
.counts{display:flex;flex-wrap:wrap;gap:6px}
.hero{display:flex;flex-direction:column;gap:6px;margin-bottom:8px}
.headline{font-size:20px;line-height:1.35;font-weight:700;margin:12px 0 4px}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin:16px 0}
.speed-card{margin-bottom:16px}.stat .v{font-size:24px;font-weight:650;line-height:1.2}.stat .k{color:var(--muted);font-size:13px}
.issue{padding:0;overflow:hidden}.issue+.issue{margin-top:10px}
.issue summary{list-style:none;cursor:pointer;padding:14px 16px;display:grid;grid-template-columns:auto 1fr auto;gap:12px;align-items:start}
.issue summary::-webkit-details-marker{display:none}
.issue .count{font-variant-numeric:tabular-nums;color:var(--ink-2);font-size:13px;white-space:nowrap;padding-top:2px}
.issue .why{color:var(--ink-2);font-size:14px;margin-top:2px}
.issue .body{border-top:1px solid var(--line);padding:12px 16px 14px}
.fix{background:var(--page);border-radius:8px;padding:10px 12px;margin-bottom:10px;font-size:14px}.fix b{font-weight:650}
ul.urls{list-style:none;padding:0;margin:0;font-size:13.5px}ul.urls li{display:flex;justify-content:space-between;gap:12px;padding:6px 0;border-top:1px solid var(--line)}
ul.urls li:first-child{border-top:0}ul.urls .u{overflow-wrap:anywhere}ul.urls .m{color:var(--muted)}
.area{font-size:12px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
.checks{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}
.check{display:flex;gap:10px;align-items:flex-start}.check .t{font-weight:600;font-size:14px}.check .d{font-size:13px;color:var(--ink-2)}
.changes{list-style:none;padding:0;margin:0}.changes li{display:grid;grid-template-columns:18px 1fr;gap:10px;padding:10px 0;border-top:1px solid var(--line)}
.changes li:first-child{border-top:0}.changes .dot{width:10px;height:10px;border-radius:50%;margin-top:6px}
.dot.good{color:var(--good-ink);background:var(--good-wash);border:1.5px solid currentColor;border-radius:99px;font-weight:700}.dot.bad{background:var(--critical)}.dot.neutral{background:var(--line-2)}
.ba{font-size:13px;color:var(--ink-2);overflow-wrap:anywhere;margin-top:2px}.ba del{color:var(--muted)}.ba ins{text-decoration:none;color:var(--ink)}
.banner{border-radius:var(--r);padding:12px 16px;margin:12px 0;font-size:14px}.banner.warn,.banner.info{background:var(--surface)}
.btn{font:inherit;font-size:14px;font-weight:700;border-radius:8px;padding:8px 14px;border:2px solid var(--frame);background:var(--surface);color:var(--ink);cursor:pointer}
.btn.primary{background:var(--ink);color:var(--page);border-color:var(--ink)}.btn:hover{box-shadow:3px 3px 0 var(--frame)}.btn:active{box-shadow:none;transform:translate(1px,1px)}
.btn:disabled{opacity:.55;cursor:default}
.row{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between}
form.add{display:grid;grid-template-columns:2fr 1fr auto;gap:8px;align-items:end}
form.add label{display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--ink-2)}
input,select,textarea{font:inherit;font-size:14px;padding:8px 10px;border:2px solid var(--frame);border-radius:8px;background:var(--surface);color:var(--ink);min-width:0}input,select{min-height:44px}
@media (max-width:700px){form.add{grid-template-columns:1fr}.issue summary{grid-template-columns:auto 1fr}.issue .count{grid-column:2}}
.tabs{display:flex;gap:4px;border-bottom:1px solid var(--line);margin:24px 0 16px;overflow-x:auto}
.tabs a{padding:8px 12px;color:var(--muted);white-space:nowrap}
.tabs a.on{color:var(--ink);font-weight:700;box-shadow:inset 0 -3px 0 var(--ink)}.tabs a:hover{text-decoration:none;color:var(--ink)}
.chart{margin:0}.chart figcaption{display:flex;gap:16px;font-size:13px;color:var(--ink-2);margin-bottom:4px}
.legend{display:inline-flex;align-items:center;gap:6px}.legend i{width:12px;height:3px;border-radius:2px;display:inline-block}
svg.trend{width:100%;height:auto;display:block;overflow:visible;max-width:1000px}svg.trend.narrow{display:none}@media (max-width:700px){svg.trend.wide{display:none}svg.trend.narrow{display:block}}
svg.trend .grid{stroke:var(--line);stroke-width:1}svg.trend .axis{stroke:var(--line-2);stroke-width:1}
svg.trend .tick{fill:var(--muted);font-size:11px;font-variant-numeric:tabular-nums}
svg.trend .dlabel{fill:var(--ink-2);font-size:12px;font-weight:600}
svg.trend .hit{fill:transparent}svg.trend .hit:hover{fill:var(--ring)}
table{border-collapse:collapse;width:100%;font-size:13px;margin-top:8px}th,td{text-align:left;padding:6px 8px;border-top:1px solid var(--line)}th{text-transform:uppercase;font-size:12px;letter-spacing:.08em;color:var(--muted);font-weight:700}
details>summary{cursor:pointer;color:var(--accent);font-weight:700}
.empty{padding:32px 16px;text-align:center;color:var(--ink-2)}
.comp{display:flex;flex-direction:column;gap:6px}.comp form,.acts form{display:inline}.acts{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:flex-end}
form.inline select{padding:4px 6px;font-size:13px;max-width:180px}
form.stack{display:flex;flex-direction:column;gap:10px;margin-top:10px}form.stack label{display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--ink-2)}
.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}textarea{resize:vertical}textarea[name=answer]{width:100%}.site-actions{display:flex;flex-wrap:wrap;gap:10px;margin:16px 0}.site-actions .btn{min-height:52px}.site-actions form{margin:0}@media(max-width:699px){.site-actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.site-actions>:last-child:nth-child(odd){grid-column:1 / -1}.site-actions .btn{width:100%;min-height:44px;padding:6px 8px}.site-stats{grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.site-stats .stat{padding:8px}.site-stats .speed-card{margin-bottom:16px}.stat .v{font-size:18px}.site-stats .stat .k{font-size:11px;line-height:1.3}}
.kw{display:inline-flex;align-items:center;gap:4px;margin:0 10px 4px 0}
ol.actions{list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:10px;counter-reset:a}ol.actions li{counter-increment:a;position:relative;padding-left:48px}
ol.actions li::before{content:counter(a);position:absolute;left:16px;top:16px;font-weight:650;color:var(--muted)}ol.actions .fix{margin:8px 0 4px}
.kv{display:grid;grid-template-columns:max-content 1fr;gap:6px 16px;font-size:14px}.kv dt{color:var(--muted)}.kv dd{margin:0;overflow-wrap:anywhere}
`;

const SHELL_CSS = `
:root{--header-height:calc(64px + env(safe-area-inset-top));--sidebar-width:190px}body{font-size:16px;overflow-wrap:anywhere}.top{padding-top:env(safe-area-inset-top)}.brand{padding-left:max(16px,env(safe-area-inset-left))}.app-nav{position:fixed;z-index:10;bottom:0;left:0;right:0;display:flex;background:var(--surface);border-top:2px solid var(--frame);padding:6px max(4px,env(safe-area-inset-right)) max(6px,env(safe-area-inset-bottom)) max(4px,env(safe-area-inset-left))}.app-nav a{flex:1;min-width:0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:2px;color:var(--muted);font-size:11px;position:relative;min-height:48px}.app-nav a[aria-current]{color:var(--ink);font-weight:700;box-shadow:inset 0 3px 0 var(--highlight)}.app-nav svg{width:22px;height:22px}.badge{position:absolute;top:0;left:55%;background:var(--critical);color:white;border-radius:99px;padding:0 5px;font-size:11px}.preview{margin:0 16px;color:var(--warning-ink);font-weight:700}main{padding:24px max(16px,env(safe-area-inset-right)) calc(100px + env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left));min-width:0}.card{border-radius:12px;min-width:0;margin-bottom:12px}.grid-sites{grid-template-columns:repeat(auto-fill,minmax(min(300px,100%),1fr))}.btn,.btn.link{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:8px 14px;border:2px solid var(--frame);background:var(--surface);border-radius:8px;color:var(--ink);font-size:14px}input,select,textarea{font-size:16px;max-width:100%}.toast{position:fixed;z-index:20;top:calc(12px + env(safe-area-inset-top));right:16px;left:16px;max-width:500px;margin:auto;box-shadow:6px 6px 0 var(--frame);background:var(--surface);border:2px solid var(--frame);border-radius:12px;padding-right:52px}.toast.warn{background:var(--warning-wash)}.toast-close{position:absolute;right:8px;top:4px;border:0;background:none;color:inherit;font-size:24px;width:40px;height:40px}
body.client{color-scheme:light;--page:#f7f2e7;--surface:#fffdf7;--ink:#10261b;--ink-2:#3d5245;--muted:#5f6f64;--line:#10261b;--accent:#1f6b3a}
body.client .card{margin-bottom:0}
body.client main{margin-left:auto;padding-bottom:48px;max-width:760px}
body.client .top{border-bottom:2px solid var(--ink)}
body.client .brand{font-family:ui-serif,Georgia,"Times New Roman",serif;font-weight:700}
body.client .brand::first-line{background:#f4d27a}
body.client .brand{display:inline-block;padding:0 6px;margin-left:16px;background:#f4d27a;border-radius:4px}
body.client h1,body.client h2,body.client h3,body.client .grade-letter{font-family:ui-serif,Georgia,"Times New Roman",serif;font-weight:700;letter-spacing:-.01em}
body.client .card{border:2px solid var(--ink);border-radius:12px;background:var(--surface);padding:16px}
body.client .report-lang{text-align:right}
body.client .grade-card{display:flex;flex-direction:column;align-items:center;gap:24px;text-align:center;margin-bottom:12px}
body.client .stamp{border:2px solid var(--ink);box-shadow:6px 6px 0 var(--ink);border-radius:6px;padding:14px 22px;text-align:center;background:var(--surface)}
body.client .eyebrow{text-transform:uppercase;letter-spacing:.1em;font-size:12px;font-weight:700}
body.client .grade-letter{font-size:88px;line-height:1}
body.client h1{font-size:30px;overflow-wrap:anywhere}
body.client .report-muted{color:var(--muted)}
body.client .platform-form{display:flex;flex-wrap:wrap;gap:12px;align-items:end}
body.client .platform-form label{display:flex;flex-direction:column;gap:6px;flex:1;min-width:200px}
body.client select{min-height:48px;border:2px solid var(--ink)}
body.client .section-title{margin:28px 0 12px;font-size:24px}
body.client .issue-list{margin-bottom:12px}
body.client .group-list{display:grid;gap:12px}
body.client .group-header{display:flex;justify-content:space-between;gap:12px;align-items:start}
body.client .group-header h2{margin:0;font-size:20px;line-height:1.25}
body.client .group-header p{color:var(--ink-2);margin:4px 0 0}
body.client .grade-badge{flex:none;width:48px;height:48px;display:grid;place-items:center;border:2px solid var(--ink);border-radius:6px;font-size:24px;font-weight:700}
body.client .g-A{--grade:#1f7a3a;--grade-bg:#dff3e3}body.client .g-B{--grade:#4d7c0f;--grade-bg:#ecf5d9}body.client .g-C{--grade:#a16207;--grade-bg:#fdf1d6}body.client .g-D{--grade:#c2410c;--grade-bg:#fde6d8}body.client .g-F{--grade:#b91c1c;--grade-bg:#fde2e2}
body.client .grade-letter{color:var(--grade)}body.client .grade-badge{color:var(--grade);background:var(--grade-bg)}
body.client .bar-row{display:flex;align-items:center;gap:10px;margin:16px 0 4px;font-size:13px;font-weight:600}
body.client .bar{height:8px;border-radius:99px;background:#e6e0d1;overflow:hidden;flex:1}
body.client .bar i{display:block;height:100%;background:var(--grade);border-radius:99px}
body.client .report-row{display:flex;align-items:flex-start;gap:10px;padding:12px 0;border-top:1px solid #e6e0d1}
body.client .issue-list .report-row:first-child{border-top:0;padding-top:0}
body.client .issue-list .report-row:last-child{padding-bottom:0}
body.client .report-row svg{display:block;flex:none;margin-top:3px}
body.client .status-icon{flex:none}body.client .status-icon.critical{color:#b91c1c}body.client .status-icon.warn{color:#a16207}body.client .check-icon{color:#1f7a3a}
body.client .sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
body.client .rule-title,body.client .report-row h3{font-weight:600}
body.client .report-row h3{font-size:16px}
body.client .report-row p{margin:4px 0}
body.client details summary{color:var(--accent);font-weight:600;list-style:none;cursor:pointer}
body.client details summary::-webkit-details-marker{display:none}
body.client textarea{display:block;width:100%;margin:12px 0;font:13px/1.5 monospace;background:#fbf8f0;border:2px solid var(--ink);border-radius:8px}
body.client .btn{min-height:48px;border:2px solid var(--ink);border-radius:8px;background:var(--surface);color:var(--ink)}
body.client .btn.primary{background:var(--ink);color:#fffdf7}
body.client .landing-hero h1{font-size:clamp(40px,9vw,72px);line-height:1.02;max-width:12ch}
body.client .landing-hero p{font-size:18px;color:var(--ink-2);max-width:34em;margin:16px 0 24px}
body.client .landing-form label{display:block;margin-bottom:6px;font-weight:600}
body.client .landing-form-row{display:flex;flex-direction:column;gap:10px}
body.client .landing-form input{min-height:56px;border:2px solid var(--ink);border-radius:8px;font-size:18px;padding:0 16px;background:var(--surface);width:100%}
body.client .landing-form .btn{min-height:56px;font-size:18px}
body.client .landing-note{color:var(--muted);margin:10px 0 0}
body.client .landing-label{font:700 13px/1.5 system-ui,sans-serif;text-transform:uppercase;letter-spacing:.12em;color:var(--muted);margin:36px 0 12px}
body.client .landing-groups{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px}
body.client .landing-groups h3{font-size:20px;line-height:1.2;margin:12px 0 6px}body.client .landing-groups p{font-size:15px;color:var(--ink-2);margin:0}
body.client .google-preview{margin-bottom:12px}body.client .google-preview h2{font-size:20px;margin:0 0 12px}body.client .preview-host{font-size:13px;color:var(--muted)}body.client .preview-title{font-size:20px;color:#1a0dab;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}body.client .preview-description{font-size:14px;color:var(--ink-2);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}body.client .google-preview .missing{color:var(--muted);font-style:italic}
@media(min-width:560px){body.client .landing-form-row{flex-direction:row}body.client .landing-form input{flex:1;min-width:0}body.client .landing-form .btn{flex:none}}
body.client{--line-2:#c3c2b7;--critical:#d03b3b;--critical-wash:#fbeaea;--warning:#fab219;--warning-ink:#b07400;--warning-wash:#fdf4e1;--good:#0ca30c;--good-ink:#006300;--good-wash:#e7f5e7;--ring:rgba(11,11,11,.10);--r:10px;--s-crit:#d03b3b;--s-warn:#eda100}
@media (prefers-color-scheme:dark){body.client:is(:root:not([data-theme=light]) *){--line-2:#383835;--critical:#e66767;--critical-wash:#3a1d1d;--warning-ink:#fab219;--warning-wash:#3a2e14;--good:#0ca30c;--good-ink:#0ca30c;--good-wash:#14301a;--ring:rgba(255,255,255,.10);--s-crit:#d03b3b;--s-warn:#c98500}}
body.client .brand{letter-spacing:normal}body.client .btn{font-weight:600}body.client .btn.link{font-weight:500}body.client .btn:hover{box-shadow:none}body.client .btn:active{box-shadow:none;transform:none}
body.client input,body.client select,body.client textarea{border:1px solid var(--line-2)}body.client input,body.client select{min-height:0}body.client select{min-height:48px;border:2px solid var(--ink)}body.client textarea{border:2px solid var(--ink)}body.client .landing-form input{min-height:56px;border:2px solid var(--ink)}
body.client th{text-transform:none;font-size:inherit;letter-spacing:normal;font-weight:500}body.client .headline{font-family:inherit;font-weight:600;letter-spacing:normal}
body.client .chip{font-weight:600;border:0;border-radius:999px;color:inherit;background:transparent}body.client .chip.info{color:var(--ink-2);background:transparent;box-shadow:inset 0 0 0 1px var(--line)}body.client .chip.good{color:var(--good-ink);background:var(--good-wash)}body.client .chip.critical{color:var(--critical);background:var(--critical-wash)}body.client .chip.warn{color:var(--warning-ink);background:var(--warning-wash)}
@media(max-width:699px){body.client tr{border:1px solid var(--line);border-radius:10px;background:transparent}}
body.client .recheck{margin-top:12px}body.client .recheck .btn{width:100%}
body.client a:focus-visible,body.client button:focus-visible,body.client summary:focus-visible,body.client input:focus-visible,body.client select:focus-visible,body.client textarea:focus-visible{outline:3px solid #f4d27a;outline-offset:2px}
@media(min-width:560px){body.client .grade-card{flex-direction:row;text-align:left}body.client .platform-form label{flex-direction:row;align-items:center}body.client .recheck .btn{width:auto}}

@media(min-width:900px){body.client .top{position:static;width:auto;flex-direction:row;align-items:center}.app-nav{top:0;bottom:0;right:auto;width:var(--sidebar-width);flex-direction:column;justify-content:flex-start;border-top:0;border-right:2px solid var(--frame);padding:calc(var(--header-height) + 16px) 8px 16px}.app-nav a{flex:none;flex-direction:row;justify-content:flex-start;gap:12px;padding:10px;font-size:14px;border-radius:8px}.app-nav a[aria-current]{background:var(--highlight);color:#10261b;border-radius:8px;box-shadow:none}.badge{position:static;margin-left:auto}main{margin-left:var(--sidebar-width)}.top{position:fixed;z-index:11;top:0;left:0;width:var(--sidebar-width);flex-direction:column;align-items:flex-start;justify-content:center}.top .brand{padding:0 16px;white-space:nowrap}.top .preview{white-space:nowrap}}
@media(max-width:699px){table,tbody,tr,td{display:block;width:100%}thead{position:absolute;clip:rect(0,0,0,0);width:1px;height:1px;overflow:hidden}tr{border:2px solid var(--frame);border-radius:12px;background:var(--surface);margin:8px 0;padding:6px}td{display:flex;justify-content:space-between;gap:12px;text-align:left!important;border:0;overflow-wrap:anywhere}td[data-empty]{display:none}td:before{content:attr(data-label);color:var(--muted);font-weight:600;flex:0 0 38%}td[data-label=""]:before{display:none}td .cell{min-width:0}td[data-label=""] .cell{width:100%}td:first-child .cell{font-weight:700}}
`;
