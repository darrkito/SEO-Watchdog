# Ticket C6: owner kits (every owner task arrives ready to execute in one minute)

Repo: /home/darrkito/luvory-genius-generator/SEO-Watchdog. Builds on C1-C5. Execute exactly; `BLOCKED: <why>` if something does not match. Git tests fail in your sandbox (EPERM): expected. NEVER delete a test.

## Files you may change
- `src/db.ts` (one additive migration)
- NEW `src/agents/kits.ts`
- `src/agents/director.ts` (register agent in COMPANY_AGENTS)
- `src/agents/scheduler.ts` (`capable()` + one line in `tick`)
- `src/views/company.ts` (show the kit in "For you")
- NEW `test/kits.test.ts`

## 1. `src/db.ts`
Add to the additive `ALTER TABLE` list in `openDb`: `'ALTER TABLE opportunities ADD COLUMN kit TEXT'`.

## 2. NEW `src/agents/kits.ts`
Imports: `tmpdir` (node:os); `DatabaseSync` type; `Site` type; from `./agents.ts`: `ask`, `audience`, `type AgentFn`; `extractJson` from `./runner.ts`; `hostOf`, `sitePriority`, `oppScore` from `./company.ts`.

```ts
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
```

### `kitPrompt(site: Site, o: any, brief: string): string`
Spanish prompt: you prepare a ready-to-use kit so the business owner executes this task in one minute; use ONLY facts from the brief and from the evidence; if a fact is missing write `[COMPLETAR: qué falta]` instead of inventing it; never invent prices, specs, awards or reviews; never name competitors in text that would be published on the site. Then `SITIO: ${site.url}`, `TAREA: ${o.kind} · ${o.subject}`, `POR QUÉ: ${o.hypothesis}`, `EVIDENCIA: ${o.evidence_json}`, `QUÉ ENTREGAR: ${KIT_GUIDE[o.kind]}`, then `brief`. Answer ONLY JSON `{"steps":["..."],"texts":[{"label":"...","text":"..."}]}`, max 8 steps (each ≤ 40 words) and max 6 texts.

### `parseKit(text: string): { steps: string[]; texts: { label: string; text: string }[] } | null`
extractJson; steps = strings only, max 8; texts = items with string label and text, max 6; null if both empty or no JSON.

### `kitsAgent: AgentFn` (per site)
1. Rows: `SELECT * FROM opportunities WHERE site_id = ? AND status = 'open' AND action = 'owner' AND kit IS NULL AND kind IN (<KIT_KINDS>)`; sort by `oppScore` desc; take 4.
2. For each: `ask(c, { role: 'plan', cwd: tmpdir(), tools: [], maxTurns: 2, timeoutMs: 300_000, prompt: kitPrompt(c.site, o, audience(c)) })`. LimitError propagates. `const k = parseKit(text)`; if k: `UPDATE opportunities SET kit = ? WHERE id = ?` with `JSON.stringify(k)`.
3. Return `` `kits ${made} of ${rows.length}` ``; 'nothing to prepare' when no rows.

### `kitsTick(db, sites: Site[], run, hm: string): number`
Only when `hm >= '09:00' && hm < '22:00'`. For each site in `sitePriority` order: if a row exists `WHERE site_id = ? AND status = 'open' AND action = 'owner' AND kit IS NULL AND kind IN (KIT_KINDS)` AND no agent_queue row `agent = 'kits' AND site_id = ? AND state = 'failed'` AND no `agent_runs` row `agent = 'kits' AND site_id = ? AND started_at >= datetime('now','-6 hours')`: `void run(db, 'kits', site, null)`, count it. Return count.

## 3. Wiring
- `src/agents/director.ts`: add `kits: kitsAgent` to `COMPANY_AGENTS`.
- `src/agents/scheduler.ts`: `capable()` -> `agent === 'kits'` returns `!!cfgOf(site)`. In `tick()` after the standup line: `kitsTick(db, agentSites(db), runAgent, now.hm);`

## 4. `src/views/company.ts` "For you" cards
If `o.kit` parses (try/catch), render under the hypothesis: an `<ol>` of steps, then each text as `<details><summary>${label}</summary><pre style="white-space:pre-wrap">${text}</pre></details>`. If no kit: `<p class="small">Preparing the kit…</p>` for KIT_KINDS, nothing otherwise.

## 5. NEW `test/kits.test.ts`
- parseKit: valid JSON -> steps/texts kept; non-string steps dropped; caps 8/6; `'nada'` -> null; `'{}'` -> null.
- kitPrompt contains the guide for 'reviews_gap' and '[COMPLETAR'.
- kitsTick: temp DB with an open owner opp of kind 'reviews_gap' and a fake run: at hm '10:00' -> 1 call with agent 'kits'; at '23:00' -> 0; with a recent `agent_runs` kits row -> 0. (Pass sites explicitly; `kitsTick` must not call `agentSites`.)
- companyPage renders a kit's step and text label when `kit` is set.

## Definition of done (Claude runs outside your sandbox)
```
node --test test/kits.test.ts test/company-page.test.ts
npm test
```
