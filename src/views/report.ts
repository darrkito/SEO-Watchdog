import type { DatabaseSync } from 'node:sqlite';
import { RULES, type Area } from '../catalog.ts';
import { h, layout, raw, type Html } from '../html.ts';

export type Lang = 'es' | 'en';
export type Letter = 'A' | 'B' | 'C' | 'D' | 'F';
export function grade(rows: { rule_id: string; severity: string }[]): { score: number; letter: Letter } {
  const worst = new Map<string, number>();
  for (const row of rows) worst.set(row.rule_id, Math.max(worst.get(row.rule_id) ?? 0, row.severity === 'critical' ? 25 : row.severity === 'warn' ? 10 : 0));
  const score = Math.max(0, 100 - [...worst.values()].reduce((a, b) => a + b, 0));
  return { score, letter: score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 70 ? 'C' : score >= 60 ? 'D' : 'F' };
}
export const GROUPS: { key: string; areas: Area[]; es: { name: string; desc: string }; en: { name: string; desc: string } }[] = [
  { key: 'found', areas: ['Indexing'], es: { name: 'Que Google te encuentre', desc: 'Si Google puede ver y guardar tus páginas.' }, en: { name: 'Google can find you', desc: 'Whether Google can see and keep your pages.' } },
  { key: 'works', areas: ['Site health'], es: { name: 'Que tu página funcione', desc: 'Que cargue, sin errores y con candado de seguridad.' }, en: { name: 'Your site works', desc: 'It loads, without errors, with a valid security lock.' } },
  { key: 'looks', areas: ['Content'], es: { name: 'Cómo te ves en Google', desc: 'El título y el texto que la gente lee antes de hacer clic.' }, en: { name: 'How you look on Google', desc: 'The title and text people read before they click.' } },
  { key: 'data', areas: ['Structured data', 'Languages'], es: { name: 'Datos para Google, Maps e IA', desc: 'La información de tu negocio que leen Google, Maps y ChatGPT.' }, en: { name: 'Data for Google, Maps and AI', desc: 'Your business details that Google, Maps and ChatGPT read.' } },
  { key: 'maps', areas: ['Local'], es: { name: 'En Google Maps', desc: 'Lo que tu página le dice a Google Maps: dirección, teléfono y horario.' }, en: { name: 'On Google Maps', desc: 'What your site tells Google Maps: address, phone and hours.' } },
];
export const PLATFORMS: Record<string, { es: string; en: string; whereEs: string; whereEn: string }> = {
  lovable: { es: 'Lovable', en: 'Lovable', whereEs: 'Pégalo en el chat de tu proyecto en Lovable y luego presiona Publish.', whereEn: "Paste it in your project's chat in Lovable, then press Publish." },
  wordpress: { es: 'WordPress', en: 'WordPress', whereEs: 'Pégalo en ChatGPT o Claude y sigue los pasos que te dé. Títulos y descripciones se cambian en tu plugin de SEO (Yoast o Rank Math).', whereEn: 'Paste it in ChatGPT or Claude and follow the steps. Titles and descriptions are changed in your SEO plugin (Yoast or Rank Math).' },
  shopify: { es: 'Shopify', en: 'Shopify', whereEs: 'Pégalo en Shopify Sidekick (el asistente de tu panel).', whereEn: 'Paste it in Shopify Sidekick (the assistant in your admin).' },
  wix: { es: 'Wix', en: 'Wix', whereEs: 'Pégalo en el asistente de IA de Wix.', whereEn: "Paste it in Wix's AI assistant." },
  code: { es: 'Código propio (GitHub)', en: 'Custom code (GitHub)', whereEs: 'Pégalo en Claude Code, Cursor o Codex abierto en tu repositorio.', whereEn: 'Paste it in Claude Code, Cursor or Codex opened in your repository.' },
  other: { es: 'Otra / no sé', en: 'Other / not sure', whereEs: 'Pégalo en ChatGPT o Claude, o mándaselo a quien te hizo la página.', whereEn: 'Paste it in ChatGPT or Claude, or send it to whoever built your site.' },
};
const T = {
  es: { title: 'Tu reporte', language: 'English', score: 'de 100', sentences: { A: 'Te encuentran fácil. Buen trabajo.', B: 'Vas bien, quedan detalles por pulir.', C: 'Hay cosas que te están costando clientes.', D: 'Google está teniendo problemas para mostrar tu página.', F: 'Google está teniendo problemas para mostrar tu página.' }, last: 'Última revisión:', never: 'Todavía no la revisamos', platform: '¿Con qué está hecha tu página?', choose: 'Elige una', save: 'Guardar', first: 'Qué arreglar primero', affected: 'Páginas afectadas:', prompt: 'Texto para tu IA', copy: 'Copiar', copied: '¡Copiado!', chooseHelp: 'Elige con qué está hecha tu página para que el texto sea exacto.', clear: 'Nada urgente. Tu página está en buena forma.', empty: 'Nada que arreglar aquí.', recheck: 'Ya hice los cambios, revisa otra vez' },
  en: { title: 'Your report', language: 'Español', score: 'out of 100', sentences: { A: 'Customers can find you easily. Nice work.', B: "You're doing well, a few details left.", C: 'Some things are costing you customers.', D: 'Google is having trouble showing your site.', F: 'Google is having trouble showing your site.' }, last: 'Last check:', never: 'Not checked yet', platform: 'What is your site built with?', choose: 'Choose one', save: 'Save', first: 'What to fix first', affected: 'Affected pages:', prompt: 'Text for your AI', copy: 'Copy', copied: 'Copied!', chooseHelp: 'Pick what your site is built with so the text is exact.', clear: 'Nothing urgent. Your site is in good shape.', empty: 'Nothing to fix here.', recheck: 'I made the changes, check again' },
};
export function aiPrompt(o: { rule: string; urls: string[]; platform: string; lang: Lang; site: string }): string {
  const rule = RULES[o.rule], info = o.lang === 'es' ? rule.es : rule;
  const platform = Object.hasOwn(PLATFORMS, o.platform) ? PLATFORMS[o.platform] : PLATFORMS.other;
  const urls = o.urls.slice(0, 10).map(url => `- ${url}`).join('\n') + (o.urls.length > 10 ? `\n…${o.lang === 'es' ? 'y' : 'and'} ${o.urls.length - 10} ${o.lang === 'es' ? 'más' : 'more'}` : '');
  return o.lang === 'es'
    ? `Mi página web ${o.site} está hecha con ${platform.es}. Necesito arreglar esto para que Google y las IA la muestren bien:\n\nProblema: ${info.title}\nPor qué importa: ${info.why}\nQué hacer: ${info.fix}\n\nPáginas afectadas:\n${urls}\n\nHaz solo este cambio y no toques nada más. Al terminar, dime qué cambiaste y en qué archivos o secciones.`
    : `My website ${o.site} is built with ${platform.en}. I need to fix this so Google and AI assistants show it correctly:\n\nProblem: ${info.title}\nWhy it matters: ${info.why}\nWhat to do: ${info.fix}\n\nAffected pages:\n${urls}\n\nMake only this change and don't touch anything else. When you finish, tell me what you changed and in which files or sections.`;
}
export function pickLang(param: string | null, acceptLanguage: string | undefined): Lang {
  return param === 'es' || param === 'en' ? param : /^es/i.test(acceptLanguage ?? '') ? 'es' : 'en';
}
export const COPY_SCRIPT: Html = h`<script>${raw(`document.querySelectorAll('[data-copy]').forEach(button => button.addEventListener('click', async () => { const textarea = button.closest('details').querySelector('textarea'); try { await navigator.clipboard.writeText(textarea.value); } catch { textarea.select(); document.execCommand('copy'); } const old = button.textContent; button.textContent = document.documentElement.lang === 'es' ? '¡Copiado!' : 'Copied!'; setTimeout(() => button.textContent = old, 2000); }));`)}</script>`;
const visible = (s: string) => s.replace(/canonical tags?/gi, 'main page setting').replace(/canonicals?/gi, 'main page setting').replace(/hreflang/gi, 'language link').replace(/JSON-LD/gi, 'business data').replace(/noindex/gi, 'search restriction').replace(/robots\.txt/gi, 'search access settings');
const icon = (severity: string, lang: Lang) => h`<span class="status-icon ${severity}"><svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true"><circle cx="9" cy="9" r="8" fill="currentColor"/><path d="M9 4.5v5.5M9 13v.1" stroke="#fffdf7" stroke-width="2" stroke-linecap="round"/></svg><span class="sr-only">${severity === 'critical' ? (lang === 'es' ? 'Urgente' : 'Urgent') : (lang === 'es' ? 'Importante' : 'Important')}: </span></span>`;
const check = raw('<svg class="check-icon" viewBox="0 0 18 18" width="18" height="18" aria-hidden="true"><circle cx="9" cy="9" r="8" fill="currentColor"/><path d="m5 9 2.5 2.5L13 6" fill="none" stroke="#fffdf7" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>');
const actionable = <T extends { rule_id: string; severity: string }>(rows: T[]) => rows.filter(r => Object.hasOwn(RULES, r.rule_id) && (r.severity === 'critical' || r.severity === 'warn'));
export function gradeCard(o: { host: string; score: number; letter: Letter; lang: Lang; checkedAt: string | null }): Html {
  const t = T[o.lang], date = o.checkedAt ? new Date(o.checkedAt.includes('T') ? o.checkedAt : o.checkedAt.replace(' ', 'T') + 'Z').toLocaleDateString(o.lang === 'es' ? 'es-MX' : 'en-US', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  return h`<div class="card grade-card"><div class="stamp"><div class="eyebrow">${o.lang === 'es' ? 'Calificación' : 'Overall grade'}</div><div class="grade-letter g-${o.letter}">${o.letter}</div><div>${o.score} ${t.score}</div></div><div><div class="eyebrow">${o.lang === 'es' ? 'Reporte de' : 'Report for'}</div><h1>${o.host.replace(/^www\./i, '')}</h1><p>${t.sentences[o.letter]}</p><p class="report-muted">${o.checkedAt ? `${t.last} ${date}` : t.never}</p></div></div>`;
}
export function fixFirst(o: { findings: { rule_id: string; severity: string; subject: string }[]; platform: string; lang: Lang; site: string; platformChosen: boolean }): Html {
  const t = T[o.lang], platform = Object.hasOwn(PLATFORMS, o.platform) ? PLATFORMS[o.platform] : PLATFORMS.other;
  const grouped = new Map<string, typeof o.findings>();
  for (const row of actionable(o.findings)) grouped.set(row.rule_id, [...(grouped.get(row.rule_id) ?? []), row]);
  const issues = [...grouped.entries()].sort((a, b) => Number(b[1].some(r => r.severity === 'critical')) - Number(a[1].some(r => r.severity === 'critical')) || new Set(b[1].map(r => r.subject)).size - new Set(a[1].map(r => r.subject)).size).slice(0, 5);
  return h`<h2 class="section-title">${t.first}</h2>${!o.platformChosen ? h`<p>${t.chooseHelp}</p>` : ''}<div class="card issue-list">${issues.length ? issues.map(([id, findings]) => { const info = o.lang === 'es' ? RULES[id].es : RULES[id], urls = [...new Set(findings.map(r => r.subject))], severity = findings.some(r => r.severity === 'critical') ? 'critical' : 'warn'; return h`<div class="report-row">${icon(severity, o.lang)}<div><h3>${visible(info.title)}</h3><p>${visible(info.why)}</p><p class="report-muted">${t.affected} ${urls.length}</p><details><summary>${t.prompt} ▸</summary><p>${o.lang === 'es' ? platform.whereEs : platform.whereEn}</p><textarea readonly rows="10">${aiPrompt({ rule: id, urls, platform: o.platform, lang: o.lang, site: o.site })}</textarea><button type="button" class="btn primary" data-copy>${t.copy}</button></details></div></div>`; }) : h`<div class="report-row">${check}<div>${t.clear}</div></div>`}</div>`;
}
export function groupCards(o: { findings: { rule_id: string; severity: string }[]; lang: Lang; groups?: string[] }): Html {
  const rows = actionable(o.findings), t = T[o.lang];
  return h`<div class="group-list">${GROUPS.filter(group => !o.groups || o.groups.includes(group.key)).map(group => { const items = rows.filter(r => group.areas.includes(RULES[r.rule_id].area)), result = grade(items), ids = [...new Set(items.map(r => r.rule_id))]; return h`<div class="card group-card"><div class="group-header"><div><h2>${group[o.lang].name}</h2><p>${group[o.lang].desc}</p></div><div class="grade-badge g-${result.letter}">${result.letter}</div></div><div class="bar-row"><div class="bar g-${result.letter}"><i style="width:${result.score}%"></i></div><span>${result.score}/100</span></div><div class="rule-list">${ids.length ? ids.map(id => h`<div class="report-row">${icon(items.some(r => r.rule_id === id && r.severity === 'critical') ? 'critical' : 'warn', o.lang)}<span class="rule-title">${visible(o.lang === 'es' ? RULES[id].es.title : RULES[id].title)}</span></div>`) : h`<div class="report-row">${check}<span>${t.empty}</span></div>`}</div></div>`; })}</div>`;
}
export function reportPage(db: DatabaseSync, siteId: number, lang: Lang, flash?: { ok?: string; error?: string }): string | null {
  const site = db.prepare('SELECT * FROM sites WHERE id = ?').get(siteId) as { id: number; kind: string; url: string; platform: string } | undefined;
  if (!site || site.kind !== 'own') return null;
  const t = T[lang], rows = db.prepare("SELECT rule_id, severity, subject FROM findings WHERE site_id = ? AND status = 'open'").all(siteId) as { rule_id: string; severity: string; subject: string }[];
  const overall = grade(rows);
  const last = db.prepare('SELECT finished_at FROM runs WHERE site_id = ? AND finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT 1').get(siteId) as { finished_at: string } | undefined;
  let host = site.url; try { host = new URL(site.url).hostname; } catch { /* show the stored address */ }
  host = host.replace(/^www\./i, '');
  return layout(`${t.title} · ${host}`, h`
    <p class="report-lang"><a href="?lang=${lang === 'es' ? 'en' : 'es'}">${t.language}</a></p>
    ${flash?.ok ? h`<div class="banner info">${flash.ok}</div>` : ''}${flash?.error ? h`<div class="banner warn">${flash.error}</div>` : ''}
    ${gradeCard({ host, ...overall, lang, checkedAt: last?.finished_at ?? null })}
    <form class="card platform-form" method="post" action="/report/${siteId}/platform"><input type="hidden" name="lang" value="${lang}"><label>${t.platform} <select name="platform"><option value="">${t.choose}</option>${Object.entries(PLATFORMS).map(([key, value]) => h`<option value="${key}" ${key === site.platform ? raw('selected') : ''}>${value[lang]}</option>`)}</select></label> <button class="btn">${t.save}</button></form>
    ${fixFirst({ findings: rows, platform: site.platform, lang, site: site.url, platformChosen: !!site.platform })}
    ${groupCards({ findings: rows, lang, groups: GROUPS.filter(g => g.key !== 'maps').map(g => g.key) })}
    <form class="recheck" method="post" action="/report/${siteId}/recheck"><input type="hidden" name="lang" value="${lang}"><button class="btn primary">${t.recheck}</button></form>
    ${COPY_SCRIPT}
  `, { client: true, lang });
}
