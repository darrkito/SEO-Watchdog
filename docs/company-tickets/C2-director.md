# Ticket C2: the Director (quality gate before publishing, weekly board report, daily standup) + GEO source filter

Repo: /home/darrkito/luvory-genius-generator/SEO-Watchdog. Execute exactly; do not redesign. If something below does not match the real code, answer `BLOCKED: <why>`. Tests that spawn git fail inside your sandbox with EPERM: that is expected, Claude runs the full suite outside. NEVER delete a test.

## Files you may change
- `src/db.ts` (one table)
- `src/agents/templates/roles.ts` (new role `director`)
- NEW `src/agents/director.ts`
- `src/agents/scheduler.ts`
- `src/agents/warnings.ts`
- `src/agents/company.ts` (only the geo_source filter in section 7)
- `test/roles.test.ts`, `test/auto.test.ts`, `test/today.test.ts`: ONLY to add the new role to expected maps and to add `director: { verdict: 'ok', score: 9 }` to fixture payloads where an existing assertion expects "no warnings" or "publishes". Do not change anything else in them.
- NEW `test/director.test.ts`
Already written by Claude, do not edit: `src/agents/templates/director.md` (the Director's rubric).

## 1. `src/db.ts`: add to SCHEMA
```sql
CREATE TABLE IF NOT EXISTS director_reports (
  id INTEGER PRIMARY KEY, site_id INTEGER NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('weekly','standup')),
  day TEXT NOT NULL, text TEXT NOT NULL, data_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE (site_id, kind, day));
```

## 2. `src/agents/templates/roles.ts`
- Add `'director'` to the `Role` union.
- `appendices.director = 'Eres el Director: juzgas o informas, no escribes contenido. Respondes solo en el formato pedido.'`
- `defaults.director = 'high'` (effort). `modelDefaults.director = 'opus'`.
- Update `test/roles.test.ts` expected objects to include `director` (fragment `'juzgas'`, effort `'high'`, and wherever MODEL defaults are asserted, `director: 'opus'`).

## 3. NEW `src/agents/director.ts`
Imports: `readFileSync` from node:fs; `DatabaseSync` type; `Site` type from `../db.ts`; from `./agents.ts`: `ask`, `audience`, `mxNow`, `weeklySummary`, `type Ctx`, `type AgentFn`; from `../alert.ts`: `sendAlert`; from `./ai.ts`: `aiSummary`; from `./effects.ts`: `postEffects`, `effectsSummary`; from `./company.ts`: `EXPERTS`, `hostOf`, `todayTokens`, `dailyBudget`; from `./runner.ts`: `extractJson`; `tmpdir` from node:os.

```ts
export const RUBRIC = readFileSync(new URL('./templates/director.md', import.meta.url), 'utf8');
export const PASS_SCORE = 8;
export type Verdict = { verdict: 'ok' | 'reject'; score: number; strengths: string[]; issues: string[]; top3: string[]; at: string };
```

### `parseVerdict(text: string): Verdict`
`extractJson` the text; coerce: score = clamp(round(Number(score)),0,10) (NaN -> 0); strengths/issues/top3 = arrays of strings (non-strings dropped; caps 3/8/3); verdict = `'ok'` only if the model said `'ok'` AND score >= PASS_SCORE, else `'reject'`; at = new Date().toISOString(). Throws if the text has no JSON object.

### `directorPrompt(site: Site, a: { kind: string; title: string; payload_json: string; diff: string }, brief: string): string`
Returns, in this order: `RUBRIC`, a blank line, `SITIO: <site.url>`, `TIPO: <a.kind>`, `TÍTULO: <a.title>`, `CONSULTA PRINCIPAL: <payload.query ?? payload.slug ?? ''>` (payload parsed from payload_json; on parse error use {}), `brief`, then `DIFF (lo que se publicaría):\n` + `a.diff.slice(0, 40_000)`.

### `directorAgent: AgentFn`
```
async (c) => {
  const rows = c.db.prepare("SELECT * FROM approvals WHERE site_id = ? AND status = 'pending' AND kind IN ('post','fix') AND json_extract(payload_json, '$.director') IS NULL ORDER BY id LIMIT 5").all(c.site.id) as any[];
  if (!rows.length) return 'nothing to review';
  const out: string[] = [];
  for (const a of rows) {
    const text = await ask(c, { role: 'director', cwd: tmpdir(), tools: ['WebSearch', 'WebFetch'], maxTurns: 8, timeoutMs: 900_000, prompt: directorPrompt(c.site, a, audience(c)) });
    let v: Verdict; try { v = parseVerdict(text); } catch { v = { verdict: 'reject', score: 0, strengths: [], issues: ['El Director no devolvió un veredicto legible.'], top3: [], at: new Date().toISOString() }; }
    applyVerdict(c.db, a.id, v);
    out.push(`#${a.id} ${v.verdict} ${v.score}/10`);
    if (v.verdict === 'reject') await sendAlert(`🧑‍⚖️ Director rechazó ${a.title} (${v.score}/10) en ${hostOf(c.site)}: ${v.issues.slice(0, 3).join(' · ')}`);
  }
  return out.join('; ');
}
```
LimitError from `ask` must propagate (do not catch around `ask`).

### `applyVerdict(db, approvalId: number, v: Verdict): void`
Read the approval; if not `pending` return. Set `payload.director = v` and write payload_json back. If `v.verdict === 'reject'`: `UPDATE approvals SET status = 'rejected', decided_at = datetime('now'), note = ?` with note `` `Director ${v.score}/10: ${v.issues.join('; ')}`.slice(0, 1000) ``; and if `payload.topicId` is a number: `UPDATE topics SET status = 'rejected' WHERE id = ?`.

### `scorecard(db, siteId: number)` (deterministic, no LLM). Returns:
```
{
  experts: Record<expertKey, { open, done, failed, better, same, worse }>   // from opportunities: open = status 'open'; done/failed = status with updated_at >= now-7d; better/same/worse = outcome counts over all time
  gate: { reviewed, passed, rejected, avgScore }   // approvals of this site whose payload.director.at is within the last 7 days
  tokens: Record<agent, number>                    // SUM(tokens_in + tokens_out) from agent_runs for this site, last 7 days, grouped by agent
  search: weeklySummary(db, siteId).totals         // wrap in try/catch -> null
  ai: aiSummary(db, siteId)                        // try/catch -> null
  answers: { questions, named }                    // latest ai_answers row per question for this site: count, and how many have named = 1
  effects: effectsSummary(postEffects(db, siteId)).counts   // try/catch -> null
  ownerTodo: number                                // opportunities status 'open' AND action 'owner'
}
```
Keys of `experts` are only the experts that appear in this site's opportunities.

### `boardAgent: AgentFn` (weekly, per site)
```
async (c) => {
  const day = mxNow().date, data = scorecard(c.db, c.site.id);
  const text = await ask(c, { role: 'director', cwd: tmpdir(), tools: [], maxTurns: 2, timeoutMs: 600_000, prompt: `Eres el Director de la agencia que lleva ${c.site.url}. Escribe en español la junta semanal para el dueño, máximo 350 palabras, sin markdown pesado:
1) KPIs de la semana (clics no-marca, posiciones, visitas desde IA, preguntas de IA donde nos nombran) con números de abajo.
2) Por experto: qué hizo, qué resultado medido tiene (better/same/worse), y tu decisión: mantener, dar más trabajo o corregir. Nombres de expertos: ${JSON.stringify(EXPERTS)}.
3) Puerta de calidad: cuántos cambios revisaste, cuántos pasaron, puntaje medio; si rechazas casi todo, di qué tiene que mejorar el equipo.
4) Las 5 prioridades de la próxima semana, concretas.
5) Lo que necesitas del dueño (máx 3).
Usa solo estos datos; si no alcanzan para concluir, dilo.
${audience(c)}
DATOS: ${JSON.stringify(data)}` });
  c.db.prepare('INSERT INTO director_reports (site_id, kind, day, text, data_json) VALUES (?, ?, ?, ?, ?) ON CONFLICT(site_id, kind, day) DO UPDATE SET text = excluded.text, data_json = excluded.data_json').run(c.site.id, 'weekly', day, text, JSON.stringify(data));
  await sendAlert(`📋 Junta semanal ${hostOf(c.site)}\n${text.slice(0, 1500)}`);
  return text;
}
```

### `standupText(db, sites: Site[]): string` (deterministic)
For each site (same order as given): one line `` `${hostOf(s)}: ${done} hechas, ${failed} fallidas, ${running} en curso, ${ownerTodo} para el dueño, Director ${passed}/${reviewed} aprobadas` `` using opportunities updated in the last 24 h (done/failed/running) and approvals whose payload.director.at is in the last 24 h. Then a final line `` `Tokens hoy: ${todayTokens(db)} de ${dailyBudget()}` ``. Header line: `🗓️ Standup ${mxNow().date}`.

### `standupTick(db, sites: Site[], now = new Date(), alert = sendAlert): Promise<boolean>`
If `mxNow(now).hm < '08:00'` return false. If a `director_reports` row exists with site_id 0, kind 'standup', day = mxNow(now).date, return false. Else insert it (text = standupText) and `await alert(text)`; return true.

### `directorTick(db, sites: Site[], run: (db, agent, site, slot, args?) => Promise<void>): number`
For each site: if any approval `WHERE site_id = ? AND status = 'pending' AND kind IN ('post','fix') AND json_extract(payload_json, '$.director') IS NULL` exists, call `void run(db, 'director', site, null)` and count it. Return the count. (runAgent already de-duplicates by key.)

### `export const COMPANY_AGENTS: Record<string, AgentFn> = { director: directorAgent, board: boardAgent };`

## 4. `src/agents/scheduler.ts`
- `import { COMPANY_AGENTS, directorTick, standupTick } from './director.ts';`
- Add `const agentFn = (a: string) => AGENTS[a] ?? COMPANY_AGENTS[a];` and use it instead of `AGENTS[...]` in: `runAgent` (the call `AGENTS[agent](ctx)` -> `agentFn(agent)(ctx)`), `resumeQueued` (`!AGENTS[q.agent]` -> `!agentFn(q.agent)`), `retryQueued` (same).
- `capable()`: return `!!cfgOf(site)` when `agent === 'director' || agent === 'board'` (keep every existing branch).
- `SCHEDULE`: append `{ agent: 'board', days: [0], at: '19:00' }`.
- In `tick()`, after the company dispatch line, add:
  `directorTick(db, agentSites(db), runAgent);`
  `void standupTick(db, agentSites(db)).catch(e => console.error('standup:', e));`

## 5. `src/agents/warnings.ts`
In `draftWarnings`, for `a.kind === 'post' || a.kind === 'fix'`, push (after the existing checks):
- no `p.director` -> `'Waiting for the Director\'s review.'`
- `p.director.verdict !== 'ok'` -> `` `The Director scored this ${p.director.score}/10: ${(p.director.issues ?? []).join('; ')}` ``
Because `autoBlockers` already includes `draftWarnings`, auto mode will never publish a draft the Director has not passed. Update fixtures in test/auto.test.ts and test/today.test.ts only by adding `director: { verdict: 'ok', score: 9 }` to the payloads that must stay warning-free.

## 6. NEW `test/director.test.ts`
1. parseVerdict: `'{"verdict":"ok","score":9,"issues":[]}'` -> ok 9; `'{"verdict":"ok","score":7}'` -> reject (below PASS_SCORE); `'x {"verdict":"ok","score":"12","issues":["a",3]} y'` -> score 10, issues ['a']; `'no json'` throws.
2. applyVerdict reject: temp DB, a pending post approval with payload `{slug:'s',topicId:<id>}` and a topics row 'new' -> after reject: approval status 'rejected', note starts with 'Director 4/10', topic status 'rejected', payload.director.score === 4. applyVerdict ok keeps status 'pending' and stores payload.director.
3. draftWarnings: pending post without director -> includes "Waiting for the Director"; with director ok -> no Director warning; with reject verdict -> includes "scored this".
4. standupTick: with `now` at 07:00 Mexico City -> false; at 09:00 -> true and alert called once; second call same day -> false.
5. directorTick: with a fake `run` that records calls and two sites (one with an undecided pending post, one without) -> returns 1 and run called once with agent 'director'.
6. scorecard on an empty temp DB with one site -> returns an object with `experts: {}` and `gate.reviewed === 0` without throwing.

## 7. `src/agents/company.ts`: geo_source filter (one change only)
In the AI-answers detector, before counting citation domains, build `const rivals = new Set((db.prepare('SELECT domain FROM competitor_candidates WHERE site_id = ?').all(site.id) as { domain: string }[]).map(r => domain('https://' + r.domain)))` and skip a cited domain `d` when `rivals.has(d)`. Add one assertion to test/company.test.ts: a competitor_candidates row for 'foo.com' removes the 'foo.com' geo_source opp. (You may edit test/company.test.ts for this.)

## Definition of done (Claude runs outside your sandbox)
```
node --check src/agents/director.ts
node --test test/director.test.ts test/company.test.ts test/roles.test.ts test/auto.test.ts test/today.test.ts
npm test     # all pass (322 + new)
```
