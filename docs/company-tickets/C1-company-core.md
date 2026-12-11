# Ticket C1: company core (opportunities backlog, detectors, dispatcher, budget, outcomes)

Repo: /home/darrkito/luvory-genius-generator/SEO-Watchdog (Node >=24 running .ts natively, `node:sqlite`, `node --test`). Execute exactly; do not redesign. If something below is inconsistent with the real code, stop and answer `BLOCKED: <why>`.

## Files you may change
- `src/db.ts` (add one table to SCHEMA)
- NEW `src/agents/company.ts`
- `src/agents/scheduler.ts` (one line in `tick`, one import)
- `src/cli.ts` (two new commands)
- NEW `test/company.test.ts`

Do NOT touch any other file. Do NOT delete or edit existing tests.

## 1. `src/db.ts`: add to the SCHEMA string (after the `topics` table)

```sql
CREATE TABLE IF NOT EXISTS opportunities (
  id INTEGER PRIMARY KEY, site_id INTEGER NOT NULL, expert TEXT NOT NULL, kind TEXT NOT NULL, subject TEXT NOT NULL,
  hypothesis TEXT NOT NULL, evidence_json TEXT NOT NULL DEFAULT '{}', kpi TEXT NOT NULL DEFAULT '',
  impact INTEGER NOT NULL, confidence INTEGER NOT NULL, effort INTEGER NOT NULL,
  action TEXT NOT NULL, action_args TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','running','done','failed','dismissed')),
  result TEXT, measure_at TEXT, outcome TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (site_id, kind, subject));
```

## 2. NEW `src/agents/company.ts`

Imports allowed: `node:sqlite` types, `../db.ts` (Site), `./scheduler.ts` (`agentSites`, `capable`, `isEnabled`, `isPaused`, `runAgent`), `./agents.ts` (`mxNow`), `./blogscore.ts` (`blogScores`), `../search.ts` (`positions`), `./effects.ts` (`postEffects`), `./topicdata.ts` (`minTopicScore`), `./answers.ts` (`domain`).

Exports (exact names):

```ts
export const SITE_PRIORITY = ['studioyume.mx', 'dizaynseo.com', 'luvory.com.mx', 'vexonmexico.com.mx', 'dizayn.com.mx', 'blockchains.click'];
export const EXPERTS: Record<string, string> = { tecnico: 'SEO técnico', contenido: 'Contenido y keywords', aeo: 'AEO (respuestas directas)', aio: 'AIO (AI Overviews)', geo: 'GEO (asistentes de IA)', sxo: 'SXO (experiencia y conversión)', local: 'SEO local', autoridad: 'Autoridad y PR', competencia: 'Competencia', explorador: 'Explorador (R&D)', medicion: 'Medición', director: 'Director' };
export type Opp = { site_id: number; expert: string; kind: string; subject: string; hypothesis: string; evidence: Record<string, unknown>; kpi: string; impact: number; confidence: number; effort: number; action: string; action_args?: Record<string, unknown> };
export const hostOf = (site: { url: string }) => new URL(site.url).hostname.replace(/^www\./, '');
export const sitePriority = (site: { url: string }): number => { const h = hostOf(site); const i = SITE_PRIORITY.findIndex((p) => h === p); return i < 0 ? SITE_PRIORITY.length : i; };
export const oppScore = (o: { impact: number; confidence: number; effort: number }) => (o.impact * o.confidence) / Math.max(1, o.effort);
```

### `upsertOpportunity(db, o: Opp): 'inserted' | 'updated' | 'reopened' | 'skipped'`
- No row with (site_id, kind, subject): INSERT (evidence -> `evidence_json` JSON.stringify, action_args -> JSON.stringify or NULL). Return `'inserted'`.
- Row exists with status `'open'`: UPDATE hypothesis, evidence_json, kpi, impact, confidence, effort, action, action_args, updated_at = datetime('now'). Return `'updated'`.
- Row status `'done'` or `'failed'` AND `updated_at <= datetime('now','-28 days')`: same UPDATE plus status = 'open', result = NULL, outcome = NULL, measure_at = NULL. Return `'reopened'`.
- Otherwise (running, dismissed, or done/failed less than 28 days ago): return `'skipped'` and change nothing. Dismissed means the owner said no: never reopen.

