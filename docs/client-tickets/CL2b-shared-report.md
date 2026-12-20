# Ticket CL2b: one shared renderer for the client report and the free check result + landing polish

Files you may change: `src/views/report.ts`, `src/views/check.ts`, `src/html.ts` (only `body.client` CSS), `test/report.test.ts`, `test/check.test.ts`. Forbidden: everything else, `data/`, commit, pm2. No new dependencies, no web fonts.

## Problem
`checkResult` re-implements the report body, so it lost CL1b's icons and its rule that `info` findings are never listed (the Maps group shows "no hours"/"no map position" next to 90/100).

## 1. One renderer (report.ts)
Export from `report.ts` and use from BOTH `reportPage` and `checkResult` (delete the duplicated markup/CSS/script in check.ts):
```ts
export function gradeCard(o: { host: string; score: number; letter: Letter; lang: Lang; checkedAt: string | null }): Html;
export function fixFirst(o: { findings: { rule_id: string; severity: string; subject: string }[]; platform: string; lang: Lang; site: string; platformChosen: boolean }): Html;
export function groupCards(o: { findings: { rule_id: string; severity: string }[]; lang: Lang; groups?: string[] }): Html;
export const COPY_SCRIPT: Html; // the copy button script, rendered once per page
```
- `host` shown without `www.` everywhere (grade card and page title).
- `info` findings: excluded from the grade, the fix-first list and the group lists in all three functions.
- `reportPage` passes `groups` = every key except `maps` (the crawler has no Local rules); `checkResult` passes all 5.
- `checkResult` keeps platform `other` and `platformChosen: true` (no platform form on the free page, so no "pick your platform" hint).

## 2. Google preview (check result only)
Inside the result, right after the grade card, a card titled "Así te ve la gente en Google" / "How people see you on Google": a Google-like snippet = host in small muted text, the page title as a 20px link-blue (`#1a0dab`) line clamped to 1 line with ellipsis, the description in 14px ink-2 clamped to 2 lines. Missing title → "(sin título)" / "(no title)" in muted italics; missing description → "(sin descripción: Google elegirá un texto al azar)" / "(no description: Google will pick random text)". Remove the title/description lines from the grade card.

## 3. Landing polish (check.ts + body.client CSS)
- Hero: H1 serif at `clamp(40px, 9vw, 72px)`, line-height 1.02, max-width 12ch; subtitle 18px ink-2, max-width 34em.
- Form: no card around it. Input and button on one row from 560px (input flexible, button auto), stacked below; both min-height 56px; input `border:2px solid var(--ink); border-radius:8px; font-size:18px; padding:0 16px; background:var(--surface)`; button primary 18px.
- "Qué revisamos" / "What we check": small uppercase spaced label (13px, letter-spacing .12em, muted); the 5 group cards in a grid `repeat(auto-fit, minmax(200px, 1fr))`, each with a 28px inline-SVG line icon (magnifier for found, heart-pulse for works, eye for looks, braces `{ }` for data, map pin for maps; `stroke: var(--ink)`, stroke-width 1.8, aria-hidden), the name as a serif 20px heading, desc 15px.
- Under the form, one muted line: "Gratis. Sin crear cuenta. Revisamos solo tu página de inicio." / "Free. No account needed. We only check your homepage."

## Tests
- report.test.ts: existing tests still pass; `reportPage` does not contain the Maps group name.
- check.test.ts: a result whose only Maps findings are `local.no_hours` (info) and `local.no_geo` (info) shows "Nada que arreglar aquí." in the Maps card and score 100; a result with `local.no_address` (warn) lists it with the warn icon's hidden label; the host `www.example.com` renders as `example.com`; the copy script appears exactly once.

## Done when
`node --test test/check.test.ts test/report.test.ts test/company-page.test.ts` passes. Report changed files.
