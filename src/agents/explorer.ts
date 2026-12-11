import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DATA_DIR } from '../db.ts';
import { ask, audience, mxNow, type AgentFn } from './agents.ts';
import { extractJson } from './runner.ts';
import { seoPlaybook } from './audience.ts';
import { upsertOpportunity } from './company.ts';
import { sendAlert } from '../alert.ts';

export const UPDATES_FILE = () => join(DATA_DIR, 'knowledge-updates.md');
export const SOURCES = ['developers.google.com/search (docs y blog de Google Search Central)', 'status.search.google.com (actualizaciones de ranking)', 'blogs.bing.com/webmaster', 'seroundtable.com', 'searchengineland.com', 'whitespark.ca/blog', 'ahrefs.com/blog (estudios con datos)', 'arxiv.org (papers de generative engine optimization)', 'help.openai.com y perplexity.ai/hub (cómo citan fuentes)'];
export type Proposal = { title: string; change: string; source_url: string; source_date: string; evidence: 'google' | 'estudio' | 'opinion'; why: string };

export function cleanProposals(x: unknown): Proposal[] {
  if (!Array.isArray(x)) return [];
  return x.filter(p => p && typeof p.title === 'string' && p.title.trim() && typeof p.change === 'string' && p.change.trim() && p.change.trim().split(/\s+/).length <= 80 && typeof p.source_url === 'string' && p.source_url.startsWith('https://') && ['google', 'estudio', 'opinion'].includes(p.evidence))
    .slice(0, 5).map(p => ({ title: p.title, change: p.change, source_url: p.source_url, source_date: typeof p.source_date === 'string' ? p.source_date : '', evidence: p.evidence, why: typeof p.why === 'string' ? p.why : '' }));
}

export function appendUpdates(accepted: Proposal[], day: string): void {
  const header = '# Actualizaciones del playbook (aprobadas por el Director)';
  const old = existsSync(UPDATES_FILE()) ? readFileSync(UPDATES_FILE(), 'utf8').split('\n').filter(line => line.startsWith('- ')) : [];
  const lines = [...old, ...accepted.map(p => `- (${day}, ${p.evidence}) ${p.change} Fuente: ${p.source_url}`)].slice(-40);
  writeFileSync(UPDATES_FILE(), `${header}\n${lines.length ? lines.join('\n') + '\n' : ''}`);
}

export async function explorerAgent(c: Parameters<AgentFn>[0]): Promise<string> {
  const known = existsSync(UPDATES_FILE()) ? readFileSync(UPDATES_FILE(), 'utf8') : '';
  const playbook = seoPlaybook();
  const text = await ask(c, { role: 'research', cwd: tmpdir(), tools: ['WebSearch', 'WebFetch'], maxTurns: 20, timeoutMs: 1_200_000, prompt: `Eres el explorador de I+D de una agencia SEO/AEO/AIO/GEO/SXO para pequeños negocios mexicanos. Revisa qué cambió en los últimos 30 días en estas fuentes:\n${SOURCES.join('\n')}\nPropón como máximo 5 cambios NUEVOS (que no estén ya en el playbook ni en las actualizaciones aceptadas), concretos y aplicables a sitios de pequeños negocios. Cita la página exacta abierta (URL https) y su fecha. evidence = 'google' solo para documentación o anuncios oficiales de Google/Bing, 'estudio' para estudios con datos y 'opinion' para lo demás. No propongas tácticas que Google considera spam (contenido a escala, enlaces comprados, reseñas falsas).\n${playbook}\nACTUALIZACIONES YA ACEPTADAS:\n${known}\nResponde SOLO con un array JSON [{"title","change","source_url","source_date","evidence","why"}]; change es el texto exacto de la regla a añadir, máximo 80 palabras, en español.` });
  let props: Proposal[] = []; try { props = cleanProposals(extractJson(text)); } catch {}
  if (!props.length) return 'no new proposals';
  const verdict = await ask(c, { role: 'director', cwd: tmpdir(), tools: ['WebFetch'], maxTurns: 6, timeoutMs: 600_000, prompt: `Eres el Director. Para cada propuesta numerada decide accept true/false con una razón de máximo 30 palabras. Rechaza evidencia 'opinion'; cualquier cosa que contradiga la sección A del playbook (prevalece la orientación propia de Google); lo ya cubierto; lo vago o inaplicable a sitios de pequeños negocios locales; y cualquier fuente que abras que no diga lo que afirma la propuesta.\n${playbook}\n${JSON.stringify(props.map((p, i) => ({ i, ...p })))}\nResponde SOLO [{"i":0,"accept":true,"reason":"..."}].` });
  let decisions: any[] = []; try { const parsed = extractJson(verdict); if (Array.isArray(parsed)) decisions = parsed; } catch {}
  const accepted: Proposal[] = [];
  const insert = c.db.prepare('INSERT INTO knowledge_proposals (title, change, source_url, source_date, evidence, why, status, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  props.forEach((p, i) => {
    const decision = decisions.find(d => d && d.i === i);
    const accept = decision?.accept === true && p.evidence !== 'opinion';
    const reason = typeof decision?.reason === 'string' ? decision.reason : 'sin veredicto';
    insert.run(p.title, p.change, p.source_url, p.source_date, p.evidence, p.why, accept ? 'accepted' : 'rejected', reason);
    if (accept) accepted.push(p);
  });
  appendUpdates(accepted, mxNow().date);
  if (accepted.length) await sendAlert(`📚 Playbook actualizado: ${accepted.map(p => p.title).join(' · ')}`);
  return `proposals ${props.length}, accepted ${accepted.length}`;
};

