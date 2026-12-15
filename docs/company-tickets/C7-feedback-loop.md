# Ticket C7: the Director's corrections are used, and doomed drafts are never written

Repo: /home/darrkito/luvory-genius-generator/SEO-Watchdog (Node >=24 running .ts natively, `node:sqlite`, `node --test`). Execute exactly; do not redesign, no extra abstractions. If something here is inconsistent with the real code, stop and answer `BLOCKED: <why>`. Do NOT commit, do NOT restart pm2, do NOT touch `data/`.

## Why (measured 2026-12-11..15)
24 of 26 drafts were rejected by the Director (~6.2M tokens). Repeated causes: merge drafts dated months in the future, pages changed less than 6 weeks ago, diffs cut before the post text (generated files come first), and the Director's corrections were stored as a note and never used while the task was marked `done`.

## Files you may change
`src/db.ts`, `src/agents/googleupdates.ts`, `src/agents/auto.ts`, `src/agents/measuring.ts`, `src/agents/agents.ts`, `src/agents/director.ts`, `src/agents/company.ts`, `test/googleupdates.test.ts`, NEW `test/feedback-loop.test.ts`. Nothing else. Do not weaken or delete existing tests.

## 1. `src/db.ts`
Append to the existing try/ALTER list: `ALTER TABLE opportunities ADD COLUMN snooze_until TEXT`, `ALTER TABLE opportunities ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0`.

## 2. `googleupdates.ts`: a pre-announced update is not running
Google publishes "Preannounced the ... core update ... scheduled to be released in December 2026" as an incident with `begin` and no `end`. Today that is treated as in progress.
- Each returned item gets an extra key `announced: true` ONLY when it is open (`end == null`), `item.updates` is a non-empty array and EVERY `updates[].text` matches `/^\s*pre-?announced/i`. In every other case do not add the key (existing deepEqual tests must keep passing).
- `auto.ts` `autoBlockers`: the "Google core update in progress." check must ignore items with `announced`.
- Update the return type (`announced?: true`).
- Test: pre-announced incident returns `announced: true`; the same incident with a second update "Released the ..." does not have the key. Also test that `autoBlockers` does not block on an announced one (extend in the new test file).

## 3. `measuring.ts`: know when a post was really changed
Add `export function changedRecently(text: string, today: string, days = 42): string | null`: collect every `YYYY-MM-DD` on a line whose key matches `/\b(modifiedAt|dateModified|updatedDate|updated|lastmod|publishedAt|datePublished|pubDate|date)\b/i`, ignore dates after `today`, take the latest; if it is less than `days` days before `today` return the first free day (latest + days) as `YYYY-MM-DD`, else null. Pure string/date code, UTC.

## 4. `agents.ts`
a. `writerAgent`: when the chosen topic's `action` starts with `merge:`, use `mxNow().date` as `publishAt` (both the topicId branch and the scheduled branch). New posts keep their dates.
b. Waiting for measurement. At the very start of `draftTopic`, after `startDraft`, when `s.merge` is set and `topic.improveAction !== 'retitle'` and the run was not a plain owner click on the improver (that is: skip this check when `topic.improve` is true and `c.args?.reasons` is not set): 
   `const until = measuring(c.db, c.site.id).get(s.merge)?.until ?? changedRecently(currentOf(s.cfg, s.wt, s.merge), mxNow().date)`; if `until`, return `` `skipped: ${s.merge}: measuring until ${until}` `` before any model call.
   In `improverAgent`, the early return for `row.action === 'measuring'` in the `reasons` branch must use the same text with the date: `skipped: ${slug}: measuring until ${measuring(c.db, c.site.id).get(slug)?.until}` (fall back to the current text when there is no date).
c. Use the Director's corrections. Add `export function directorFeedback(db, siteId: number, slug: string): string | undefined`: newest approval of that site, `kind = 'post'`, `status = 'rejected'`, `json_extract(payload_json,'$.slug') = slug`, `json_extract(payload_json,'$.director.verdict') = 'reject'`, `datetime(COALESCE(decided_at, created_at)) >= datetime('now','-30 days')`. Return `'El Director rechazó el borrador anterior (' + score + '/10). Corrige TODO esto:\n- ' + issues.join('\n- ')`, or undefined when there are no issues.
   In `draftTopic`, set `c.priorFailure ??= directorFeedback(c.db, c.site.id, s.merge ?? topic.slug)` before drafting (the hybrid planner already prints `priorFailure`). In the non-hybrid `run` prompt add `c.priorFailure` as one line when set. The slug stored in the approval can differ from `topic.slug` for new posts: also match on `json_extract(payload_json,'$.topicId') = topic.id` when `topic.id` is not null (give the function an optional 4th param `topicId?: number | null`).
   `priorFailureSection` in prompts.ts cuts at 1500 characters: do not change it; instead cap each issue at 220 characters in `directorFeedback`.

