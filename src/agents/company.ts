import type { DatabaseSync } from 'node:sqlite';
import type { Site } from '../db.ts';
import { agentSites, capable, isEnabled, isPaused, runAgent } from './scheduler.ts';
import { mxNow } from './agents.ts';
import { blogScores } from './blogscore.ts';
import { positions } from '../search.ts';
import { postEffects } from './effects.ts';
import { minTopicScore } from './topicdata.ts';
import { domain } from './answers.ts';

export const SITE_PRIORITY = ['studioyume.mx', 'dizaynseo.com', 'luvory.com.mx', 'vexonmexico.com.mx', 'dizayn.com.mx', 'blockchains.click'];
export const EXPERTS: Record<string, string> = { tecnico: 'SEO técnico', contenido: 'Contenido y keywords', aeo: 'AEO (respuestas directas)', aio: 'AIO (AI Overviews)', geo: 'GEO (asistentes de IA)', sxo: 'SXO (experiencia y conversión)', local: 'SEO local', autoridad: 'Autoridad y PR', competencia: 'Competencia', explorador: 'Explorador (R&D)', medicion: 'Medición', director: 'Director' };
export type Opp = { site_id: number; expert: string; kind: string; subject: string; hypothesis: string; evidence: Record<string, unknown>; kpi: string; impact: number; confidence: number; effort: number; action: string; action_args?: Record<string, unknown> };
export const hostOf = (site: { url: string }) => new URL(site.url).hostname.replace(/^www\./, '');
export const sitePriority = (site: { url: string }): number => { const h = hostOf(site); const i = SITE_PRIORITY.findIndex((p) => h === p); return i < 0 ? SITE_PRIORITY.length : i; };
export const oppScore = (o: { impact: number; confidence: number; effort: number }) => (o.impact * o.confidence) / Math.max(1, o.effort);

export function upsertOpportunity(db: DatabaseSync, o: Opp): 'inserted' | 'updated' | 'reopened' | 'skipped' {
  const existing = db.prepare("SELECT status, updated_at <= datetime('now','-28 days') old FROM opportunities WHERE site_id = ? AND kind = ? AND subject = ?").get(o.site_id, o.kind, o.subject) as any;
  const values = [o.hypothesis, JSON.stringify(o.evidence), o.kpi, o.impact, o.confidence, o.effort, o.action, o.action_args ? JSON.stringify(o.action_args) : null];
  if (!existing) {
    db.prepare('INSERT INTO opportunities (site_id, expert, kind, subject, hypothesis, evidence_json, kpi, impact, confidence, effort, action, action_args) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(o.site_id, o.expert, o.kind, o.subject, ...values);
    return 'inserted';
  }
  const reopen = ['done', 'failed'].includes(existing.status) && existing.old;
  if (existing.status !== 'open' && !reopen) return 'skipped';
  db.prepare(`UPDATE opportunities SET hypothesis = ?, evidence_json = ?, kpi = ?, impact = ?, confidence = ?, effort = ?, action = ?, action_args = ?, updated_at = datetime('now')${reopen ? ", status = 'open', result = NULL, outcome = NULL, measure_at = NULL" : ''} WHERE site_id = ? AND kind = ? AND subject = ?`).run(...values, o.site_id, o.kind, o.subject);
  return reopen ? 'reopened' : 'updated';
}

export function detect(db: DatabaseSync, site: Site, deps = { blogScores, positions }): Opp[] {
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
      if (x.before.position == null || x.now.position == null || x.now.position - x.before.position < 3 || (x.before.clicks < 1 && x.before.impressions < 50)) continue;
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
    if (capable(site, 'writer')) for (const r of db.prepare("SELECT id, slug, query, score FROM topics WHERE site_id = ? AND status = 'new' AND score >= ? ORDER BY score DESC, id LIMIT 3").all(site.id, minTopicScore()) as any[]) add({ expert: 'contenido', kind: 'new_post', subject: r.slug, hypothesis: 'Tema con demanda medida que aún no cubrimos.', evidence: { query: r.query, score: r.score }, kpi: 'clicks', impact: r.score >= 9 ? 4 : 3, confidence: 3, effort: 3, action: 'writer', action_args: { topicId: r.id } });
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
    const rows = db.prepare("SELECT * FROM opportunities WHERE status = 'open' AND action != 'owner'").all() as any[];
    const candidates = rows.flatMap(o => { const site = sites.find(s => s.id === o.site_id); if (!site || !capable(site, o.action) || !isEnabled(db, o.action, site.id)) return []; const { n } = db.prepare("SELECT COUNT(*) n FROM opportunities WHERE site_id = ? AND status IN ('running','done','failed') AND date(updated_at) = date('now')").get(site.id) as { n: number }; return n < maxPerSiteDay() ? [{ o, site }] : []; });
    candidates.sort((a, b) => oppScore(b.o) - oppScore(a.o) || sitePriority(a.site) - sitePriority(b.site) || a.o.id - b.o.id);
    const candidate = candidates[0]; if (!candidate) return record('nothing to do');
    const { o, site } = candidate;
    db.prepare("UPDATE opportunities SET status = 'running', updated_at = datetime('now') WHERE id = ?").run(o.id);
    const since = new Date().toISOString().replace('T', ' ').slice(0, 19);
    try { await deps.run(db, o.action, site, null, o.action_args ? JSON.parse(o.action_args) : undefined); } catch {}
    const run = db.prepare('SELECT status, output, error FROM agent_runs WHERE agent = ? AND site_id = ? AND started_at >= ? ORDER BY id DESC LIMIT 1').get(o.action, site.id, since) as any;
    let status: string;
    if (run?.status === 'ok') {
      status = 'done'; const measure = ['improver', 'writer'].includes(o.action) && !(run.output ?? '').startsWith('skipped');
      db.prepare(`UPDATE opportunities SET status = 'done', result = ?, measure_at = ${measure ? "datetime('now','+28 days')" : 'NULL'}, updated_at = datetime('now') WHERE id = ?`).run((run.output ?? '').slice(0, 500), o.id);
    } else if (!run || run.status === 'limited') { status = 'open'; db.prepare("UPDATE opportunities SET status = 'open', updated_at = datetime('now') WHERE id = ?").run(o.id); }
    else { status = 'failed'; db.prepare("UPDATE opportunities SET status = 'failed', result = ?, updated_at = datetime('now') WHERE id = ?").run((run.error ?? 'failed').slice(0, 500), o.id); }
    return record(`dispatched ${o.kind} ${o.subject} on ${hostOf(site)}: ${status}`);
  } finally { busy = false; }
}
