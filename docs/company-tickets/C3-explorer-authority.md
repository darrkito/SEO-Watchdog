# Ticket C3: Explorer (keeps the playbook current, Director filters) + Authority/PR expert

Repo: /home/darrkito/luvory-genius-generator/SEO-Watchdog. Builds on C1 (`src/agents/company.ts`) and C2 (`src/agents/director.ts`). Execute exactly; `BLOCKED: <why>` if something does not match the code. Git-spawning tests fail in your sandbox (EPERM): expected. NEVER delete a test.

## Files you may change
- `src/db.ts` (one table)
- `src/agents/director.ts` (add two agents to COMPANY_AGENTS)
- NEW `src/agents/explorer.ts`
- `src/agents/audience.ts` (`seoPlaybook()` only)
- `src/agents/scheduler.ts` (`capable()` and `SCHEDULE` only)
- NEW `test/explorer.test.ts`

## 1. `src/db.ts` SCHEMA
```sql
CREATE TABLE IF NOT EXISTS knowledge_proposals (
  id INTEGER PRIMARY KEY, created_at TEXT NOT NULL DEFAULT (datetime('now')), title TEXT NOT NULL, change TEXT NOT NULL,
  source_url TEXT NOT NULL, source_date TEXT NOT NULL DEFAULT '', evidence TEXT NOT NULL, why TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('accepted','rejected')), reason TEXT NOT NULL DEFAULT '');
```

## 2. NEW `src/agents/explorer.ts`
Imports: node:fs (`readFileSync`, `writeFileSync`, `existsSync`), node:path `join`, node:os `tmpdir`; `DATA_DIR` from `../db.ts`; from `./agents.ts`: `ask`, `audience`, `mxNow`, `type AgentFn`; `extractJson` from `./runner.ts`; `seoPlaybook` from `./audience.ts`; `upsertOpportunity` from `./company.ts`; `sendAlert` from `../alert.ts`.

```ts
export const UPDATES_FILE = () => join(DATA_DIR, 'knowledge-updates.md');
export const SOURCES = ['developers.google.com/search (docs y blog de Google Search Central)', 'status.search.google.com (actualizaciones de ranking)', 'blogs.bing.com/webmaster', 'seroundtable.com', 'searchengineland.com', 'whitespark.ca/blog', 'ahrefs.com/blog (estudios con datos)', 'arxiv.org (papers de generative engine optimization)', 'help.openai.com y perplexity.ai/hub (cómo citan fuentes)'];
export type Proposal = { title: string; change: string; source_url: string; source_date: string; evidence: 'google' | 'estudio' | 'opinion'; why: string };
```

### `cleanProposals(x: unknown): Proposal[]`
Array only (else []). Keep items where title, change, source_url are non-empty strings, `source_url` starts with `https://`, `change.split(/\s+/).length <= 80`, and evidence is one of the three values. Missing `source_date`/`why` -> ''. Max 5.

### `appendUpdates(accepted: Proposal[], day: string): void`
Append to `UPDATES_FILE()` one line per proposal: `` `- (${day}, ${p.evidence}) ${p.change} Fuente: ${p.source_url}` ``. Create the file with the header `# Actualizaciones del playbook (aprobadas por el Director)\n` if missing. Then keep only the header plus the LAST 40 `- ` lines.