export async function authorityAgent(c: Parameters<AgentFn>[0]): Promise<string> {
  const row = c.db.prepare('SELECT data_json FROM site_profiles WHERE site_id = ?').get(c.site.id) as { data_json: string } | undefined;
  let profile: unknown = {}; try { profile = JSON.parse(row?.data_json ?? '{}') ?? {}; } catch {}
  const rivals = c.db.prepare("SELECT domain FROM competitor_candidates WHERE site_id = ? AND status IN ('active','pinned','user_added')").all(c.site.id);
  const sources = c.db.prepare("SELECT subject FROM opportunities WHERE site_id = ? AND kind = 'geo_source' ORDER BY id DESC LIMIT 15").all(c.site.id);
  const text = await ask(c, { role: 'research', cwd: tmpdir(), tools: ['WebSearch', 'WebFetch'], maxTurns: 15, timeoutMs: 1_200_000, prompt: `Eres el experto en autoridad y PR digital para ${c.site.url}. Encuentra hasta 8 lugares REALES donde este negocio debería figurar o ser mencionado y aún no está: directorios de industria o ciudad, asociaciones, páginas de proveedores o socios, prensa local, plataformas de reseñas y Wikidata. Prioriza dominios que los asistentes de IA ya citan: ${JSON.stringify(sources)} y donde aparecen los rivales: ${JSON.stringify(rivals)}. Abre cada página para confirmar que existe y acepta listados. Nunca propongas enlaces pagados, intercambios de enlaces, reseñas falsas ni directorios spam.\n${audience(c)}\nPERFIL: ${JSON.stringify(profile)}\nResponde SOLO [{"domain","url","type":"directorio"|"asociacion"|"prensa"|"proveedor"|"resenas"|"wikidata","how","why"}]; how es el paso concreto que da el dueño, máximo 40 palabras, y url es https.` });
  let items: any[] = []; try { const parsed = extractJson(text); if (Array.isArray(parsed)) items = parsed; } catch {}
  const valid = items.filter(x => x && typeof x.domain === 'string' && x.domain.trim() && typeof x.url === 'string' && x.url.startsWith('https://') && typeof x.how === 'string' && x.how.trim()).slice(0, 8);
  for (const item of valid) upsertOpportunity(c.db, { site_id: c.site.id, expert: 'autoridad', kind: 'mention', subject: item.domain.toLowerCase().replace(/^www\./, ''), hypothesis: item.why || 'Mención o listado real que refuerza autoridad y citas en IA.', evidence: { url: item.url, type: item.type, how: item.how }, kpi: 'mentions', impact: 3, confidence: 2, effort: 3, action: 'owner' });
  return `mention targets ${valid.length}`;
};
