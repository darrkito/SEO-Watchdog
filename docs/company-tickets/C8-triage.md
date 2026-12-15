# Ticket C8: triage — the experts check and solve every item first; the owner only gets what only the owner can do

Repo: /home/darrkito/luvory-genius-generator/SEO-Watchdog (Node >=24 running .ts natively, `node:sqlite`, `node --test`). C7 is already in place. Execute exactly; do not redesign, no extra abstractions. If something here is inconsistent with the real code, stop and answer `BLOCKED: <why>`. Do NOT commit, do NOT restart pm2, do NOT touch `data/`.

## Why
`detect()` hard-codes `action: 'owner'` for nine kinds of task and nothing works on them: `kits.ts` only writes instructions for the owner. Most were solvable or wrong (page already back in Google, schema that already exists, page counts as goals, directories with no signup). New daily step: detect -> **triage** -> fixer/improver (then Director gate) or closed or waiting -> only the rest reaches the owner.

## Files you may change
`src/db.ts`, `src/agents/agents.ts` (section 10 only), NEW `src/agents/triage.ts`, `src/agents/company.ts`, `src/agents/kits.ts`, `src/agents/director.ts`, `src/agents/scheduler.ts`, `src/crawl.ts` (one SQL condition), `src/views/company.ts`, `test/kits.test.ts` and `test/company-page.test.ts` (fixtures only: set `triaged_at`), NEW `test/triage.test.ts`. Nothing else.

## 1. `src/db.ts`
Append to the try/ALTER list: `ALTER TABLE opportunities ADD COLUMN triaged_at TEXT`, `ALTER TABLE opportunities ADD COLUMN owner_needs TEXT`, `ALTER TABLE opportunities ADD COLUMN owner_ask TEXT`, `ALTER TABLE questions ADD COLUMN triaged_at TEXT`.

## 2. NEW `src/agents/triage.ts`

```ts
export const TRIAGE_GUIDE: Record<string, string> = {...}  // one per kind, below
export const OWNER_NEEDS = { cuenta: 'Crear una cuenta o verificar identidad', dinero: 'Aprobar un gasto', dato: 'Un dato que solo tú sabes', venta: 'Aprobar un cambio en una página que vende' } as const;
export type Decision = { decision: 'close' | 'wait' | 'fix' | 'improve' | 'owner'; reason: string; until?: string; slug?: string; url?: string; instructions?: string[]; needs?: keyof typeof OWNER_NEEDS; ask?: string };
```

The expert of the row (`o.expert`) is the one in charge; the guide is that expert's procedure. Guides (Spanish, keep the text):
- deindexed: `Revisa los hechos (estado HTTP, noindex, canonical, sitemap, estado de Search Console). Si Google ya la indexa: close. Si hay un bloqueo técnico en el repo: fix con la causa exacta. Si el contenido se repite con otra página del sitio: improve para diferenciarla, o close si sobra. Si todo está bien y solo falta que Google la rastree: wait 14 días.`
- rank_drop: `Mira primero el volumen: con pocas impresiones o posición peor que 30 es ruido: close. Si la página cambió hace menos de 6 semanas o hay una actualización de Google en curso: wait hasta la fecha que toque. Si otra página del sitio compite por la misma búsqueda: improve la que ya gana. Si a la página le falta información real: improve (solo posts).`
- selling_ctr: `Compara title y meta con los resultados reales de esa búsqueda. Si el problema no es el title (la búsqueda es informativa o de marca, o el CTR es normal para su posición): close. Si un title mejor ayudaría: owner con needs "venta" y en ask el title y la meta exactos que propones.`
- win: `Comprueba en el repo y en la página viva si lo que pide ya existe (un subtipo de schema cuenta, por ejemplo ProfessionalService es LocalBusiness). Si ya existe, no aplica o va contra las reglas del dueño: close. El número de páginas o de palabras nunca es un objetivo. Schema o title que falta en una página que no vende: fix. Falta información real en un post: improve.`
- geo_source: `Abre el sitio citado y busca cómo entrar. Si no acepta altas, solo vende espacios, es un competidor o es su propio ranking: close. Si hay alta gratis o contacto editorial real: owner con needs "cuenta" y en ask la URL exacta del alta o del contacto.`
- mention: same text as geo_source.
- ai_lost: `Mira a quién recomienda ahora y por qué. Si un post nuestro puede responder mejor esa pregunta: improve con lo que falta. Si fue una sola medición: wait 14 días. Si depende de estar en un directorio: close (geo_source ya lo cubre).`
- maps_missing: `Busca el negocio en Maps por nombre y teléfono. Si ya tiene perfil o el negocio no atiende en un lugar: close con la prueba. Si de verdad no existe y aplica: owner con needs "cuenta".`
- reviews_gap: `Pedir reseñas requiere al dueño: owner con needs "cuenta" salvo que el dato del rival sea incorrecto: close.`
- rival_new_page: `Abre la página del rival. Si ya cubrimos esa necesidad o no es nuestro negocio: close. Si a un post nuestro le falta algo concreto que el cliente necesita: improve.`