### `detect(db, site: Site, deps = { blogScores, positions }): Opp[]`
Pure read of the DB, zero LLM calls. Every detector inside its own try/catch (a failing detector is skipped, others still run). Detectors:

1. **Blog posts** (only if `capable(site, 'improver')`): for each row of `deps.blogScores(db, site)`:
   - `action === 'retitle'` -> `{ expert: 'sxo', kind: 'retitle', subject: row.slug, hypothesis: 'Muchas impresiones y casi sin clics: un title y meta mejores suben el CTR.', evidence: { impressions, clicks, position, topQuery, reasons }, kpi: 'ctr', impact: 3, confidence: 4, effort: 1, action: 'improver', action_args: { slug: row.slug } }`
   - `action === 'improve'` -> same but `expert: 'contenido', kind: 'improve', hypothesis: 'Está en página 2: completar lo que falta puede subirla a página 1.', kpi: 'clicks', impact: 4, confidence: 3, effort: 2`.
2. **Rank drops**: `const p = deps.positions(db, site.id)`; for each `x` of `p?.down ?? []` where `x.before.position != null && x.now.position != null && x.now.position - x.before.position >= 3 && (x.before.clicks >= 1 || x.before.impressions >= 50)`:
   - find the page with the most impressions for that query in the last 28 days: `SELECT page, SUM(impressions) i FROM metrics WHERE site_id = ? AND source = 'gsc' AND query = ? AND page != '' AND date >= date('now','-28 days') GROUP BY page ORDER BY i DESC LIMIT 1`.
   - slug = `new URL(page).pathname.match(/^\/blog\/([^/]+)\/?$/)?.[1]`.
   - Opp: `{ expert: 'contenido', kind: 'rank_drop', subject: x.key, hypothesis: 'Cayó más de 3 posiciones en una búsqueda que traía visitas.', evidence: { query: x.key, before: x.before, now: x.now, page }, kpi: 'position', impact: 4, confidence: 3, effort: 2, action: slug && capable(site, 'improver') ? 'improver' : 'owner', action_args: slug ? { slug } : undefined }`.
3. **De-indexed pages**: `SELECT url, dropped_at FROM index_status WHERE site_id = ? AND dropped_at IS NOT NULL AND dropped_at >= datetime('now','-7 days')` -> `{ expert: 'tecnico', kind: 'deindexed', subject: url, hypothesis: 'Google sacó esta página del índice: revisar por qué antes de que pierda todo su tráfico.', evidence: { dropped_at }, kpi: 'indexed', impact: 5, confidence: 4, effort: 1, action: 'owner' }`.
4. **Open warn findings** (only if `capable(site, 'fixer')`): `SELECT COUNT(*) n FROM findings WHERE site_id = ? AND status = 'open' AND severity IN ('warn','critical')`; if n >= 1 -> `{ expert: 'tecnico', kind: 'findings', subject: 'open-findings', hypothesis: 'Hay problemas técnicos abiertos que el fixer puede corregir.', evidence: { open: n }, kpi: 'findings', impact: 3, confidence: 4, effort: 2, action: 'fixer' }`.
5. **Topic backlog** (only if `capable(site, 'writer')`): `SELECT id, slug, query, score FROM topics WHERE site_id = ? AND status = 'new' AND score >= ? ORDER BY score DESC, id LIMIT 3` with `minTopicScore()` -> `{ expert: 'contenido', kind: 'new_post', subject: slug, hypothesis: 'Tema con demanda medida que aún no cubrimos.', evidence: { query, score }, kpi: 'clicks', impact: score >= 9 ? 4 : 3, confidence: 3, effort: 3, action: 'writer', action_args: { topicId: id } }`.
6. **AI answers (GEO)**: for each question, the latest two rows of `ai_answers` for this site (`ORDER BY checked_at DESC`):
   - latest named = 0 and previous named = 1 -> `{ expert: 'geo', kind: 'ai_lost', subject: question, hypothesis: 'Un asistente de IA nos nombraba en esta pregunta y ya no.', evidence: { question, recommended: <parsed latest recommended_json> }, kpi: 'share_of_answer', impact: 4, confidence: 3, effort: 3, action: 'owner' }`.
   - Citation sources: over the LATEST row of every question where named = 0, parse `cited_json` (array of URLs), map with `domain()` from answers.ts, drop empty and the site's own domain (`domain(site.url)`), count how many distinct questions cite each domain. Each domain with count >= 2 -> `{ expert: 'geo', kind: 'geo_source', subject: <domain>, hypothesis: 'Los asistentes de IA citan este sitio en preguntas donde no aparecemos: conseguir estar listados o mencionados ahí.', evidence: { questions: <count>, examples: <up to 3 questions> }, kpi: 'share_of_answer', impact: 3, confidence: 2, effort: 3, action: 'owner' }`.

