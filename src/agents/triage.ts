import { readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, resolve, relative, sep } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { Site } from '../db.ts';
import { ask, audience, FORBIDDEN, LimitError, measuring, mxNow, prepareWorktree, type AgentFn, type Ctx } from './agents.ts';
import { extractJson } from './runner.ts';
import { inspectUrl } from '../gsc.ts';
import { fetchRankingUpdates } from './googleupdates.ts';
import { blogTwins } from './blogscore.ts';
import { EXPERTS, oppScore, sitePriority, VANITY_GAP } from './company.ts';

const directoryGuide = 'Abre el sitio citado y busca cómo entrar. Si no acepta altas, solo vende espacios, es un competidor o es su propio ranking: close. Si hay alta gratis o contacto editorial real: owner con needs "cuenta" y en ask la URL exacta del alta o del contacto.';
export const TRIAGE_GUIDE: Record<string, string> = {
  deindexed: 'Revisa los hechos (estado HTTP, noindex, canonical, sitemap, estado de Search Console). Si Google ya la indexa: close. Si hay un bloqueo técnico en el repo: fix con la causa exacta. Si el contenido se repite con otra página del sitio: improve para diferenciarla, o close si sobra. Si todo está bien y solo falta que Google la rastree: wait 14 días.',
  rank_drop: 'Mira primero el volumen: con pocas impresiones o posición peor que 30 es ruido: close. Si la página cambió hace menos de 6 semanas o hay una actualización de Google en curso: wait hasta la fecha que toque. Si otra página del sitio compite por la misma búsqueda: improve la que ya gana. Si a la página le falta información real: improve (solo posts).',
  selling_ctr: 'Compara title y meta con los resultados reales de esa búsqueda. Si el problema no es el title (la búsqueda es informativa o de marca, o el CTR es normal para su posición): close. Si un title mejor ayudaría: owner con needs "venta" y en ask el title y la meta exactos que propones.',
  win: 'Comprueba en el repo y en la página viva si lo que pide ya existe (un subtipo de schema cuenta, por ejemplo ProfessionalService es LocalBusiness). Si ya existe, no aplica o va contra las reglas del dueño: close. El número de páginas o de palabras nunca es un objetivo. Schema o title que falta en una página que no vende: fix. Falta información real en un post: improve.',
  geo_source: directoryGuide, mention: directoryGuide,
  ai_lost: 'Mira a quién recomienda ahora y por qué. Si un post nuestro puede responder mejor esa pregunta: improve con lo que falta. Si fue una sola medición: wait 14 días. Si depende de estar en un directorio: close (geo_source ya lo cubre).',
  maps_missing: 'Busca el negocio en Maps por nombre y teléfono. Si ya tiene perfil o el negocio no atiende en un lugar: close con la prueba. Si de verdad no existe y aplica: owner con needs "cuenta".',
  reviews_gap: 'Pedir reseñas requiere al dueño: owner con needs "cuenta" salvo que el dato del rival sea incorrecto: close.',
  rival_new_page: 'Abre la página del rival. Si ya cubrimos esa necesidad o no es nuestro negocio: close. Si a un post nuestro le falta algo concreto que el cliente necesita: improve.',
};
export const OWNER_NEEDS = { cuenta: 'Crear una cuenta o verificar identidad', dinero: 'Aprobar un gasto', dato: 'Un dato que solo tú sabes', venta: 'Aprobar un cambio en una página que vende' } as const;
export type Decision = { decision: 'close' | 'wait' | 'fix' | 'improve' | 'owner'; reason: string; until?: string; slug?: string; url?: string; instructions?: string[]; needs?: keyof typeof OWNER_NEEDS; ask?: string };
export function parseDecision(text: string, o: any, ctx: { today: string; slugs: string[]; canImprove: boolean; canFix: boolean }): Decision | null {
  let j: any; try { j = extractJson(text); } catch { return null; }
  if (!j || typeof j.reason !== 'string' || j.reason.trim().length < 40) return null;
  const reason = j.reason.slice(0, 500);
  if (j.decision === 'close') return { decision: 'close', reason };
  if (j.decision === 'wait') { const t = Date.parse(j.until + 'T00:00:00Z'), today = Date.parse(ctx.today + 'T00:00:00Z'); if (typeof j.until !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(j.until) || !Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== j.until || t <= today || t > today + 60 * 86400000) return null; return { decision: 'wait', reason, until: j.until }; }
  if (j.decision === 'owner') { if (!Object.hasOwn(OWNER_NEEDS, j.needs ?? '') || typeof j.ask !== 'string' || j.ask.trim().length < 20) return null; return { decision: 'owner', reason, needs: j.needs, ask: j.ask.slice(0, 1200) }; }
  if (j.decision === 'fix' || j.decision === 'improve') {
    if (!Array.isArray(j.instructions) || j.instructions.length < 1 || j.instructions.length > 5 || !j.instructions.every((x: unknown) => typeof x === 'string' && x.trim())) return null;
    const instructions = j.instructions.map((x: string) => x.slice(0, 400));
    if (j.decision === 'improve') return ctx.canImprove && ctx.slugs.includes(j.slug) ? { decision: 'improve', reason, slug: j.slug, instructions } : null;
    if (!ctx.canFix || (j.url != null && typeof j.url !== 'string')) return null;
    return { decision: 'fix', reason, url: j.url || (/^https?:\/\//i.test(o.subject) ? o.subject : o.site_url), instructions };
  }
  return null;
}
export function applyDecision(db: DatabaseSync, o: any, d: Decision): string {
  db.prepare("UPDATE opportunities SET triaged_at = datetime('now'), updated_at = datetime('now'), result = ? WHERE id = ?").run(d.reason, o.id);
  if (d.decision === 'close') db.prepare("UPDATE opportunities SET status = 'dismissed' WHERE id = ?").run(o.id);
  if (d.decision === 'wait') db.prepare("UPDATE opportunities SET status = 'open', snooze_until = ?, triaged_at = NULL WHERE id = ?").run(d.until!, o.id);
  if (d.decision === 'improve') { let evidence: any = {}; try { evidence = JSON.parse(o.evidence_json); } catch {} db.prepare("UPDATE opportunities SET action = 'improver', action_args = ? WHERE id = ?").run(JSON.stringify({ slug: d.slug, query: evidence?.query ?? undefined, reasons: d.instructions }), o.id); }
  if (d.decision === 'fix') {
    const url = d.url ?? (/^https?:\/\//i.test(o.subject) ? o.subject : (db.prepare('SELECT url FROM sites WHERE id = ?').get(o.site_id) as any).url);
    db.prepare("INSERT INTO findings (site_id, rule_id, subject, severity, message, evidence_json, ref) VALUES (?, ?, ?, 'info', ?, ?, ?) ON CONFLICT(site_id, rule_id, subject) DO UPDATE SET message = excluded.message, evidence_json = excluded.evidence_json, ref = excluded.ref, status = 'open', resolved_at = NULL").run(o.site_id, 'task.' + o.kind, url, d.instructions!.join(' | '), JSON.stringify({ opp: o.id, reason: d.reason }), 'opp:' + o.id);
    const f = db.prepare('SELECT id FROM findings WHERE site_id = ? AND rule_id = ? AND subject = ?').get(o.site_id, 'task.' + o.kind, url) as any;
    db.prepare("UPDATE opportunities SET action = 'fixer', action_args = ? WHERE id = ?").run(JSON.stringify({ ids: [f.id] }), o.id);
  }
  if (d.decision === 'owner') db.prepare("UPDATE opportunities SET action = 'owner', owner_needs = ?, owner_ask = ?, kit = NULL WHERE id = ?").run(d.needs!, d.ask!, o.id);
  return `${o.kind} ${o.subject}: ${d.decision}`;
}
export function triagePrompt(site: Site, o: any, facts: unknown, brief: string, cfgNotes: string, today = mxNow().date): string {
  return `Eres el experto de ${EXPERTS[o.expert]} del equipo que lleva ${site.url}. Esta tarea llegó a la mesa: tu trabajo es RESOLVERLA sin molestar al dueño.
HOY: ${today}
TAREA: ${o.kind} · ${o.subject}
POR QUÉ: ${o.hypothesis}
EVIDENCIA: ${o.evidence_json}
HECHOS YA COMPROBADOS: ${JSON.stringify(facts)}
INTENTOS ANTERIORES: ${o.result ?? ''}
PROCEDIMIENTO: ${TRIAGE_GUIDE[o.kind]}
REGLAS DEL SITIO: ${cfgNotes}
${brief}
- Comprueba antes de decidir: usa el repo (Read, Grep, Glob) y la web. No supongas.
- owner es el último recurso: solo si hace falta una cuenta o identidad del dueño (cuenta), gastar dinero (dinero), un dato del negocio que no está en el repo ni en el sitio (dato) o cambiar una página de producto o servicio (venta).
- La primera frase de ask dice qué tiene que hacer el dueño en máximo 15 palabras; los detalles van después.
- No propongas crear páginas nuevas, cambiar precios, ni tocar una página cambiada hace menos de 6 semanas.
- fix es para cambios técnicos o de title/meta en páginas que no venden. improve es solo para posts del blog: slug debe ser uno de SLUGS.
- Las instrucciones deben ser exactas: qué archivo o página, qué está mal y qué debe decir.
Responde SOLO JSON {"decision":"close|wait|fix|improve|owner","reason":"qué comprobaste y por qué (máx 60 palabras)","until":"YYYY-MM-DD","slug":"","url":"","instructions":[""],"needs":"cuenta|dinero|dato|venta","ask":"lo que el dueño debe hacer, en 1 a 3 frases, con la URL o el texto exacto"}`;
}
export async function triageFacts(c: Ctx, o: any, deps: { inspect: typeof inspectUrl; fetch: typeof fetch; updates: typeof fetchRankingUpdates } = { inspect: inspectUrl, fetch, updates: fetchRankingUpdates }, googleUpdates?: unknown) {
  const facts: any = { googleUpdates };
  try { facts.measuring = Object.fromEntries([...measuring(c.db, c.site.id)].map(([slug, v]) => [slug, v.until])); } catch {}
  let evidence: any = {}; try { evidence = JSON.parse(o.evidence_json) ?? {}; } catch {}
  const url = evidence.page || (['deindexed', 'selling_ctr'].includes(o.kind) ? o.subject : null);
  if (url) {
    try { if (new URL(url).hostname === new URL(c.site.url).hostname) { const res = await deps.fetch(url, { signal: AbortSignal.timeout(20_000), redirect: 'manual' }); const html = await res.text(); const attr = (tag: string, name: string) => tag.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i'))?.[1] ?? null; const tags = html.match(/<meta\b[^>]*>|<link\b[^>]*>/gi) ?? []; const robots = tags.find(x => /<meta\b/i.test(x) && /^robots$/i.test(attr(x, 'name') ?? '')); const canonical = tags.find(x => /<link\b/i.test(x) && /\bcanonical\b/i.test(attr(x, 'rel') ?? '')); facts.http = { status: res.status, location: res.headers.get('location'), robots: robots ? attr(robots, 'content') : null, xRobots: res.headers.get('x-robots-tag'), canonical: canonical ? attr(canonical, 'href') : null, title: html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? null }; } } catch {}
    try { facts.inSitemap = (c.db.prepare('SELECT in_sitemap FROM pages WHERE site_id = ? AND url = ?').get(c.site.id, url) as any)?.in_sitemap ?? null; } catch {}
    try { facts.indexStatus = c.db.prepare('SELECT * FROM index_status WHERE site_id = ? AND url = ?').get(c.site.id, url) ?? null; } catch {}
    try { if (o.kind === 'deindexed' && c.site.gsc_key && c.site.gsc_property) { const r = await deps.inspect(c.site.gsc_key, c.site.gsc_property, url); if (r.verdict === 'PASS') { c.db.prepare("INSERT INTO index_status (site_id,url,verdict,state,last_crawl,checked_at,dropped_at) VALUES (?,?,?,?,?,datetime('now'),NULL) ON CONFLICT(site_id,url) DO UPDATE SET verdict=excluded.verdict,state=excluded.state,last_crawl=excluded.last_crawl,checked_at=excluded.checked_at,dropped_at=NULL").run(c.site.id, url, r.verdict, r.coverageState ?? '', r.lastCrawlTime ?? null); facts.indexedNow = true; } } } catch {}
  }
  try { if (evidence.query) facts.queryPages = c.db.prepare("SELECT page, SUM(impressions) impressions, SUM(impressions * position) / SUM(impressions) position FROM metrics WHERE site_id = ? AND source = 'gsc' AND query = ? AND page != '' AND date >= date('now','-28 days') GROUP BY page ORDER BY impressions DESC LIMIT 5").all(c.site.id, evidence.query); } catch {}
  return facts;
}
export function questionPrompt(site: Site, q: any): string { return `Busca en el repo y en el sitio vivo ${site.url} un dato publicado del negocio que responda esta pregunta: ${q.question}. drop es para preguntas que piden trabajo en el repo (pegar un bloque, fechas, sitemap), no para un dato del negocio. Responde SOLO JSON {"decision":"answer|owner|drop","quote":"cita literal de 25+ caracteres","file":"ruta en el repo","question":"pregunta concreta reescrita"}`; }
export function validQuestionQuote(wt: string, file: unknown, quote: unknown): boolean {
  if (typeof file !== 'string' || !file || isAbsolute(file) || file.split(/[\\/]/).includes('..') || FORBIDDEN.test(file) || typeof quote !== 'string' || quote.trim().length < 25) return false;
  try { const root = realpathSync(wt), path = realpathSync(resolve(root, file)), rel = relative(root, path); if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel) || FORBIDDEN.test(rel)) return false; const norm = (s: string) => s.replace(/\s+/g, ' ').trim(); return norm(readFileSync(path, 'utf8')).includes(norm(quote)); } catch { return false; }
}
const kinds = Object.keys(TRIAGE_GUIDE), marks = kinds.map(() => '?').join(',');
const pending = `site_id = ? AND status = 'open' AND action = 'owner' AND triaged_at IS NULL AND (snooze_until IS NULL OR snooze_until <= datetime('now')) AND kind IN (${marks})`;
export function runningUpdates(list: Awaited<ReturnType<typeof fetchRankingUpdates>>) { return list?.filter(update => update.announced !== true) ?? null; }
export async function triageAgent(c: Parameters<AgentFn>[0]): Promise<string> {
  if (!c.cfg) throw new Error('no agent config for this site');
  const rows = (c.db.prepare(`SELECT * FROM opportunities WHERE ${pending}`).all(c.site.id, ...kinds) as any[]).sort((a,b) => oppScore(b)-oppScore(a)).slice(0,4);
  const questions = c.db.prepare("SELECT * FROM questions WHERE site_id = ? AND status = 'open' AND triaged_at IS NULL ORDER BY id LIMIT 2").all(c.site.id) as any[];
  if (!rows.length && !questions.length) return 'nothing to triage';
  let updates: unknown = null; try { if (rows.length) updates = runningUpdates(await fetchRankingUpdates()); } catch {}
  let wt: string | undefined; const worktree = () => wt ??= prepareWorktree(c.cfg!, 'agent/triage');
  const counts = { close: 0, fix: 0, improve: 0, wait: 0, owner: 0 }; let qcount = 0;
  const call = (prompt: string) => ask(c, { role: 'analyst', cwd: worktree(), tools: ['Read','Grep','Glob','WebSearch','WebFetch'], maxTurns: 15, timeoutMs: 900_000, prompt });
  for (const o of rows) {
    try {
      const facts = await triageFacts(c, o, { inspect: inspectUrl, fetch, updates: fetchRankingUpdates }, updates);
      let d: Decision | null = facts.indexedNow ? { decision: 'close', reason: 'Google ya la indexa de nuevo (comprobado en vivo con Search Console).' } : VANITY_GAP.test(o.subject) ? { decision: 'close', reason: 'El número de páginas o de palabras de un rival no es un objetivo: una necesidad, una página.' } : null;
      if (!d) { const slugs = blogTwins(c.db, c.site).map(x => x.slug); d = parseDecision(await call(triagePrompt(c.site, o, facts, audience(c), c.cfg.fixRules ?? c.cfg.rules) + '\nSLUGS: ' + JSON.stringify(slugs)), { ...o, site_url: c.site.url }, { today: mxNow().date, slugs, canImprove: c.cfg.capabilities.includes('improver'), canFix: c.cfg.capabilities.includes('fixer') }); }
      if (!d) throw new Error('invalid decision');
      applyDecision(c.db, o, d); counts[d.decision]++;
    } catch (e) { if (e instanceof LimitError) throw e; c.db.prepare('UPDATE opportunities SET attempts = attempts + 1 WHERE id = ?').run(o.id); if (o.attempts + 1 >= 2) { applyDecision(c.db, o, { decision: 'owner', needs: 'dato', reason: 'El equipo no pudo decidir esta tarea con los datos disponibles; hay que revisarla a mano.', ask: o.hypothesis }); counts.owner++; } }
  }
  for (const q of questions) { let j: any, reply: string; try { reply = await call(questionPrompt(c.site, q)); } catch (e) { if (e instanceof LimitError) throw e; continue; } try { j = extractJson(reply); } catch {}
    if (j?.decision === 'answer' && validQuestionQuote(worktree(), j.file, j.quote)) c.db.prepare("UPDATE questions SET answer = ?, status = 'answered', answered_at = datetime('now'), triaged_at = datetime('now') WHERE id = ?").run('Dato ya publicado en el sitio (' + j.file + '): ' + j.quote, q.id);
    else if (j?.decision === 'drop') c.db.prepare('DELETE FROM questions WHERE id = ?').run(q.id);
    else c.db.prepare("UPDATE questions SET triaged_at = datetime('now'), question = ? WHERE id = ?").run(typeof j?.question === 'string' && j.question.length >= 15 && j.question.length <= 300 ? j.question : q.question, q.id);
    qcount++;
  }
  return `solved ${counts.close + counts.fix + counts.improve + counts.wait} (close ${counts.close}, fix ${counts.fix}, improve ${counts.improve}, wait ${counts.wait}), owner ${counts.owner}, questions ${qcount}`;
}
export function triageTick(db: DatabaseSync, sites: Site[], run: (db: DatabaseSync, agent: string, site: Site, slot: string | null) => Promise<void>, hm: string): number {
  if (hm < '06:00' || hm >= '22:00') return 0; let n = 0;
  for (const site of [...sites].sort((a,b) => sitePriority(a)-sitePriority(b))) if ((db.prepare(`SELECT 1 FROM opportunities WHERE ${pending} LIMIT 1`).get(site.id, ...kinds) || db.prepare("SELECT 1 FROM questions WHERE site_id = ? AND status = 'open' AND triaged_at IS NULL LIMIT 1").get(site.id)) && !db.prepare("SELECT 1 FROM agent_queue WHERE agent = 'triage' AND site_id = ? AND state = 'failed'").get(site.id) && !db.prepare("SELECT 1 FROM agent_runs WHERE agent = 'triage' AND site_id = ? AND started_at >= datetime('now','-2 hours')").get(site.id)) { void run(db, 'triage', site, null); n++; }
  return n;
}
