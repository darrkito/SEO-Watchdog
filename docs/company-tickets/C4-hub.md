# Ticket C4: the company Hub page (/company) in SEO-Watchdog

Repo: /home/darrkito/luvory-genius-generator/SEO-Watchdog. Builds on C1-C3 (`src/agents/company.ts`, `src/agents/director.ts`, `src/agents/explorer.ts`, tables `opportunities`, `director_reports`, `knowledge_proposals`). Execute exactly; `BLOCKED: <why>` if something does not match. Git tests fail in your sandbox (EPERM): expected. NEVER delete a test. UI copy is in English like the rest of the app; agent-written text (reports, hypotheses) is shown as stored.

## Files you may change
- NEW `src/views/company.ts`
- `src/dashboard.ts` (one GET route, one POST route, `agentReturnPath` allow-list)
- `src/html.ts` (nav item + the `place` list in SCRIPT)
- `src/agents/company.ts` (add `lastDispatch` only, section 4)
- `src/views/today.ts` (one line, section 5)
- NEW `test/company-page.test.ts`

## 1. NEW `src/views/company.ts`
Use the existing helpers exactly as `src/views/today.ts` does: `h`, `layout` from `../html.ts`; `agentSites`, `cfgOf` from `../agents/scheduler.ts`. From `../agents/company.ts`: `EXPERTS`, `oppScore`, `sitePriority`, `hostOf`, `todayTokens`, `dailyBudget`, `lastDispatch`.

`export function companyPage(db: DatabaseSync, msg?: { error?: string; ok?: string }): string` returns `layout('Team', ...)` with `{ refresh: 60 }` and these sections in order (each an `<h2>` + cards, reuse classes `card`, `btn`, `banner`, `small`, `empty`, tables like other pages):

1. **Header** `<h1>Team</h1>`, flash banners like today.ts, then one card: `Tokens today: X of Y` (todayTokens / dailyBudget, thousands separated), `Dispatcher: <lastDispatch.result> (<time ago or 'not run yet'>)`.
2. **Director**: latest `director_reports` row with kind 'standup' shown in `<pre style="white-space:pre-wrap">`; then for each site that has a 'weekly' report (latest one per site, sites ordered by `sitePriority`), a `<details>` with summary `"<host> · weekly report <day>"` and the text in `<pre style="white-space:pre-wrap">`. Then a line: `Quality gate, last 7 days: R reviewed, P passed, average score S` computed from approvals whose `json_extract(payload_json,'$.director.at') >= <ISO of now-7d>` (avg of `$.director.score`, one decimal; `–` when none). Empty state: `The Director has not reported yet.`
3. **For you**: open opportunities with `action = 'owner'`, ordered by site priority then `oppScore` desc, max 30. Card per item: `<b>${host} · ${EXPERTS[expert] ?? expert}</b>`, the subject, the hypothesis, and from `evidence_json` show `how` and `url` (as link, `rel="noopener"`, `target="_blank"`) when present, otherwise `query`. Two buttons in a form posting to `/company/opp` with hidden `id`: `name="do" value="done"` (label "Done") and `value="dismiss"` (label "Not doing it"). Empty: `Nothing for you right now.`
4. **Team**: one card per expert key in `EXPERTS` except `director`, shown only if it has any opportunity: label, then `Open N · done 7d N · failed 7d N · results: better N, same N, worse N`, and if a row with status 'running' exists for that expert: `Working on: <kind> <subject> (<host>)`.
5. **Backlog**: table of open opportunities with `action != 'owner'`, sorted by `oppScore` desc then site priority, max 40. Columns: Site, Expert, What (`kind: subject`), Action, Score (one decimal), and a form button "Skip" (`do=dismiss`).
6. **Recent work**: last 20 opportunities with status in ('done','failed') ordered by `updated_at` desc. Columns: When (updated_at), Site, Expert, What, Status, Result (first 160 chars of `result`), Outcome (`outcome ?? (measure_at ? 'measuring until ' + measure_at.slice(0,10) : '–')`).
7. **Playbook updates**: last 10 `knowledge_proposals` by id desc: title, status (accepted/rejected), reason, source link, evidence. Empty: `No proposals yet (the explorer runs on Fridays).`
8. **Spend, last 7 days**: table from `SELECT agent, site_id, SUM(tokens_in + tokens_out) t, COUNT(*) runs FROM agent_runs WHERE started_at >= datetime('now','-7 days') GROUP BY agent, site_id ORDER BY t DESC LIMIT 40`. Columns: Agent, Site (host), Runs, Tokens.

Host for a site_id: look up `sites.url` and use `hostOf`; unknown -> `#<id>`.

`export function companyPost(db: DatabaseSync, form: URLSearchParams): string`
- `id` must be a positive integer of an existing opportunity, `do` must be `done` or `dismiss`, else throw `Error('Invalid request.')`.
- `done`: only from status 'open' -> `status='done', result='done by owner', updated_at=datetime('now')`; returns `'Marked as done.'`
- `dismiss`: from 'open' -> `status='dismissed', updated_at=datetime('now')`; returns `'Skipped. It will not come back.'`
- Other statuses -> throw `Error('That item is no longer open.')`.

## 2. `src/dashboard.ts`
- Import `companyPage, companyPost` from `./views/company.ts`.
- In the POST branch, before `if (url.pathname === '/sites')`: `if (url.pathname === '/company/opp') { try { return redirect(res, '/company?ok=' + encodeURIComponent(companyPost(db, form))); } catch (e) { return redirect(res, '/company?err=' + encodeURIComponent((e as Error).message)); } }`
- GET: next to `/activity`: `if (url.pathname === '/company') return send(res, 200, companyPage(db, flash));` (use the same `flash` variable the other GET routes use).
- `agentReturnPath`: add `'/company'` to the allowed list.

## 3. `src/html.ts`
- `nav`: insert after the Approve entry: `['/company', 'Team', 'M16 11a3 3 0 1 0-3-3 M8 11a3 3 0 1 0-3-3 M2 20c0-3 3-5 6-5s6 2 6 5 M14 15c3 0 8 1 8 5']`.
- In `SCRIPT`, add `'/company'` to the array in `place=...includes(path)`.

## 4. `src/agents/company.ts`
Add `export let lastDispatch: { at: number; result: string } | null = null;` and in `dispatchTick`, whenever the function returns a value other than `'not yet'` and `'busy'`, set `lastDispatch = { at: deps.now, result }` before returning (wrap: compute result, assign, return). Do not change any other behavior.

## 5. `src/views/today.ts`
Under the Auto mode line add one paragraph: `<p><a href="/company">Team: N things for you · M in the backlog</a></p>` with N = open owner opportunities, M = open non-owner opportunities.

## 6. NEW `test/company-page.test.ts`
Temp DB (like test/auto.test.ts). Insert a site, two opportunities (one owner with evidence `{url:'https://x.com',how:'Sign up'}`, one improver), a standup report and a knowledge proposal.
1. `companyPage` HTML contains 'Team', 'Sign up', 'https://x.com', the standup text, the proposal title and 'Not doing it'.
2. `companyPost` done -> status 'done'; second call -> throws 'no longer open'; dismiss on the other -> 'dismissed'; bad id -> throws 'Invalid request'.
3. HTML escapes a hypothesis containing `<script>` (assert it does not contain `<script>alert`).

## Definition of done (Claude runs outside your sandbox)
```
node --check src/views/company.ts
node --test test/company-page.test.ts
npm test
```