## 5. `director.ts`
a. `directorPrompt(site, a, brief, derived: string[] = [], today = mxNow().date)`:
   - `const { diff, removed } = stripDerived(a.diff, derived)` (import from agents.ts).
   - Replace the scheduled date: if `p.publishAt` matches `YYYY-MM-DD` and is after `today`, `diff.split(p.publishAt).join(today)`.
   - Order the per-file chunks so `sitemap.xml` chunks go last, then slice at 60_000 characters; when cut, append a line `[diff cortado: faltan N caracteres; no rechaces por lo que no se ve]`.
   - Show the title without our internal prefix: strip `/^(New post|Update|Improve): /` and print `TIPO: ${a.kind} (${'post nuevo' | 'actualización de un post existente' | 'cambio'})`.
   - Add these lines after the brief: `HOY: ${today}. La fecha de publicación la pone el código al publicar: no la juzgues.` and, if `removed.length`, `Archivos generados que no se muestran: ${removed.join(', ').slice(0, 400)}`.
   - `directorAgent` passes `c.cfg?.derivedPaths ?? []`.
b. A rejection must carry a reason. In `directorAgent`, if the parsed verdict is `reject` with zero issues, ask once more with the same prompt plus `\nTu respuesta anterior rechazó sin decir por qué. Responde de nuevo con issues concretos.`; if it still has none, use issues `['El Director no explicó el rechazo.']`.
c. `applyVerdict` on reject, after marking the approval rejected:
   - `const text = v.issues.join(' ')`; `duplicate = /canibali|cannibali/i.test(text)`.
   - `tries` = number of approvals of this site with a Director `reject` verdict (including this one) that share `topicId` (when numeric) or otherwise the same `slug`, created in the last 30 days.
   - `retry = !duplicate && tries < 2 && v.issues.length > 0`.
   - Topic: when `topicId` is a number, status becomes `'new'` if retry, else `'rejected'` (as today).
   - Opportunity: find the one of this site whose `result LIKE 'draft #' || approvalId || ' %'`. If found: retry -> `status='open', attempts=attempts+1, measure_at=NULL, snooze_until=NULL`; duplicate -> `status='dismissed', measure_at=NULL`; else -> `status='failed', measure_at=NULL`. Always set `result` to the same `Director N/10: ...` note (max 500 chars) and `updated_at`.
   - The existing test "apply verdict rejects topic or retains pending approval" expects the topic to be `rejected` after one 4/10 rejection with issue `bad`. Update ONLY that assertion to `'new'` (first rejection now retries) — you may edit `test/director.test.ts` for that single assertion.
   - Same for `kind = 'fix'` approvals: the opportunity is found by `result LIKE 'fix batch approval #' || approvalId || ':%'`; no topic.
   - The Telegram alert on reject stays, but add ` (se reintenta con estas correcciones)` when it will retry: make `applyVerdict` return `'ok' | 'retry' | 'rejected'`.

## 6. `company.ts`
a. `dispatchTick` candidates: add `AND (snooze_until IS NULL OR snooze_until <= datetime('now'))` (same for `snooze_until` given as a plain date).
b. After a run with status ok and `output` starting with `skipped`: do not mark `done`. Set `status='open'`, `result=output`, `updated_at=now`, `snooze_until` = the date in `/until (\d{4}-\d{2}-\d{2})/` if present, else `datetime('now','+7 days')`.
c. A `failed` run gets one more chance: if the row's `attempts` is 0, set `status='open', attempts=1, result=<error>, snooze_until=datetime('now','+1 day')`; otherwise `failed` as today. The returned record text uses the final status.
d. `upsertOpportunity` when it reopens an old row also resets `attempts = 0, snooze_until = NULL`. `updated` must not touch `attempts`/`snooze_until`.
e. The dispatcher must pick a retry: in the writer path the opportunity's `action_args` has `topicId`; it works because the topic is back to `'new'`.
f. `detect`, rank drops: skip when `x.before.clicks < 1 && x.before.position > 30` (noise: nobody sees position 60).
g. `detect`, competitor wins: skip actions matching the exported constant `VANITY_GAP = /has \d+ pages on this topic|'s page has \d+ words/` (page counts and word counts are not goals; owner rule: one need, one page).

## 7. Tests (`test/feedback-loop.test.ts`)
Use a temp DB like `test/director.test.ts`. Cover: announced update; `changedRecently` (recent, old, future date ignored, no date); `directorPrompt` strips derived files, replaces the future date, hides the prefix; first rejection reopens topic + opportunity with the note and attempts 1; second rejection ends as `failed`/`rejected`; cannibalization is dismissed at once; `directorFeedback` returns the issues; dispatcher snoozes a `skipped ... until DATE` run and does not pick a snoozed row; failed run retried once then `failed`; VANITY_GAP and rank_drop noise filters in `detect`.

Finish by running `npm test` and report the pass/fail numbers and every file changed.
