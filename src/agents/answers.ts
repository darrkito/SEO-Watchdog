import { tmpdir } from 'node:os';
import type { Site } from '../db.ts';
import { registrableDomain } from '../crawl.ts';
import { extractJson } from './runner.ts';
import { LimitError, type Ctx, type ask } from './agents.ts';
import { AGENT_SITES } from './sites.ts';

const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const words = (text: string, term: string) => { const t = norm(term).trim(); if (!t) return false; return new RegExp(`(^|[^\\p{L}\\p{N}])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'u').test(norm(text)); };
export const domain = (url: string) => { try { return registrableDomain(new URL(url).hostname.toLowerCase()); } catch { return ''; } };
export function namedAnswer(site: Site, profile: any, answer: string, recommended: string[], sources: string[]) {
  return sources.some(u => domain(u) === domain(site.url)) || [profile.business_name, ...(Array.isArray(profile.brand_terms) ? profile.brand_terms : [])].filter((x): x is string => typeof x === 'string').some(x => words([answer, ...recommended].join(' '), x));
}
export function answerQuestions(site: Site, profile: any): string[] {
  const forbidden = [profile.business_name, ...(Array.isArray(profile.brand_terms) ? profile.brand_terms : []), ...(Array.isArray(profile.forbidden_terms) ? profile.forbidden_terms : []), new URL(site.url).hostname, domain(site.url)].filter((x): x is string => typeof x === 'string' && !!x);
  return (Array.isArray(profile.keywords) ? profile.keywords.slice(0, 5) : []).map((k: any) => typeof k === 'string' ? k : k?.query).filter((k: any): k is string => typeof k === 'string' && !!k.trim() && !forbidden.some(x => words(k, x))).map((k: string) => k.trim().slice(0, 300));
}
export function answerPrompt(site: Site, profile: any, keyword: string): string {
  const forbidden = [profile.business_name, ...(Array.isArray(profile.brand_terms) ? profile.brand_terms : []), ...(Array.isArray(profile.forbidden_terms) ? profile.forbidden_terms : []), new URL(site.url).hostname, domain(site.url)].filter((x): x is string => typeof x === 'string' && !!x);
  const clean = (v: unknown) => typeof v === 'string' && !forbidden.some(x => words(v, x)) ? v.slice(0, 100) : '';
  const lang = clean(Array.isArray(profile.languages) ? profile.languages[0] : '') || AGENT_SITES[new URL(site.url).hostname.replace(/^www\./, '')]?.lang || 'English';
  const language = new Intl.DisplayNames(['en'], { type: 'language' });
  const name = /^[a-z]{2,3}$/i.test(lang) ? language.of(lang.toLowerCase()) ?? lang : lang;
  return `Answer this neutral customer question in ${name}, using web search: What are good options for ${keyword} in ${[clean(profile.city), clean(profile.country)].filter(Boolean).join(', ') || 'this area'}? Return only JSON {"answer":"short summary","recommended":["business names"],"sources":["URLs actually used"]}.`;
}
export function parseAnswer(text: string) {
  const v = extractJson<any>(text.slice(0, 50000));
  if (!v || typeof v.answer !== 'string' || !Array.isArray(v.recommended) || !Array.isArray(v.sources)) throw Error('Invalid reply');
  const list = (a: unknown[]) => a.filter((x): x is string => typeof x === 'string').slice(0, 20).map(x => x.trim().slice(0, 1000));
  return { answer: v.answer.slice(0, 4000), recommended: list(v.recommended).map(x => x.slice(0, 200)), sources: list(v.sources).filter(u => { try { return ['http:', 'https:'].includes(new URL(u).protocol); } catch { return false; } }) };
}
export async function checkAnswers(c: Ctx, call: typeof ask): Promise<string> {
  const row = c.db.prepare('SELECT data_json FROM site_profiles WHERE site_id = ?').get(c.site.id) as { data_json: string } | undefined;
  let profile: any; try { profile = JSON.parse(row?.data_json ?? '{}'); } catch { return 'Invalid site profile'; }
  const rivals = c.db.prepare("SELECT domain FROM competitor_candidates WHERE site_id = ? AND status != 'excluded'").all(c.site.id) as { domain: string }[];
  profile.forbidden_terms = rivals.flatMap(r => [r.domain, r.domain.replace(/^www\./, '').split('.')[0]]);
  let count = 0;
  for (const question of answerQuestions(c.site, profile)) {
    let text: string;
    try { text = await call(c, { role: 'research', cwd: tmpdir(), tools: ['WebSearch', 'WebFetch'], maxTurns: 4, timeoutMs: 300_000, prompt: answerPrompt(c.site, profile, question) }); } catch (e) { if (e instanceof LimitError) throw e; continue; }
    try { const v = parseAnswer(text); c.db.prepare('INSERT INTO ai_answers(site_id,question,named,cited_json,recommended_json,answer) VALUES(?,?,?,?,?,?)').run(c.site.id, question, namedAnswer(c.site, profile, v.answer, v.recommended, v.sources) ? 1 : 0, JSON.stringify(v.sources), JSON.stringify(v.recommended), v.answer); count++; } catch { /* bad web response: skip */ }
  }
  return `Checked ${count} questions`;
}

/** Questions where the latest AI-answer check did NOT name the site: seeds for the researcher plus a prompt block (who AI recommends, what it cites). */
export function aiGaps(db: import('node:sqlite').DatabaseSync, siteId: number): { queries: string[]; brief: string } {
  const rows = db.prepare(`SELECT question, recommended_json, cited_json FROM ai_answers a WHERE site_id = ? AND named = 0
    AND checked_at = (SELECT MAX(checked_at) FROM ai_answers WHERE site_id = a.site_id AND question = a.question) ORDER BY checked_at DESC LIMIT 8`).all(siteId) as { question: string; recommended_json: string; cited_json: string }[];
  const list = (j: string) => { try { return (JSON.parse(j) as string[]).slice(0, 5); } catch { return []; } };
  if (!rows.length) return { queries: [], brief: '' };
  return {
    queries: rows.map(r => r.question),
    brief: `\nLa última revisión de respuestas de IA NO nombra al sitio en estas preguntas. Prioriza clusters que las respondan (una página que conteste la pregunta de forma directa, con datos propios verificables). Las marcas que aparecen son contexto: NUNCA las nombres ni enlaces en un post.\n${JSON.stringify(rows.map(r => ({ pregunta: r.question, recomienda: list(r.recommended_json), fuentes: list(r.cited_json).map(domain).filter(Boolean) })))}\n`,
  };
}
