import type { DatabaseSync } from 'node:sqlite';
import type { Site } from '../db.ts';
import { agentSites, capable, isEnabled, isPaused, runAgent } from './scheduler.ts';
import { mxNow } from './agents.ts';
import { blogScores } from './blogscore.ts';
import { positions } from '../search.ts';
import { battle } from '../gaps.ts';
import { postEffects } from './effects.ts';
import { minTopicScore } from './topicdata.ts';
import { domain } from './answers.ts';

export const VANITY_GAP = /has \d+ pages on this topic|'s page has \d+ words/;
export const SITE_PRIORITY = ['studioyume.mx', 'dizaynseo.com', 'luvory.com.mx', 'vexonmexico.com.mx', 'dizayn.com.mx', 'blockchains.click'];
export const EXPERTS: Record<string, string> = { tecnico: 'SEO técnico', contenido: 'Contenido y keywords', aeo: 'AEO (respuestas directas)', aio: 'AIO (AI Overviews)', geo: 'GEO (asistentes de IA)', sxo: 'SXO (experiencia y conversión)', local: 'SEO local', autoridad: 'Autoridad y PR', competencia: 'Competencia', explorador: 'Explorador (R&D)', medicion: 'Medición', director: 'Director' };
export type Opp = { site_id: number; expert: string; kind: string; subject: string; hypothesis: string; evidence: Record<string, unknown>; kpi: string; impact: number; confidence: number; effort: number; action: string; action_args?: Record<string, unknown> };
export const hostOf = (site: { url: string }) => new URL(site.url).hostname.replace(/^www\./, '');
export const sitePriority = (site: { url: string }): number => { const h = hostOf(site); const i = SITE_PRIORITY.findIndex((p) => h === p); return i < 0 ? SITE_PRIORITY.length : i; };
export const oppScore = (o: { impact: number; confidence: number; effort: number }) => (o.impact * o.confidence) / Math.max(1, o.effort);

