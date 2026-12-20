import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import type { DatabaseSync } from 'node:sqlite';
import type { Site } from '../db.ts';
import { ask, audience, mxNow, weeklySummary, stripDerived, LimitError, type AgentFn } from './agents.ts';
import { sendAlert } from '../alert.ts';
import { aiSummary } from './ai.ts';
import { positions } from '../search.ts';
import { postEffects, effectsSummary } from './effects.ts';
import { EXPERTS, hostOf, todayTokens, dailyBudget } from './company.ts';
import { extractJson } from './runner.ts';
import { explorerAgent, authorityAgent } from './explorer.ts';
import { triageAgent } from './triage.ts';
import { kitsAgent } from './kits.ts';

export const RUBRIC = readFileSync(new URL('./templates/director.md', import.meta.url), 'utf8');
export const PASS_SCORE = 8;
export type Verdict = { verdict: 'ok' | 'reject'; score: number; strengths: string[]; issues: string[]; top3: string[]; at: string };

export function parseVerdict(text: string): Verdict {
  const j = extractJson<any>(text);
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('no JSON object');
  const n = Number(j.score), score = Number.isNaN(n) ? 0 : Math.max(0, Math.min(10, Math.round(n)));
  const strings = (v: unknown, cap: number): string[] => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, cap) : [];
  return { verdict: j.verdict === 'ok' && score >= PASS_SCORE ? 'ok' : 'reject', score, strengths: strings(j.strengths, 3), issues: strings(j.issues, 8), top3: strings(j.top3, 3), at: new Date().toISOString() };
}
export function directorPrompt(site: Site, a: { kind: string; title: string; payload_json: string; diff: string }, brief: string, derived: string[] = [], today = mxNow().date, sellingSeoPaths: string[] = []): string {
  let p: any; try { p = JSON.parse(a.payload_json) ?? {}; } catch { p = {}; }
  const { diff, removed } = stripDerived(a.diff, derived);
  let ordered = diff.split(/(?=^diff --git )/m).sort((a, b) => Number(/^diff --git a\/\S*\bsitemap\.xml /m.test(a)) - Number(/^diff --git a\/\S*\bsitemap\.xml /m.test(b))).join('');
  if (typeof p.publishAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.publishAt) && p.publishAt > today) ordered = ordered.split(p.publishAt).join(today);
  const omitted = Math.max(0, ordered.length - 60000);
  const shown = ordered.slice(0, 60000) + (omitted ? `\n[diff cortado: faltan ${omitted} caracteres; no rechaces por lo que no se ve]` : '');
  const type = a.kind === 'post' ? (a.title.startsWith('New post: ') ? 'post nuevo' : 'actualización de un post existente') : 'cambio';
  return `${RUBRIC}\n\nSITIO: ${site.url}\nTIPO: ${a.kind} (${type})\nTÍTULO: ${a.title.replace(/^(New post|Update|Improve): /, '')}\nCONSULTA PRINCIPAL: ${p.query ?? p.slug ?? ''}\n${brief}\nHOY: ${today}. La fecha de publicación la pone el código al publicar: no la juzgues.${removed.length ? `\nArchivos generados que no se muestran: ${removed.join(', ').slice(0, 400)}` : ''}${sellingSeoPaths.some((f) => a.diff.includes('a/' + f)) ? `\nAUTORIZACIÓN DEL DUEÑO (2026-12-20): en ${sellingSeoPaths.join(', ')} este fix puede cambiar SOLO el title SEO, la meta description y el texto de preguntas frecuentes existentes de páginas de venta. El código ya comprobó que nada más cambió. NO apliques el rechazo automático por tocar página de producto; juzga si responde mejor la búsqueda con datos del repo. Sigue siendo 0 si inventa precios, capacidades o especificaciones, o si promete posiciones o resultados.` : ''}\nDIFF (lo que se publicaría):\n${shown}`;
}
export function applyVerdict(db: DatabaseSync, approvalId: number, v: Verdict): 'ok' | 'retry' | 'rejected' {
  const a = db.prepare('SELECT * FROM approvals WHERE id = ?').get(approvalId) as any;
  if (!a || a.status !== 'pending') return 'ok';
  const p = JSON.parse(a.payload_json); p.director = v;
  db.prepare('UPDATE approvals SET payload_json = ? WHERE id = ?').run(JSON.stringify(p), approvalId);
  if (v.verdict !== 'reject') return 'ok';
  const note = `Director ${v.score}/10: ${v.issues.join('; ')}`;
  db.prepare("UPDATE approvals SET status = 'rejected', decided_at = datetime('now'), note = ? WHERE id = ?").run(note.slice(0, 1000), approvalId);
  const duplicate = /canibali|cannibali/i.test(v.issues.join(' '));
  const topicId = typeof p.topicId === 'number' ? p.topicId : null;
  const tries = (db.prepare("SELECT COUNT(*) n FROM approvals WHERE site_id = ? AND json_extract(payload_json,'$.director.verdict') = 'reject' AND created_at >= datetime('now','-30 days') AND ((? IS NOT NULL AND json_extract(payload_json,'$.topicId') = ?) OR (? IS NULL AND json_extract(payload_json,'$.slug') IS ?))").get(a.site_id, topicId, topicId, topicId, p.slug ?? null) as { n: number }).n;
  const fixOpp = a.kind === 'fix' ? db.prepare("SELECT id, attempts FROM opportunities WHERE site_id = ? AND result LIKE ?").get(a.site_id, `fix batch approval #${approvalId}:%`) as any : null;
  const fixTries = a.kind === 'fix' && !fixOpp ? (db.prepare("SELECT COUNT(*) n FROM approvals WHERE site_id = ? AND kind = 'fix' AND json_extract(payload_json,'$.director.verdict') = 'reject' AND created_at >= datetime('now','-3 days')").get(a.site_id) as { n: number }).n : 0;
  const retry = !duplicate && (a.kind === 'fix' ? (fixOpp ? fixOpp.attempts < 1 : fixTries < 3) : tries < 2) && v.issues.length > 0;
  if (topicId !== null) db.prepare('UPDATE topics SET status = ? WHERE id = ? AND site_id = ?').run(retry ? 'new' : 'rejected', topicId, a.site_id);
  const pattern = a.kind === 'fix' ? `fix batch approval #${approvalId}:%` : `draft #${approvalId} %`;
  if (retry) db.prepare("UPDATE opportunities SET status = 'open', attempts = attempts + 1, measure_at = NULL, snooze_until = NULL, result = ?, updated_at = datetime('now') WHERE site_id = ? AND result LIKE ?").run(note.slice(0, 500), a.site_id, pattern);
  if (retry && fixOpp) db.prepare("UPDATE findings SET status = 'open', resolved_at = NULL WHERE site_id = ? AND ref = ?").run(a.site_id, 'opp:' + fixOpp.id);
  if (!retry) db.prepare("UPDATE opportunities SET status = ?, measure_at = NULL, result = ?, updated_at = datetime('now') WHERE site_id = ? AND result LIKE ?").run(duplicate ? 'dismissed' : 'failed', note.slice(0, 500), a.site_id, pattern);
  return retry ? 'retry' : 'rejected';
}
export const directorAgent: AgentFn = async (c) => {
  const rows = c.db.prepare("SELECT * FROM approvals WHERE site_id = ? AND status = 'pending' AND kind IN ('post','fix') AND json_extract(payload_json, '$.director') IS NULL ORDER BY id LIMIT 5").all(c.site.id) as any[];
  if (!rows.length) return 'nothing to review';
  const out: string[] = [];
  for (const a of rows) {
    const prompt = directorPrompt(c.site, a, audience(c), c.cfg?.derivedPaths ?? [], undefined, c.cfg?.sellingSeoPaths ?? []);
    const review = (prompt: string) => ask(c, { role: 'director', cwd: tmpdir(), tools: ['WebSearch', 'WebFetch'], maxTurns: 8, timeoutMs: 900_000, prompt });
    let v: Verdict; try { v = parseVerdict(await review(prompt)); } catch (e) { if (e instanceof LimitError) throw e; // out of quota is not a verdict: the draft stays pending and is reviewed later
      v = { verdict: 'reject', score: 0, strengths: [], issues: ['El Director no devolvió un veredicto legible.'], top3: [], at: new Date().toISOString() }; }
    if (v.verdict === 'reject' && !v.issues.length) {
      try { v = parseVerdict(await review(prompt + '\nTu respuesta anterior rechazó sin decir por qué. Responde de nuevo con issues concretos.')); } catch (e) { if (e instanceof LimitError) throw e; /* retain first verdict */ }
      if (v.verdict === 'reject' && !v.issues.length) v.issues = ['El Director no explicó el rechazo.'];
    }
    const fromOpp = a.kind === 'fix' && !!c.db.prepare("SELECT 1 FROM opportunities WHERE site_id = ? AND result LIKE ?").get(c.site.id, `fix batch approval #${a.id}:%`);
    const result = applyVerdict(c.db, a.id, v); out.push(`#${a.id} ${v.verdict} ${v.score}/10`);
    if (result === 'retry' && a.kind === 'fix' && !fromOpp) {
      let p: any = {}; try { p = JSON.parse(a.payload_json); } catch { /* no ids */ }
      const ids = Array.isArray(p.fixed) ? p.fixed.filter((x: unknown): x is number => typeof x === 'number') : [];
      if (ids.length) { const { runAgent } = await import('./scheduler.ts'); void runAgent(c.db, 'fixer', c.site, null, { ids }); }
    }
    if (v.verdict === 'reject') await sendAlert(`🧑‍⚖️ Director rechazó ${a.title} (${v.score}/10) en ${hostOf(c.site)}: ${v.issues.slice(0, 3).join(' · ')}${result === 'retry' ? ' (se reintenta con estas correcciones)' : ''}`);
  }
  return out.join('; ');
};
export function scorecard(db: DatabaseSync, siteId: number, formsSince?: string) {
  const experts: Record<string, { open: number; done: number; failed: number; better: number; same: number; worse: number }> = {};
  for (const r of db.prepare("SELECT expert, SUM(status = 'open') open, SUM(status = 'done' AND updated_at >= datetime('now','-7 days')) done, SUM(status = 'failed' AND updated_at >= datetime('now','-7 days')) failed, SUM(outcome = 'better') better, SUM(outcome = 'same') same, SUM(outcome = 'worse') worse FROM opportunities WHERE site_id = ? GROUP BY expert").all(siteId) as any[]) {
    experts[r.expert] = { open: r.open, done: r.done, failed: r.failed, better: r.better ?? 0, same: r.same ?? 0, worse: r.worse ?? 0 };
  }
  const gate = db.prepare("SELECT COUNT(*) reviewed, COALESCE(SUM(json_extract(payload_json,'$.director.verdict') = 'ok'),0) passed, COALESCE(SUM(json_extract(payload_json,'$.director.verdict') = 'reject'),0) rejected, COALESCE(AVG(json_extract(payload_json,'$.director.score')),0) avgScore FROM approvals WHERE site_id = ? AND datetime(json_extract(payload_json,'$.director.at')) >= datetime('now','-7 days')").get(siteId);
  const tokens: Record<string, number> = {};
  for (const r of db.prepare("SELECT agent, SUM(tokens_in + tokens_out) n FROM agent_runs WHERE site_id = ? AND started_at >= datetime('now','-7 days') GROUP BY agent").all(siteId) as any[]) tokens[r.agent] = r.n;
  let search = null, ai = null, effects = null;
  try { search = weeklySummary(db, siteId).totals; } catch {}
  try { ai = aiSummary(db, siteId, formsSince); } catch {}
  try { effects = effectsSummary(postEffects(db, siteId)).counts; } catch {}
  let top3: { targets: number; inTop3: number; inTop10: number } | null = null;
  try { const yours = positions(db, siteId)?.yours; if (yours) top3 = { targets: yours.length, inTop3: yours.filter(r => r.now.position != null && r.now.position <= 3).length, inTop10: yours.filter(r => r.now.position != null && r.now.position <= 10).length }; } catch {}
  const answers = db.prepare("SELECT COUNT(*) questions, COALESCE(SUM(named = 1),0) named FROM ai_answers a WHERE site_id = ? AND rowid = (SELECT rowid FROM ai_answers b WHERE b.site_id = a.site_id AND b.question = a.question ORDER BY checked_at DESC, rowid DESC LIMIT 1)").get(siteId);
  const ownerTodo = (db.prepare("SELECT COUNT(*) n FROM opportunities WHERE site_id = ? AND status = 'open' AND action = 'owner' AND triaged_at IS NOT NULL").get(siteId) as { n: number }).n;
  const ownerTasks = db.prepare("SELECT subject, kind, owner_needs, owner_ask FROM opportunities WHERE site_id = ? AND status = 'open' AND action = 'owner' AND triaged_at IS NOT NULL LIMIT 10").all(siteId);
  const teamSolved = (db.prepare("SELECT COUNT(*) n FROM opportunities WHERE site_id = ? AND triaged_at >= datetime('now','-7 days') AND (status = 'dismissed' OR action != 'owner')").get(siteId) as any).n;
  const waitingTriage = (db.prepare("SELECT COUNT(*) n FROM opportunities WHERE site_id = ? AND status = 'open' AND action = 'owner' AND triaged_at IS NULL").get(siteId) as any).n;
  const visitsMeasuredSince = (db.prepare('SELECT MIN(date) d FROM ai_traffic WHERE site_id = ?').get(siteId) as any).d;
  return { experts, gate, tokens, search, ai, answers, effects, ownerTodo, ownerTasks, teamSolved, waitingTriage, visitsMeasuredSince, top3 };
}
export const boardAgent: AgentFn = async (c) => {
  const day = mxNow().date, data = scorecard(c.db, c.site.id, c.cfg?.clarity?.formsSince);
  const text = await ask(c, { role: 'director', cwd: tmpdir(), tools: [], maxTurns: 2, timeoutMs: 600_000, prompt: `Eres el Director de la agencia que lleva ${c.site.url}. Escribe en español la junta semanal para el dueño, máximo 350 palabras, sin markdown pesado:
1) KPIs de la semana (clics no-marca, posiciones, visitas desde IA, preguntas de IA donde nos nombran) con números de abajo.
2) Por experto: qué hizo, qué resultado medido tiene (better/same/worse), y tu decisión: mantener, dar más trabajo o corregir. Nombres de expertos: ${JSON.stringify(EXPERTS)}.
3) Puerta de calidad: cuántos cambios revisaste, cuántos pasaron, puntaje medio; si rechazas casi todo, di qué tiene que mejorar el equipo.
4) Las 5 prioridades de la próxima semana, concretas.
5) Lo que necesitas del dueño: SOLO lo que está en ownerTasks (máx 3, con su owner_ask). No le pidas revisar listas, accesos ni datos que no estén ahí. Si ownerTasks está vacío, escribe "Nada esta semana".
Si trae forms, son formularios enviados (contactos reales): dilos aparte de los clics de WhatsApp.
Si visitsMeasuredSince es reciente (menos de 30 días), un número bajo de visitas no significa que la medición esté rota.
Usa solo estos datos; si no alcanzan para concluir, dilo.
${audience(c)}
DATOS: ${JSON.stringify(data)}` });
  c.db.prepare('INSERT INTO director_reports (site_id, kind, day, text, data_json) VALUES (?, ?, ?, ?, ?) ON CONFLICT(site_id, kind, day) DO UPDATE SET text = excluded.text, data_json = excluded.data_json').run(c.site.id, 'weekly', day, text, JSON.stringify(data));
  await sendAlert(`📋 Junta semanal ${hostOf(c.site)}\n${text.slice(0, 1500)}`); return text;
};
export function standupText(db: DatabaseSync, sites: Site[]): string {
  const lines = [`🗓️ Standup ${mxNow().date}`];
  for (const s of sites) {
    const o = db.prepare("SELECT COALESCE(SUM(status = 'done' AND updated_at >= datetime('now','-24 hours')),0) done, COALESCE(SUM(status = 'failed' AND updated_at >= datetime('now','-24 hours')),0) failed, COALESCE(SUM(status = 'running' AND updated_at >= datetime('now','-24 hours')),0) running, COALESCE(SUM(status = 'open' AND action = 'owner' AND triaged_at IS NOT NULL),0) ownerTodo, COALESCE(SUM(triaged_at >= datetime('now','-24 hours') AND (status = 'dismissed' OR action != 'owner')),0) solved FROM opportunities WHERE site_id = ?").get(s.id) as any;
    const g = db.prepare("SELECT COUNT(*) reviewed, COALESCE(SUM(json_extract(payload_json,'$.director.verdict') = 'ok'),0) passed FROM approvals WHERE site_id = ? AND datetime(json_extract(payload_json,'$.director.at')) >= datetime('now','-24 hours')").get(s.id) as any;
    lines.push(`${hostOf(s)}: ${o.done} hechas, ${o.failed} fallidas, ${o.running} en curso, ${o.ownerTodo} para el dueño, ${o.solved} resueltas por el equipo, Director ${g.passed}/${g.reviewed} aprobadas`);
  }
  lines.push(`Tokens hoy: ${todayTokens(db)} de ${dailyBudget()}`); return lines.join('\n');
}
export async function standupTick(db: DatabaseSync, sites: Site[], now = new Date(), alert = sendAlert): Promise<boolean> {
  const { date, hm } = mxNow(now); if (hm < '08:00') return false;
  if (db.prepare("SELECT 1 FROM director_reports WHERE site_id = 0 AND kind = 'standup' AND day = ?").get(date)) return false;
  const text = standupText(db, sites);
  db.prepare("INSERT INTO director_reports (site_id, kind, day, text) VALUES (0, 'standup', ?, ?)").run(date, text);
  await alert(text); return true;
}
export function directorTick(db: DatabaseSync, sites: Site[], run: (db: DatabaseSync, agent: string, site: Site, slot: string | null, args?: any) => Promise<void>): number {
  let n = 0;
  for (const site of sites) if (db.prepare("SELECT 1 FROM approvals WHERE site_id = ? AND status = 'pending' AND kind IN ('post','fix') AND json_extract(payload_json, '$.director') IS NULL LIMIT 1").get(site.id) && !db.prepare("SELECT 1 FROM agent_queue WHERE agent = 'director' AND site_id = ? AND state = 'failed'").get(site.id)) { void run(db, 'director', site, null); n++; }
  return n;
}
export const COMPANY_AGENTS: Record<string, AgentFn> = { director: directorAgent, board: boardAgent, explorer: explorerAgent, authority: authorityAgent, kits: kitsAgent, triage: triageAgent };