### Pure functions (exported, tested)
- `parseDecision(text: string, o: any, ctx: { today: string; slugs: string[]; canImprove: boolean; canFix: boolean }): Decision | null` using `extractJson`. Return null (invalid) unless: `reason` is a string of at least 40 characters (cut at 500); `close`: nothing else; `wait`: `until` is `YYYY-MM-DD` after today and at most 60 days ahead; `improve`: `ctx.canImprove`, `slug` in `ctx.slugs`, 1-5 non-empty string instructions (each cut at 400); `fix`: `ctx.canFix`, 1-5 instructions, `url` optional (default: o.subject if it is an http URL, else the site URL); `owner`: `needs` is a key of OWNER_NEEDS and `ask` is at least 20 characters (cut at 1200).
- `applyDecision(db, o: any, d: Decision): string`. Always set `triaged_at = datetime('now')`, `updated_at = datetime('now')`, `result = reason`. Then:
  - close -> `status='dismissed'`.
  - wait -> stays `open`, `snooze_until = until`, and `triaged_at = NULL` (it is checked again when the wait ends).
  - improve -> `action='improver'`, `action_args = {slug, query: evidence.query ?? undefined, reasons: instructions}`.
  - fix -> upsert into `findings` (`site_id, rule_id = 'task.' + o.kind, subject = url, severity = 'info', message = instructions joined with ' | ', evidence_json = JSON {opp: o.id, reason}, ref = 'opp:' + o.id`), on conflict update message/evidence/ref and set `status='open', resolved_at=NULL`; read its id; `action='fixer'`, `action_args = {ids:[id]}`.
  - owner -> `action='owner'`, `owner_needs = needs`, `owner_ask = ask`, `kit = NULL`.
  Return `${o.kind} ${o.subject}: ${decision}`.
- `triagePrompt(site, o, facts, brief, cfgNotes)`: Spanish. Structure: role line `Eres el experto de ${EXPERTS[o.expert]} del equipo que lleva ${site.url}. Esta tarea llegó a la mesa: tu trabajo es RESOLVERLA sin molestar al dueño.`; TAREA, POR QUÉ, EVIDENCIA, HECHOS YA COMPROBADOS (facts JSON), INTENTOS ANTERIORES (`o.result` when set), PROCEDIMIENTO (guide), the site's rules (`cfg.fixRules ?? cfg.rules`), the brief, then these rules:
  `- Comprueba antes de decidir: usa el repo (Read, Grep, Glob) y la web. No supongas.`
  `- owner es el último recurso: solo si hace falta una cuenta o identidad del dueño (cuenta), gastar dinero (dinero), un dato del negocio que no está en el repo ni en el sitio (dato) o cambiar una página de producto o servicio (venta).`
  `- No propongas crear páginas nuevas, cambiar precios, ni tocar una página cambiada hace menos de 6 semanas.`
  `- fix es para cambios técnicos o de title/meta en páginas que no venden. improve es solo para posts del blog: slug debe ser uno de SLUGS.`
  `- Las instrucciones deben ser exactas: qué archivo o página, qué está mal y qué debe decir.`
  and the JSON contract of Decision: `Responde SOLO JSON {"decision":"close|wait|fix|improve|owner","reason":"qué comprobaste y por qué (máx 60 palabras)","until":"YYYY-MM-DD","slug":"","url":"","instructions":[""],"needs":"cuenta|dinero|dato|venta","ask":"lo que el dueño debe hacer, en 1 a 3 frases, con la URL o el texto exacto"}`.

