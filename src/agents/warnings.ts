import type { DatabaseSync } from 'node:sqlite';
import { measuring } from './measuring.ts';
import { lowRiskOnly } from './agents.ts';
import { agentSites, cfgOf } from './scheduler.ts';

export function draftWarnings(db: DatabaseSync, a: any): string[] {
  let p: any; try { p = JSON.parse(a.payload_json); if (!p || typeof p !== 'object' || Array.isArray(p)) throw 0; } catch { return ['This draft could not be read.']; }
  const out: string[] = [];
  if (a.kind === 'post' && p.slug && !String(a.title).startsWith('New post:')) {
    const recent = measuring(db, a.site_id, a.id).get(p.slug);
    if (recent) out.push(`This post was changed on ${recent.changed}. Rewriting it again before ${recent.until} means we cannot tell whether either change worked. You can still publish.`);
  }
  if (Array.isArray(p.hybrid?.problems) && p.hybrid.problems.length) out.push('The reviewer found an unresolved problem: ' + p.hybrid.problems.join('; '));
  if (a.kind === 'fix') {
    const site = agentSites(db).find(s => s.id === a.site_id), cfg = site && cfgOf(site);
    const diffFiles = [...String(a.diff ?? '').matchAll(/^diff --git a\/(.+?) b\/(.+)$/gm)].map(m => m[2]);
    const files = Array.isArray(p.files) && p.files.every((f: unknown) => typeof f === 'string') ? [...new Set([...p.files, ...diffFiles])] : [];
    if (!cfg || !files.length || !lowRiskOnly(files, cfg.lowRiskPaths)) out.push('This fix changes files outside the content folders, check it before publishing.');
  }
  if (a.kind === 'post' || a.kind === 'fix') {
    if (!p.director) out.push("Waiting for the Director's review.");
    else if (p.director.verdict !== 'ok') out.push(`The Director scored this ${p.director.score}/10: ${(p.director.issues ?? []).join('; ')}`);
  }
  return out;
}