All opps get `site_id: site.id`.

### `measureOutcomes(db, siteId, effects = postEffects): number`
For rows `WHERE site_id = ? AND status = 'done' AND action IN ('improver','writer') AND outcome IS NULL AND measure_at IS NOT NULL AND measure_at <= datetime('now')`: slug = `action_args.slug` or, for writer, the opportunity's `subject`. Find `effects(db, siteId).find(e => e.slug === slug)`. If not found or `verdict === 'measuring'`: set `measure_at = datetime('now','+7 days')`. Else set `outcome = verdict`. Return how many got an outcome.

### `todayTokens(db): number`
`SELECT COALESCE(SUM(tokens_in + tokens_out),0) n FROM agent_runs WHERE date(started_at) = date('now')`.

### `dailyBudget(): number`
`Number(process.env.COMPANY_DAILY_TOKENS)` if finite and > 0, else `40_000_000`.

### `maxPerSiteDay(): number`
`Number(process.env.COMPANY_MAX_PER_SITE_DAY)` if integer 1..20, else `4`.

### `dispatchTick(db, deps = { run: runAgent, now: Date.now(), detect, measureOutcomes }): Promise<string>`
Module-level `let lastAt = 0; let busy = false;` and `export const DISPATCH_EVERY_MS = 2 * 3600_000;` plus `export const resetDispatch = () => { lastAt = 0; busy = false; };` (test hook).
Steps, returning a short reason string for each early exit:
1. if `busy` -> `'busy'`. If `deps.now - lastAt < DISPATCH_EVERY_MS` -> `'not yet'`.
2. if `isPaused(db)` -> `'paused'`.
3. `const hm = mxNow(new Date(deps.now)).hm; if (hm >= '01:00' && hm < '06:00') return 'daily chain window';` (do not set lastAt).
4. if a row exists in `agent_runs WHERE status = 'running'` -> `'agent running'` (do not set lastAt).
5. set `lastAt = deps.now; busy = true;` and wrap the rest in try/finally `busy = false`.
6. `const sites = agentSites(db).sort((a, b) => sitePriority(a) - sitePriority(b));` For each site: `for (const o of deps.detect(db, site)) upsertOpportunity(db, o); deps.measureOutcomes(db, site.id);`
7. if `todayTokens(db) >= dailyBudget()` -> `'budget reached'`.
8. Candidates: `SELECT * FROM opportunities WHERE status = 'open' AND action != 'owner'`. Keep a candidate only if: its site is in `sites`; `capable(site, o.action)`; `isEnabled(db, o.action, site.id)`; and the count of rows `WHERE site_id = ? AND status IN ('running','done','failed') AND date(updated_at) = date('now')` is < `maxPerSiteDay()`. Sort by `oppScore` desc, then `sitePriority` asc, then id asc. Take the first; none -> `'nothing to do'`.
9. `UPDATE opportunities SET status = 'running', updated_at = datetime('now') WHERE id = ?`. Record `const since = new Date().toISOString().replace('T',' ').slice(0,19)`.
10. `await deps.run(db, o.action, site, null, o.action_args ? JSON.parse(o.action_args) : undefined)` inside try/catch.
11. Read `SELECT status, output, error FROM agent_runs WHERE agent = ? AND site_id = ? AND started_at >= ? ORDER BY id DESC LIMIT 1` (params action, site.id, since).
    - status 'ok' -> `status='done'`, `result = (output ?? '').slice(0, 500)`, and if action is 'improver' or 'writer' AND output does not start with `'skipped'`: `measure_at = datetime('now','+28 days')`.
    - status 'limited' or no row -> back to `status='open'`.
    - otherwise -> `status='failed'`, `result = (error ?? 'failed').slice(0, 500)`.
    Always `updated_at = datetime('now')`.