### `explorerAgent: AgentFn`
1. `const known = existsSync(UPDATES_FILE()) ? readFileSync(UPDATES_FILE(), 'utf8') : ''`.
2. Scout call: `ask(c, { role: 'research', cwd: tmpdir(), tools: ['WebSearch', 'WebFetch'], maxTurns: 20, timeoutMs: 1_200_000, prompt })` where prompt (Spanish) says: you are the R&D explorer of an SEO/AEO/AIO/GEO/SXO agency serving small Mexican businesses; review what changed in the last 30 days in these sources: SOURCES (one per line); propose at most 5 changes to the playbook that are NEW (not already in the playbook or in the known updates below), concrete and applicable to small business sites; each must cite the exact page opened (https URL) and its date; evidence = 'google' only if it is official Google/Bing documentation or announcement, 'estudio' if it is a study with data, otherwise 'opinion'; do not propose tactics Google calls spam (scaled content, bought links, fake reviews). Then the current playbook (`seoPlaybook()`), then `ACTUALIZACIONES YA ACEPTADAS:\n${known}`. Answer ONLY with a JSON array `[{"title","change","source_url","source_date","evidence","why"}]`; `change` is the exact rule text to add, max 80 words, in Spanish.
3. `const props = cleanProposals(extractJson(text))` (extractJson throw -> treat as []). If none: return `'no new proposals'`.
4. Director call: `ask(c, { role: 'director', cwd: tmpdir(), tools: ['WebFetch'], maxTurns: 6, timeoutMs: 600_000, prompt })`: you are the Director; for each numbered proposal decide accept true/false with a reason (max 30 words). Reject: evidence 'opinion'; anything that contradicts section A of the playbook (Google's own guidance wins); anything already covered; anything vague or not applicable to small local business sites; any source you open that does not say what the proposal claims. Then the playbook and `JSON.stringify(props.map((p, i) => ({ i, ...p })))`. Answer ONLY `[{"i":0,"accept":true,"reason":"..."}]`.
5. Parse decisions (bad JSON -> all rejected with reason 'sin veredicto'). A proposal is accepted only if its decision has `accept === true` AND `evidence !== 'opinion'`.
6. Insert every proposal into `knowledge_proposals` with status and reason. `appendUpdates(accepted, mxNow().date)`.
7. If any accepted: `await sendAlert(`📚 Playbook actualizado: ${accepted.map(p => p.title).join(' · ')}`)`.
8. Return `` `proposals ${props.length}, accepted ${accepted.length}` ``.

### `authorityAgent: AgentFn` (per site)
1. Profile: `site_profiles.data_json` (parse safely, {} on error). Rivals: `SELECT domain FROM competitor_candidates WHERE site_id = ? AND status IN ('active','pinned','user_added')`. GEO sources: `SELECT subject FROM opportunities WHERE site_id = ? AND kind = 'geo_source' ORDER BY id DESC LIMIT 15`.
2. `ask(c, { role: 'research', cwd: tmpdir(), tools: ['WebSearch', 'WebFetch'], maxTurns: 15, timeoutMs: 1_200_000, prompt })`: you are the authority and digital PR expert for ${site.url}; find at most 8 REAL places where this business should be listed or mentioned and is not yet: industry or city directories, associations, supplier/partner pages, local press, review platforms, Wikidata; prioritise the domains AI assistants already cite (list) and where the rivals (list) appear; open each page to confirm it exists and accepts listings; never propose paid links, link exchanges, fake reviews or spam directories. Include `audience(c)` and the profile JSON. Answer ONLY `[{"domain","url","type":"directorio"|"asociacion"|"prensa"|"proveedor"|"resenas"|"wikidata","how","why"}]` with `how` max 40 words (the concrete step the owner takes) and `url` https.
3. For each valid item (domain+url+how non-empty strings, url starts with https://), `upsertOpportunity(c.db, { site_id: c.site.id, expert: 'autoridad', kind: 'mention', subject: item.domain.toLowerCase().replace(/^www\./, ''), hypothesis: item.why || 'Mención o listado real que refuerza autoridad y citas en IA.', evidence: { url: item.url, type: item.type, how: item.how }, kpi: 'mentions', impact: 3, confidence: 2, effort: 3, action: 'owner' })`. Max 8.
4. Return `` `mention targets ${n}` ``.

## 3. `src/agents/director.ts`
`COMPANY_AGENTS` becomes `{ director: directorAgent, board: boardAgent, explorer: explorerAgent, authority: authorityAgent }` (import from `./explorer.ts`).

## 4. `src/agents/scheduler.ts`
- `capable()`: `agent === 'explorer'` -> true only when `cfgOf(site)` exists AND the site's host (www stripped) is `'studioyume.mx'` (so it runs once a week, not once per site). `agent === 'authority'` -> `!!cfgOf(site)`.
- `SCHEDULE`: append `{ agent: 'explorer', days: [5], at: '13:00' }` and `{ agent: 'authority', days: [4], at: '13:00' }`.

## 5. `src/agents/audience.ts` `seoPlaybook()`
After the existing playbook text, if `join(DATA_DIR, 'knowledge-updates.md')` exists append:
`\n=== ACTUALIZACIONES RECIENTES DEL PLAYBOOK (aprobadas por el Director; si chocan con lo anterior, gana la sección A de Google) ===\n${content}\n=== FIN DE LAS ACTUALIZACIONES ===\n`. Import `DATA_DIR` from `../db.ts`. If the base playbook file is missing, behave as today (return '').

## 6. NEW `test/explorer.test.ts`
Use a temp `WATCHDOG_DATA` dir: set `process.env.WATCHDOG_DATA` BEFORE importing modules (dynamic `await import(...)`), because DATA_DIR is read at import time.
1. cleanProposals: drops non-https url, >80-word change, unknown evidence; caps at 5; non-array -> [].
2. appendUpdates: creates header; appending 45 entries keeps header + last 40 lines.
3. seoPlaybook includes the updates block after appendUpdates, and does not include it when the file is absent (delete it first).

## Definition of done (Claude runs outside your sandbox)
```
node --check src/agents/explorer.ts
node --test test/explorer.test.ts
npm test
```
