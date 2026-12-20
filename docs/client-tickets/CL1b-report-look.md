# Ticket CL1b: client report look + one logic fix

Files you may change: `src/views/report.ts`, `src/html.ts` (only the `body.client` CSS), `test/report.test.ts`. Forbidden: everything else, `data/`, commit, pm2. No web fonts, no images, no new dependencies.

## 1. Logic fix (report.ts)
Each group card lists only rules with severity `critical` or `warn` (the same rows its grade counts). `info` findings are never listed anywhere on the client page. Test: a site with only an `info` finding in Content shows "Nada que arreglar aquí." in that group and score 100.

## 2. Look (everything scoped to `body.client`, so operator pages do not change)
Reference: the owner's own app storefront-search-grader.lovable.app (warm, printed report-card feel). Put the CSS in `SHELL_CSS` under `body.client` selectors (remove the inline `<style>` from report.ts if you move its rules there).
- Colors (light only for client pages: `body.client{color-scheme:light}` and override the CSS vars on `body.client` so dark mode does not apply): page `#f7f2e7`, surface `#fffdf7`, ink `#10261b`, ink-2 `#3d5245`, muted `#5f6f64`, line `#10261b`, accent `#1f6b3a`.
- Grade colors via a class on the element, `g-A` … `g-F`: A `#1f7a3a` on `#dff3e3`; B `#4d7c0f` on `#ecf5d9`; C `#a16207` on `#fdf1d6`; D `#c2410c` on `#fde6d8`; F `#b91c1c` on `#fde2e2`.
- Headings (`h1,h2,h3,.grade-letter`) use `ui-serif, Georgia, "Times New Roman", serif`, weight 700, tight letter-spacing (-0.01em). Body text keeps the system sans.
- Cards: `border:2px solid var(--ink); border-radius:12px; background:var(--surface)`; 12px gap between cards (no doubled borders, no extra top margin inside cards: the group name must sit 16px from the card top).
- Header bar: bottom border 2px ink; brand "Watchdog" in the serif with the word in a small highlighted pill (background `#f4d27a`, padding 0 6px, radius 4px) like the reference.
- Grade card: a "stamp" box on the left (`border:2px solid var(--ink); box-shadow:6px 6px 0 var(--ink); border-radius:6px; padding:14px 22px; text-align:center; background:var(--surface)`) containing a small uppercase spaced label "CALIFICACIÓN" / "OVERALL GRADE", the letter at 88px in its grade color, and "N de 100". To its right: small uppercase "REPORTE DE" / "REPORT FOR", the host as a 28-32px serif heading, the sentence, and the last-check line in muted. Side by side from 560px wide, stacked (stamp first, centered) below.
- Group cards: header row = name (serif 20px) + desc under it on the left, a 48px square badge on the right with the group letter in its grade color and grade background, `border:2px solid var(--ink); border-radius:6px`. Then the bar: 8px tall, radius 99px, track `#e6e0d1`, fill in the grade color, with "N/100" right after it. Then the list: each rule as a row with a small circle icon (inline SVG, 18px) — red `!` for critical, amber `!` for warn — title in 600 weight; rows separated by 1px `#e6e0d1` lines. Empty list: a green check circle + "Nada que arreglar aquí." / "Nothing to fix here.".
- "Qué arreglar primero" items: same row style with the icon, why under the title, "Páginas afectadas: N" muted, and the `details` summary styled as a link-like button ("Texto para tu IA ▸"). The textarea: full width, monospace 13px, `background:#fbf8f0`, 2px ink border, radius 8px.
- Buttons on client pages: primary = background ink, text `#fffdf7`, radius 8px, min-height 48px, 2px ink border; secondary = surface background with 2px ink border. The recheck button is full width below 560px.
- Platform form: label above the select on small screens, inline from 560px; select min-height 48px.
- Keep everything accessible: visible focus ring (`outline:3px solid #f4d27a; outline-offset:2px`), contrast of muted text ≥ 4.5:1 on the page color, icons `aria-hidden` with the meaning also in text (add a visually hidden "Urgente"/"Importante" label per icon).

## Done when
`node --test test/report.test.ts test/company-page.test.ts` passes; operator pages render unchanged (no `body.client` rule leaks: every new selector starts with `body.client`). Report changed files.