12. Return `` `dispatched ${o.kind} ${o.subject} on ${hostOf(site)}: <final status>` ``.

## 3. `src/agents/scheduler.ts`
- Add `import { dispatchTick } from './company.ts';`
- In `tick()`, right after the existing `void autoTick(...)` line add:
  `void dispatchTick(db).then((r) => { if (r.startsWith('dispatched')) console.log('[company] ' + r); }).catch(e => console.error('company dispatch:', e));`
Nothing else in that file changes.

## 4. `src/cli.ts`: two commands following the style of the existing `case` blocks
- `company-detect <site>`: `findSite`; print each `detect(db, site)` opp as one line: `` `${o.expert}\t${o.kind}\t${o.action}\tscore=${oppScore(o).toFixed(1)}\t${o.subject}` ``. Writes nothing.
- `company-backlog [site]`: print open/running opportunities (optionally filtered by site) ordered by score desc: `id expert kind action status score subject`.

## 5. NEW `test/company.test.ts` (node:test + assert/strict, temp DB via `openDb(join(mkdtempSync(...), 'db'))` like test/auto.test.ts; clean up with rmSync)
Required tests:
1. upsert: insert -> 'inserted'; same again -> 'updated'; set status 'dismissed' -> 'skipped'; set status 'done' with updated_at = now -> 'skipped'; set updated_at to datetime('now','-30 days') with status 'done' -> 'reopened' and status is 'open'.
2. detect: site row `https://studioyume.mx/` (id 2). Insert one `index_status` row with dropped_at = now, two `ai_answers` rows for question 'q1' (older named=1, newer named=0 with cited_json `["https://foo.com/a"]`), one row for 'q2' named=0 cited `["https://www.foo.com/b","https://studioyume.mx/x"]`. Call `detect(db, site, { blogScores: () => [], positions: () => null })`. Assert there is a `deindexed` opp, an `ai_lost` opp for q1, a `geo_source` opp with subject 'foo.com' and evidence.questions === 2, and no geo_source for studioyume.mx. (`capable()` will be false for writer/fixer/improver if the host has no agent config in the test; that is fine, do not mock it.)
3. dispatchTick with injected deps: call `resetDispatch()`; make `deps.detect` return `[]`, `deps.measureOutcomes` return 0, and `deps.run` a fake that inserts an `agent_runs` row (agent, site_id, status 'ok', output 'drafted') and resolves. Because `agentSites()` depends on real agent config, test the early exits only: (a) paused (insert agent_settings ('*',0,0)) -> 'paused'; (b) second call within 2h after a non-early-exit call -> 'not yet'; (c) a `now` whose Mexico City time is 03:00 -> 'daily chain window'.
4. measureOutcomes: insert a done improver opp with action_args {slug:'a'} and measure_at in the past; inject effects returning `[{ slug: 'a', verdict: 'better' }]` -> returns 1 and outcome = 'better'; a second opp whose effect verdict is 'measuring' keeps outcome NULL and measure_at moves forward.
5. oppScore and sitePriority basics (studioyume.mx = 0, www.dizaynseo.com = 1, unknown host = 6).

## Definition of done (Claude will run these outside your sandbox)
```
node --check src/agents/company.ts
node --test test/company.test.ts
npm test            # 317 existing pass + the new ones, 0 fail
node src/cli.ts company-detect studioyume.mx
```
