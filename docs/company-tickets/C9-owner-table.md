# Ticket C9: "100% needs you" as a table, one ticket per site

Repo: /home/darrkito/luvory-genius-generator/SEO-Watchdog. Execute exactly, no extra abstractions. Files: `src/views/company.ts`, `src/agents/triage.ts` (one prompt line), `test/triage.test.ts`, `test/company-page.test.ts`. Do NOT commit, do NOT restart pm2, do NOT touch `data/`. If inconsistent with the code answer `BLOCKED: <why>`.

1. `views/company.ts`: replace the "For you" section (heading, cards, empty state) with a section that comes FIRST, right after the banners and before the tokens card:
   - `<h2>100% needs you</h2>` and one line: `The team checked these and cannot do them without you.`
   - One card per site (order = `sitePriority`), titled `<b>{host}</b> · N to do`, with a table of two columns, header `Item` and `Decision`. Same rows and sort as the current `owner` list, but remove the `slice(0, 30)`.
   - Item cell: `itemName(o)` in bold, and below it `OWNER_NEEDS` label in small text when set.
   - Decision cell: `Yours: ` + `firstSentence(o.owner_ask || o.hypothesis)`; then `<details><summary>How to do it</summary>` holding the full `owner_ask`, the kit (steps and texts, or `Preparing the kit…` as today), `evidence.how`, the `evidence.url` link or `evidence.query`, and `What the team checked: {o.result}`; then the existing form with `Done` and `Not doing it`.
   - Empty state: `<div class="card empty">Nothing needs you right now.</div>`.
   - Table cells must wrap long words on a phone (`overflow-wrap:anywhere` on the cells, no horizontal scroll at 390px); reuse existing classes otherwise.
2. Exported pure helpers in `views/company.ts`:
   - `itemName(o)`: `maps_missing` -> `Google Maps`; `reviews_gap` -> `Google reviews`; an http(s) subject -> its pathname (or the hostname when the path is `/`), prefixed with `Page ` ; otherwise the subject.
   - `firstSentence(s)`: text up to the first `.`, `!` or `?` that is followed by whitespace or the end (so dots inside URLs and domains do not cut it); max 160 characters, cut at a space with `…`.
3. The page refreshes every 60 s and that closes any open `<details>`: change `{ refresh: 60 }` to `{ refresh: 600 }` on this page.
4. `triage.ts`, in `triagePrompt`, after the line that starts with `- owner es el último recurso`, add: `- La primera frase de ask dice qué tiene que hacer el dueño en máximo 15 palabras; los detalles van después.`
5. Tests: update the existing `For you` split to the new heading; add: two sites give two cards in priority order; a closed row is not in the section; `firstSentence('Registra a Vexon en https://a.com.mx/x. Luego espera.')` keeps the URL whole; `itemName` cases.

Run only the test files you changed and report.