export function upsertOpportunity(db: DatabaseSync, o: Opp): 'inserted' | 'updated' | 'reopened' | 'skipped' {
  const existing = db.prepare("SELECT status, triaged_at, updated_at <= datetime('now','-28 days') old FROM opportunities WHERE site_id = ? AND kind = ? AND subject = ?").get(o.site_id, o.kind, o.subject) as any;
  const values = [o.hypothesis, JSON.stringify(o.evidence), o.kpi, o.impact, o.confidence, o.effort, o.action, o.action_args ? JSON.stringify(o.action_args) : null];
  if (!existing) {
    db.prepare('INSERT INTO opportunities (site_id, expert, kind, subject, hypothesis, evidence_json, kpi, impact, confidence, effort, action, action_args) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(o.site_id, o.expert, o.kind, o.subject, ...values);
    return 'inserted';
  }
  const reopen = ['done', 'failed'].includes(existing.status) && existing.old;
  if (existing.status !== 'open' && !reopen) return 'skipped';
  if (!reopen && existing.triaged_at) { db.prepare("UPDATE opportunities SET hypothesis = ?, evidence_json = ?, kpi = ?, impact = ?, confidence = ?, effort = ?, updated_at = datetime('now') WHERE site_id = ? AND kind = ? AND subject = ?").run(...values.slice(0, 6), o.site_id, o.kind, o.subject); return 'updated'; }
  db.prepare(`UPDATE opportunities SET hypothesis = ?, evidence_json = ?, kpi = ?, impact = ?, confidence = ?, effort = ?, action = ?, action_args = ?, updated_at = datetime('now')${reopen ? ", status = 'open', result = NULL, outcome = NULL, measure_at = NULL, attempts = 0, snooze_until = NULL, triaged_at = NULL, kit = NULL, owner_needs = NULL, owner_ask = NULL" : ''} WHERE site_id = ? AND kind = ? AND subject = ?`).run(...values, o.site_id, o.kind, o.subject);
  return reopen ? 'reopened' : 'updated';
}

const round1 = (n: number) => Math.round(n * 10) / 10;
export function aeoRows(db: DatabaseSync, siteId: number): { slug: string; query: string; i: number; pos: number; page: string }[] {
  const rows = db.prepare("SELECT query, page, SUM(impressions) i, SUM(impressions * position) / SUM(impressions) pos FROM metrics WHERE site_id = ? AND source = 'gsc' AND page != '' AND query != '' AND date >= date('now','-28 days') GROUP BY query, page HAVING i >= 30 AND pos BETWEEN 3 AND 15 ORDER BY i DESC LIMIT 200").all(siteId) as { query: string; page: string; i: number; pos: number }[];
  const seen = new Set<string>();
  return rows.flatMap(r => {
    if (!/^(c[oó]mo|qu[eé]|cu[aá]nt[oa]s?|cu[aá]l(es)?|d[oó]nde|por ?qu[eé]|cu[aá]ndo|qui[eé]n|how|what|which|where|why|when|can|does|is)\b/i.test(r.query)) return [];
    let path: string; try { path = new URL(r.page, 'https://example.com').pathname; } catch { return []; }
    const slug = path.match(/^\/(?:en\/)?blog\/([^/]+)\/?$/)?.[1];
    if (!slug || seen.has(slug)) return [];
    seen.add(slug); return [{ ...r, slug }];
  });
}
export function expertWeight(db: DatabaseSync, expert: string): number {
  const r = db.prepare("SELECT COALESCE(SUM(outcome = 'better'),0) better, COALESCE(SUM(outcome = 'worse'),0) worse FROM opportunities WHERE expert = ? AND outcome IS NOT NULL AND updated_at >= datetime('now','-56 days')").get(expert) as { better: number; worse: number };
  return Math.min(1.5, Math.max(0.5, 1 + 0.1 * (r.better - r.worse)));
}
export function detect(db: DatabaseSync, site: Site, deps = { blogScores, positions, battle }): Opp[] {
  const out: Opp[] = [];
  const add = (o: Omit<Opp, 'site_id'>) => out.push({ site_id: site.id, ...o });
  try {
    if (capable(site, 'improver')) for (const r of deps.blogScores(db, site)) {
      if (r.action !== 'retitle' && r.action !== 'improve') continue;
      const retitle = r.action === 'retitle';
      add({ expert: retitle ? 'sxo' : 'contenido', kind: r.action, subject: r.slug, hypothesis: retitle ? 'Muchas impresiones y casi sin clics: un title y meta mejores suben el CTR.' : 'Está en página 2: completar lo que falta puede subirla a página 1.', evidence: { impressions: r.impressions, clicks: r.clicks, position: r.position, topQuery: r.topQuery, reasons: r.reasons }, kpi: retitle ? 'ctr' : 'clicks', impact: retitle ? 3 : 4, confidence: retitle ? 4 : 3, effort: retitle ? 1 : 2, action: 'improver', action_args: { slug: r.slug } });
    }
  } catch {}
  try {
    for (const x of deps.positions(db, site.id)?.down ?? []) {
      if (x.before.position == null || x.now.position == null || x.now.position - x.before.position < 3 || (x.before.clicks < 1 && (x.before.impressions < 50 || x.before.position > 30))) continue;
      const page = (db.prepare("SELECT page, SUM(impressions) i FROM metrics WHERE site_id = ? AND source = 'gsc' AND query = ? AND page != '' AND date >= date('now','-28 days') GROUP BY page ORDER BY i DESC LIMIT 1").get(site.id, x.key) as { page: string } | undefined)?.page;
      const slug = page ? new URL(page).pathname.match(/^\/blog\/([^/]+)\/?$/)?.[1] : undefined;
      add({ expert: 'contenido', kind: 'rank_drop', subject: x.key, hypothesis: 'Cayó más de 3 posiciones en una búsqueda que traía visitas.', evidence: { query: x.key, before: x.before, now: x.now, page }, kpi: 'position', impact: 4, confidence: 3, effort: 2, action: slug && capable(site, 'improver') ? 'improver' : 'owner', action_args: slug ? { slug } : undefined });
    }
  } catch {}
  try {
    for (const r of db.prepare("SELECT url, dropped_at FROM index_status WHERE site_id = ? AND dropped_at IS NOT NULL AND dropped_at >= datetime('now','-7 days')").all(site.id) as any[]) add({ expert: 'tecnico', kind: 'deindexed', subject: r.url, hypothesis: 'Google sacó esta página del índice: revisar por qué antes de que pierda todo su tráfico.', evidence: { dropped_at: r.dropped_at }, kpi: 'indexed', impact: 5, confidence: 4, effort: 1, action: 'owner' });
  } catch {}
  try {
    if (capable(site, 'fixer')) { const { n } = db.prepare("SELECT COUNT(*) n FROM findings WHERE site_id = ? AND status = 'open' AND severity IN ('warn','critical')").get(site.id) as { n: number }; if (n >= 1) add({ expert: 'tecnico', kind: 'findings', subject: 'open-findings', hypothesis: 'Hay problemas técnicos abiertos que el fixer puede corregir.', evidence: { open: n }, kpi: 'findings', impact: 3, confidence: 4, effort: 2, action: 'fixer' }); }
  } catch {}
  try {
    if (capable(site, 'writer')) for (const r of db.prepare("SELECT id, slug, query, score FROM topics WHERE site_id = ? AND status = 'new' AND score >= ? AND NOT EXISTS (SELECT 1 FROM opportunities o WHERE o.site_id = topics.site_id AND o.kind = 'new_post' AND o.subject = topics.slug AND o.snooze_until > datetime('now')) ORDER BY score DESC, id LIMIT 3").all(site.id, minTopicScore()) as any[]) add({ expert: 'contenido', kind: 'new_post', subject: r.slug, hypothesis: 'Tema con demanda medida que aún no cubrimos.', evidence: { query: r.query, score: r.score }, kpi: 'clicks', impact: r.score >= 9 ? 4 : 3, confidence: 3, effort: 3, action: 'writer', action_args: { topicId: r.id } });
  } catch {}
  try {
    const rows = db.prepare('SELECT question, named, cited_json, recommended_json FROM ai_answers WHERE site_id = ? ORDER BY checked_at DESC').all(site.id) as any[];
    const questions = new Map<string, any[]>();
    for (const r of rows) { const q = questions.get(r.question) ?? []; if (q.length < 2) q.push(r); questions.set(r.question, q); }
    const rivals = new Set((db.prepare('SELECT domain FROM competitor_candidates WHERE site_id = ?').all(site.id) as { domain: string }[]).map(r => domain('https://' + r.domain)));
    const sources = new Map<string, string[]>();
    for (const [question, [latest, previous]] of questions) {
      if (latest.named === 0 && previous?.named === 1) add({ expert: 'geo', kind: 'ai_lost', subject: question, hypothesis: 'Un asistente de IA nos nombraba en esta pregunta y ya no.', evidence: { question, recommended: JSON.parse(latest.recommended_json) }, kpi: 'share_of_answer', impact: 4, confidence: 3, effort: 3, action: 'owner' });
      if (latest.named !== 0) continue;
      for (const d of new Set<string>((JSON.parse(latest.cited_json) as string[]).map(domain))) { if (!d || d === domain(site.url) || rivals.has(d)) continue; const examples = sources.get(d) ?? []; examples.push(question); sources.set(d, examples); }
    }
    for (const [d, questions] of sources) if (questions.length >= 2) add({ expert: 'geo', kind: 'geo_source', subject: d, hypothesis: 'Los asistentes de IA citan este sitio en preguntas donde no aparecemos: conseguir estar listados o mencionados ahí.', evidence: { questions: questions.length, examples: questions.slice(0, 3) }, kpi: 'share_of_answer', impact: 3, confidence: 2, effort: 3, action: 'owner' });
  } catch {}
  try {
    if (capable(site, 'improver')) for (const r of aeoRows(db, site.id)) {
      if (out.some(o => o.subject === r.slug && (o.kind === 'retitle' || o.kind === 'improve'))) continue;
      add({ expert: 'aeo', kind: 'answer_block', subject: r.slug, hypothesis: 'Una pregunta real con impresiones llega a este post: una respuesta directa bajo un H2 con la pregunta puede ganar el fragmento y la cita en IA.', evidence: { query: r.query, impressions: r.i, position: round1(r.pos), page: r.page }, kpi: 'ctr', impact: 3, confidence: 3, effort: 1, action: 'improver', action_args: { slug: r.slug, query: r.query, reasons: [`Agrega un H2 que sea la pregunta "${r.query}" y debajo una respuesta directa y autocontenida de 40 a 60 palabras con datos propios del negocio; luego el detalle. Search Console 28 días: ${r.i} impresiones, posición ${round1(r.pos)}.`] } });
    }
  } catch {}
  try {
    const rows = db.prepare("SELECT page, SUM(impressions) i, SUM(clicks) c, SUM(impressions * position) / SUM(impressions) pos FROM metrics WHERE site_id = ? AND source = 'gsc_page' AND page != '' AND date >= date('now','-28 days') GROUP BY page HAVING i >= 200 AND pos <= 8 ORDER BY i DESC").all(site.id) as { page: string; i: number; c: number; pos: number }[];
    for (const r of rows.filter(r => { try { return !new URL(r.page, site.url).pathname.includes('/blog/') && r.c / r.i < 0.015; } catch { return false; } }).slice(0, 5)) add({ expert: 'sxo', kind: 'selling_ctr', subject: r.page, hypothesis: 'Página que vende con buena posición y casi sin clics: el title y la meta no convencen.', evidence: { impressions: r.i, clicks: r.c, position: round1(r.pos) }, kpi: 'ctr', impact: 4, confidence: 3, effort: 1, action: 'owner' });
  } catch {}
  let b: ReturnType<typeof battle> = null;
  try { b = deps.battle(db, site); } catch {}
  try {
    const r = b?.reviews;
    if (r && !r.own && r.rivals.length) add({ expert: 'local', kind: 'maps_missing', subject: 'google-maps', hypothesis: 'El negocio no aparece en Google Maps para sus búsquedas y los rivales sí.', evidence: { rivals: r.rivals.slice(0, 3) }, kpi: 'maps', impact: 5, confidence: 3, effort: 2, action: 'owner' });
    if (r?.own && r.rivals[0] && (r.rivals[0].reviews ?? 0) > (r.own.reviews ?? 0) * 1.5) add({ expert: 'local', kind: 'reviews_gap', subject: 'google-reviews', hypothesis: 'Las reseñas son la palanca #1 de Maps (Whitespark 2026): el rival líder tiene muchas más.', evidence: { own: r.own, leader: r.rivals[0], missing: (r.rivals[0].reviews ?? 0) - (r.own.reviews ?? 0) }, kpi: 'reviews', impact: 4, confidence: 3, effort: 2, action: 'owner' });
  } catch {}
  try {
    for (const a of (b?.actions ?? []).filter(a => !/maps|review|reseñ/i.test(a.text) && !VANITY_GAP.test(a.text)).slice(0, 5)) add({ expert: 'competencia', kind: 'win', subject: a.text.slice(0, 120), hypothesis: a.fix, evidence: { text: a.text }, kpi: 'position', impact: 3, confidence: 2, effort: 3, action: 'owner' });
  } catch {}
  try {
    for (const r of db.prepare("SELECT e.subject url, s.url rival FROM events e JOIN sites s ON s.id = e.site_id WHERE s.kind = 'competitor' AND s.parent_site_id = ? AND e.type = 'page.new' AND e.created_at >= datetime('now','-7 days') LIMIT 10").all(site.id) as { url: string; rival: string }[]) add({ expert: 'competencia', kind: 'rival_new_page', subject: r.url, hypothesis: 'Un rival publicó una página nueva: revisar si cubre una necesidad que nosotros no.', evidence: { rival: r.rival }, kpi: 'position', impact: 2, confidence: 2, effort: 2, action: 'owner' });
  } catch {}
  return out;
}

export function measureOutcomes(db: DatabaseSync, siteId: number, effects = postEffects): number {
  const rows = db.prepare("SELECT * FROM opportunities WHERE site_id = ? AND status = 'done' AND action IN ('improver','writer') AND outcome IS NULL AND measure_at IS NOT NULL AND measure_at <= datetime('now')").all(siteId) as any[];
  let count = 0;
  for (const o of rows) {
    const slug = (o.action_args ? JSON.parse(o.action_args).slug : undefined) ?? (o.action === 'writer' ? o.subject : undefined);
    const effect = effects(db, siteId).find(e => e.slug === slug);
    if (!effect || effect.verdict === 'measuring') db.prepare("UPDATE opportunities SET measure_at = datetime('now','+7 days') WHERE id = ?").run(o.id);
    else { db.prepare('UPDATE opportunities SET outcome = ? WHERE id = ?').run(effect.verdict, o.id); count++; }
  }
  return count;
}
export function todayTokens(db: DatabaseSync): number { return (db.prepare("SELECT COALESCE(SUM(tokens_in + tokens_out),0) n FROM agent_runs WHERE date(started_at) = date('now')").get() as { n: number }).n; }
export function dailyBudget(): number { const n = Number(process.env.COMPANY_DAILY_TOKENS); return Number.isFinite(n) && n > 0 ? n : 40_000_000; }
export function maxPerSiteDay(): number { const n = Number(process.env.COMPANY_MAX_PER_SITE_DAY); return Number.isInteger(n) && n >= 1 && n <= 20 ? n : 4; }
export const DISPATCH_EVERY_MS = 2 * 3600_000;
export let lastDispatch: { at: number; result: string } | null = null;
let lastAt = 0, busy = false;
export const resetDispatch = () => { lastAt = 0; busy = false; };
export async function dispatchTick(db: DatabaseSync, deps = { run: runAgent, now: Date.now(), detect, measureOutcomes }): Promise<string> {
  if (busy) return 'busy';
  if (deps.now - lastAt < DISPATCH_EVERY_MS) return 'not yet';
  const record = (result: string) => { lastDispatch = { at: deps.now, result }; return result; };
  if (isPaused(db)) return record('paused');
  const hm = mxNow(new Date(deps.now)).hm;
  if (hm >= '01:00' && hm < '06:00') return record('daily chain window');
  if (db.prepare("SELECT 1 FROM agent_runs WHERE status = 'running' LIMIT 1").get()) return record('agent running');
  lastAt = deps.now; busy = true;
  try {
    const sites = agentSites(db).sort((a, b) => sitePriority(a) - sitePriority(b));
    for (const site of sites) { for (const o of deps.detect(db, site)) upsertOpportunity(db, o); deps.measureOutcomes(db, site.id); }
    if (todayTokens(db) >= dailyBudget()) return record('budget reached');
    const rows = db.prepare("SELECT * FROM opportunities WHERE status = 'open' AND action != 'owner' AND (snooze_until IS NULL OR snooze_until <= datetime('now'))").all() as any[];
    const candidates = rows.flatMap(o => { const site = sites.find(s => s.id === o.site_id); if (!site || !capable(site, o.action) || !isEnabled(db, o.action, site.id)) return []; const { n } = db.prepare("SELECT COUNT(*) n FROM opportunities WHERE site_id = ? AND status IN ('running','done','failed') AND date(updated_at) = date('now')").get(site.id) as { n: number }; return n < maxPerSiteDay() ? [{ o, site }] : []; });
    const weights = new Map<string, number>();
    for (const { o } of candidates) if (!weights.has(o.expert)) weights.set(o.expert, expertWeight(db, o.expert));
    candidates.sort((a, b) => oppScore(b.o) * weights.get(b.o.expert)! - oppScore(a.o) * weights.get(a.o.expert)! || sitePriority(a.site) - sitePriority(b.site) || a.o.id - b.o.id);
    const candidate = candidates[0]; if (!candidate) return record('nothing to do');
    const { o, site } = candidate;
    db.prepare("UPDATE opportunities SET status = 'running', updated_at = datetime('now') WHERE id = ?").run(o.id);
    const since = new Date().toISOString().replace('T', ' ').slice(0, 19);
    try { await deps.run(db, o.action, site, null, o.action_args ? JSON.parse(o.action_args) : undefined); } catch {}
    const run = db.prepare('SELECT status, output, error FROM agent_runs WHERE agent = ? AND site_id = ? AND started_at >= ? ORDER BY id DESC LIMIT 1').get(o.action, site.id, since) as any;
    let status: string;
    if (run?.status === 'ok' && (run.output ?? '').startsWith('skipped')) {
      lastAt = 0; status = 'open'; const until = run.output.match(/until (\d{4}-\d{2}-\d{2})/)?.[1];
      db.prepare("UPDATE opportunities SET status = 'open', result = ?, snooze_until = COALESCE(?, datetime('now','+7 days')), updated_at = datetime('now') WHERE id = ?").run(run.output.slice(0, 500), until ?? null, o.id);
    } else if (run?.status === 'ok' && o.action === 'fixer' && o.triaged_at && /^(no changes|those findings are no longer open)/i.test(run.output ?? '')) {
      status = o.attempts >= 2 ? 'failed' : 'open';
      db.prepare("UPDATE opportunities SET status = ?, attempts = attempts + 1, action = CASE WHEN ? = 'open' THEN 'owner' ELSE action END, triaged_at = CASE WHEN ? = 'open' THEN NULL ELSE triaged_at END, result = ?, updated_at = datetime('now') WHERE id = ?").run(status, status, status, (run.output ?? '').slice(0, 500), o.id);
    } else if (run?.status === 'ok') {
      if (o.action === 'fixer' && o.kind !== 'findings') db.prepare("UPDATE findings SET status = 'resolved', resolved_at = datetime('now') WHERE site_id = ? AND ref = ?").run(site.id, 'opp:' + o.id);
      status = 'done'; const measure = ['improver', 'writer'].includes(o.action) && !(run.output ?? '').startsWith('skipped');
      db.prepare(`UPDATE opportunities SET status = 'done', result = ?, measure_at = ${measure ? "datetime('now','+28 days')" : 'NULL'}, updated_at = datetime('now') WHERE id = ?`).run((run.output ?? '').slice(0, 500), o.id);
    } else if (!run || run.status === 'limited') { status = 'open'; db.prepare("UPDATE opportunities SET status = 'open', updated_at = datetime('now') WHERE id = ?").run(o.id); }
    else if (o.attempts === 0) { status = 'open'; db.prepare("UPDATE opportunities SET status = 'open', attempts = 1, result = ?, snooze_until = datetime('now','+1 day'), updated_at = datetime('now') WHERE id = ?").run((run.error ?? 'failed').slice(0, 500), o.id); }
    else { status = 'failed'; db.prepare("UPDATE opportunities SET status = 'failed', result = ?, updated_at = datetime('now') WHERE id = ?").run((run.error ?? 'failed').slice(0, 500), o.id); }
    return record(`dispatched ${o.kind} ${o.subject} on ${hostOf(site)}: ${status}`);
  } finally { busy = false; }
}