### `triageFacts(c, o, deps = { inspect: inspectUrl, fetch, updates: fetchRankingUpdates })`
Deterministic, each piece in its own try/catch:
- `googleUpdates` (call once per agent run, pass it in).
- `measuring`: entries of `measuring(db, site.id)` as `{slug: until}`.
- kinds with a URL (`deindexed`, `selling_ctr`, or `evidence.page`): GET the URL (only when its hostname equals the site's, `AbortSignal.timeout(20_000)`, `redirect: 'manual'`) -> `{status, location, robots: <meta robots content>, xRobots, canonical, title}`; `inSitemap` from `pages.in_sitemap`; the `index_status` row.
- `deindexed`: live `inspect(gsc_key, gsc_property, url)`. If verdict is `PASS`: update `index_status` (verdict, state, last_crawl, checked_at, dropped_at NULL) and flag `indexedNow: true`.
- `evidence.query`: the site's pages receiving that query in the last 28 days (page, impressions, position; top 5).

### `triageAgent: AgentFn`
1. Rows: `status='open' AND action='owner' AND triaged_at IS NULL AND (snooze_until IS NULL OR snooze_until <= datetime('now')) AND kind IN (keys of TRIAGE_GUIDE)` for this site, sort by `oppScore` desc, at most 4.
2. For each: facts. No model call when the answer is already known: `indexedNow` -> close with reason `Google ya la indexa de nuevo (comprobado en vivo con Search Console).`; `VANITY_GAP.test(o.subject)` -> close with reason `El número de páginas o de palabras de un rival no es un objetivo: una necesidad, una página.`
3. Otherwise `ask(c, { role: 'analyst', cwd, tools: ['Read','Grep','Glob','WebSearch','WebFetch'], maxTurns: 15, timeoutMs: 900_000, prompt })`, where `cwd` = `prepareWorktree(c.cfg, 'agent/triage')` (once per run, only if a model call is needed). `slugs` = slugs of `blogTwins(db, site)`; `canImprove/canFix` = `c.cfg.capabilities.includes('improver' / 'fixer')`.
4. `parseDecision` null: `attempts = attempts + 1`; when that reaches 2, apply `{decision:'owner', needs:'dato', reason:'El equipo no pudo decidir esta tarea con los datos disponibles; hay que revisarla a mano.', ask: o.hypothesis}` (bypassing the ask length check), else leave it for the next run. A thrown LimitError must propagate; any other error on one row counts as an attempt and continues with the next.
5. Questions: open rows of `questions` with `triaged_at IS NULL` for this site (max 2 per run): `questionPrompt` asks the model (same tools/cwd) to look in the repo and the live site for a published business fact that answers it: `{"decision":"answer|owner|drop","quote":"cita literal de 25+ caracteres","file":"ruta en el repo","question":"pregunta concreta reescrita"}`. `drop` is for questions that ask for repo work (paste a block, dates, sitemap), not for a business fact.
   - answer: valid only if `file` resolves inside the worktree (reject absolute paths and `..`; compare `realpathSync`), is not matched by `FORBIDDEN`, and the file contains the quote after whitespace normalisation -> `answer = 'Dato ya publicado en el sitio (' + file + '): ' + quote`, `status='answered'`, `answered_at=now`.
   - drop: DELETE the row (a dismissed question would block the topic forever).
   - owner or invalid: set `triaged_at=now`; if `question` is a string of 15-300 characters, replace the generic text with it.
6. Return a one-line summary: `solved N (close a, fix b, improve c, wait d), owner e, questions f` or `nothing to triage`.

### `triageTick(db, sites, run, hm)`
Copy the shape of `kitsTick`: only `06:00 <= hm < 22:00`; for each site by priority with pending rows or questions, no failed `triage` queue row, and no `triage` run in the last 2 hours -> `void run(db, 'triage', site, null)`.

## 3. `company.ts`
- `upsertOpportunity`, existing row `open` with `triaged_at` set: update hypothesis, evidence_json, kpi, impact, confidence, effort and updated_at, but KEEP `action` and `action_args`. On reopen also set `triaged_at=NULL, kit=NULL, owner_needs=NULL, owner_ask=NULL`.
- `dispatchTick`, after a run: a `fixer` run of a triaged row whose output starts with `no changes` or `those findings are no longer open`: `attempts = attempts + 1`, `status='open'`, `action='owner'`, `triaged_at=NULL`, `result=output`, so the expert sees why and decides again; when `attempts` is already >= 2 leave it as `failed`.
- When a row with action `fixer` and kind != 'findings' ends `done`: set its finding (`ref = 'opp:' || id`) to `resolved`. In C7's `applyVerdict` retry path for `kind='fix'`: set that finding back to `open`.

## 4. `crawl.ts`
In the `stale` query add `AND rule_id NOT LIKE 'task.%'`.

## 5. `kits.ts`
`pending` also requires `triaged_at IS NOT NULL`. `kitPrompt` adds, when set, `QUÉ SE NECESITA DEL DUEÑO: ${o.owner_ask}` and `LO QUE YA COMPROBÓ EL EQUIPO: ${o.result}`. Update the test fixture accordingly.

## 6. `scheduler.ts`
`capable`: add `'triage'` to the `director/board/authority/kits` group. `tick`: call `triageTick(...)` right before `kitsTick(...)`. `COMPANY_AGENTS` (director.ts): add `triage: triageAgent`.

## 7. `director.ts` reports
- `scorecard`: `ownerTodo` counts only `triaged_at IS NOT NULL`; add `ownerTasks` (subject, kind, owner_needs, owner_ask; max 10, same filter), `teamSolved` (rows with `triaged_at >= now-7 days` and `(status = 'dismissed' OR action != 'owner')`), `waitingTriage` (open, owner, not triaged), and `visitsMeasuredSince` (`SELECT MIN(date) FROM ai_traffic WHERE site_id = ?`).
- Board prompt, item 5 becomes: `5) Lo que necesitas del dueño: SOLO lo que está en ownerTasks (máx 3, con su owner_ask). No le pidas revisar listas, accesos ni datos que no estén ahí. Si ownerTasks está vacío, escribe "Nada esta semana".` Also add: `Si visitsMeasuredSince es reciente (menos de 30 días), un número bajo de visitas no significa que la medición esté rota.`
- `standupText`: `ownerTodo` uses the same triaged filter; add `, ${solved} resueltas por el equipo` = rows triaged in the last 24 hours that are `dismissed` or have `action != 'owner'`.

## 8. `views/company.ts`
- "For you": only `action='owner' AND triaged_at` set and not snoozed. Each card shows, right under the title, `OWNER_NEEDS[o.owner_needs]` as a bold label when set, then `owner_ask`, then the existing content. The result/what was checked goes in a `<details><summary>What the team checked</summary>`.
- New section after it, `<h2>The team is on it</h2>`: one card: `N waiting for an expert`, and a table (site, expert, what, state) of open owner rows not triaged (`Being checked`) and snoozed rows (`Waiting until DATE: reason`), max 40.
- "Backlog" excludes snoozed rows. 
- "Recent work": include `dismissed` rows that have a `result`, shown as `closed`; limit 30; each `dismissed` row gets a `Reopen` button (`do=reopen`).
- `companyPost`: accept `reopen`: only for `dismissed` rows -> `status='open', triaged_at=datetime('now'), action='owner', owner_needs=NULL, snooze_until=NULL`; message `Reopened. It is in your list again.` The other actions keep the "must be open" rule.

## 9. Tests (`test/triage.test.ts`)
Temp DB. Cover: `parseDecision` (each decision valid, and: short reason, wait too far, unknown slug, improve without capability, owner without needs -> null); `applyDecision` for all five (including finding upsert and that a second apply reuses the finding); `upsertOpportunity` keeps the triaged action; `triageTick` hours and 2 h throttle; kits wait for triage; company page hides untriaged rows from "For you" and shows them in "The team is on it"; reopen; question path traversal (`../x`, absolute) and a quote that is not in the file are refused; crawl does not resolve `task.*` findings (test the SQL condition if a crawl fixture is too heavy).

## 10. Gaps left by C7 (small, do them too)
a. `writerAgent`, scheduled branch (no `topicId`): today it always picks the top topic, so one topic waiting for measurement would block the weekly post. Select up to 10 topics with the same query (`LIMIT 10`) and try them in order: return the first result that does not match `/^skipped: .*measuring until/`; if all match, return the last one.
b. `detect`, topic backlog query: exclude topics whose `new_post` opportunity (same site, `subject = topics.slug`) has `snooze_until > datetime('now')`, so the LIMIT 3 is not used up by waiting ones.
c. `dispatchTick`: when the run was `skipped` (no model work done), set `lastAt = 0` before returning so the next tick tries the next task instead of waiting two hours. The snooze guarantees it ends.
d. `applyVerdict`, `kind='fix'` approvals have no slug or topic, so `tries` counts unrelated fixes. For `fix`, decide with the linked opportunity: retry only if one is found and its `attempts < 1`.
Tests for a (a pure helper is fine), b, c and d go in `test/triage.test.ts`.

Finish by running `npm test` and report the pass/fail numbers and every file changed.

Note: your sandbox cannot run the git-based tests (`EPERM`); that is expected. Run the tests you can and say which ones you could not run; the full suite is run outside.
