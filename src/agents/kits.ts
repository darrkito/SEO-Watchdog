import { tmpdir } from 'node:os';
import type { DatabaseSync } from 'node:sqlite';
import type { Site } from '../db.ts';
import { ask, audience, type AgentFn } from './agents.ts';
import { extractJson } from './runner.ts';
import { sitePriority, oppScore } from './company.ts';

export const KIT_KINDS = ['geo_source', 'mention', 'maps_missing', 'reviews_gap', 'selling_ctr', 'ai_lost', 'win', 'rank_drop', 'deindexed'];
export const KIT_GUIDE: Record<string, string> = {
  geo_source: 'Pasos exactos para aparecer en ese sitio (alta, ficha o mención) y el texto de la ficha: nombre, descripción de 150 caracteres y de 600 caracteres, categorías y datos de contacto tal como están en el sitio.',
  mention: 'Pasos exactos para conseguir el listado o mención y el texto listo para enviar o pegar (correo o ficha), sin pedir enlaces pagados.',
  maps_missing: 'Checklist para reclamar o completar el Perfil de Empresa de Google: categoría principal y secundarias, descripción de 750 caracteres, servicios, área de servicio, horario, 10 fotos sugeridas, y el primer post.',
  reviews_gap: 'Mensaje de WhatsApp corto y cálido para pedir reseña a clientes recientes (con marcador [LINK_RESEÑA]), cuándo enviarlo, y 3 respuestas modelo a reseñas (positiva, neutra, negativa). Sin incentivos a cambio de reseñas.',
  selling_ctr: 'Tres opciones de title (máx 60 caracteres) y meta description (80 a 156) para esa página, cada una con la búsqueda principal y una promesa concreta que la página cumple. Sin cifras que no estén en la página.',
  ai_lost: 'Qué contenido o mención falta para que los asistentes vuelvan a nombrarnos en esa pregunta, con 3 acciones concretas.',
  win: 'Cómo aplicar esa mejora en el sitio en 3 pasos concretos.',
  rank_drop: 'Qué revisar primero (3 pasos) y qué cambiar en la página que perdió posición.',
  deindexed: 'Cómo comprobar en Search Console por qué salió del índice y qué hacer según la causa (3 a 5 pasos).',
};

export function kitPrompt(site: Site, o: any, brief: string): string {
  return `Prepara un kit listo para usar para que el dueño ejecute esta tarea en un minuto. Usa SOLO hechos del brief y de la evidencia. Si falta un dato escribe [COMPLETAR: qué falta] en vez de inventarlo. Nunca inventes precios, especificaciones, premios ni reseñas. Nunca nombres competidores en texto que se publicaría en el sitio.
SITIO: ${site.url}
TAREA: ${o.kind} · ${o.subject}
POR QUÉ: ${o.hypothesis}
EVIDENCIA: ${o.evidence_json}
${o.owner_ask ? `QUÉ SE NECESITA DEL DUEÑO: ${o.owner_ask}` : ''}
${o.result ? `LO QUE YA COMPROBÓ EL EQUIPO: ${o.result}` : ''}
QUÉ ENTREGAR: ${KIT_GUIDE[o.kind]}
${brief}
Responde SOLO JSON {"steps":["..."],"texts":[{"label":"...","text":"..."}]}, máximo 8 pasos (cada uno de hasta 40 palabras) y máximo 6 textos.`;
}
export function parseKit(text: string): { steps: string[]; texts: { label: string; text: string }[] } | null {
  let j: any; try { j = extractJson(text); } catch { return null; }
  const steps = Array.isArray(j?.steps) ? j.steps.filter((x: unknown): x is string => typeof x === 'string').slice(0, 8) : [];
  const texts = Array.isArray(j?.texts) ? j.texts.filter((x: any) => x && typeof x.label === 'string' && typeof x.text === 'string').slice(0, 6).map((x: any) => ({ label: x.label, text: x.text })) : [];
  return steps.length || texts.length ? { steps, texts } : null;
}
const placeholders = KIT_KINDS.map(() => '?').join(',');
const pending = `site_id = ? AND status = 'open' AND action = 'owner' AND kit IS NULL AND triaged_at IS NOT NULL AND kind IN (${placeholders})`;
export async function kitsAgent(c: Parameters<AgentFn>[0]): Promise<string> {
  const rows = (c.db.prepare(`SELECT * FROM opportunities WHERE ${pending}`).all(c.site.id, ...KIT_KINDS) as any[]).sort((a, b) => oppScore(b) - oppScore(a)).slice(0, 4);
  if (!rows.length) return 'nothing to prepare';
  let made = 0;
  for (const o of rows) {
    const text = await ask(c, { role: 'other', cwd: tmpdir(), tools: [], maxTurns: 2, timeoutMs: 300_000, prompt: kitPrompt(c.site, o, audience(c)) });
    const k = parseKit(text);
    if (k) { c.db.prepare('UPDATE opportunities SET kit = ? WHERE id = ?').run(JSON.stringify(k), o.id); made++; }
  }
  return `kits ${made} of ${rows.length}`;
}
export function kitsTick(db: DatabaseSync, sites: Site[], run: (db: DatabaseSync, agent: string, site: Site, slot: string | null) => Promise<void>, hm: string): number {
  if (hm < '09:00' || hm >= '22:00') return 0;
  let n = 0;
  for (const site of [...sites].sort((a, b) => sitePriority(a) - sitePriority(b))) {
    if (db.prepare(`SELECT 1 FROM opportunities WHERE ${pending} LIMIT 1`).get(site.id, ...KIT_KINDS) &&
        !db.prepare("SELECT 1 FROM agent_queue WHERE agent = 'kits' AND site_id = ? AND state = 'failed'").get(site.id) &&
        !db.prepare("SELECT 1 FROM agent_runs WHERE agent = 'kits' AND site_id = ? AND started_at >= datetime('now','-6 hours')").get(site.id)) {
      void run(db, 'kits', site, null); n++;
    }
  }
  return n;
}
