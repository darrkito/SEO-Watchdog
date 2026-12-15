# Ticket C10: submitted forms next to WhatsApp clicks (dizaynseo)
Files: `src/agents/sites.ts`, `src/agents/ai.ts`, `src/agents/page.ts`, `src/agents/agents.ts` (one prompt line), `test/ai.test.ts`. Do NOT commit, restart pm2 or touch `data/`. No extra abstractions, no new DB column: the event counts are already stored in `ai_traffic.data_json`.
dizaynseo.com sends a Clarity event `form_lead` after the server accepts a form, since 2026-12-15.
1. `sites.ts`: the `clarity` config type gets `formsSince?: string`; set `formsSince: '2026-12-15'` for dizaynseo.com only.
2. `ai.ts`: exported `formCount(dataJson: string, date: string, formsSince?: string): number | null` -> null when `formsSince` is missing, `date < formsSince` or the JSON is unreadable; otherwise `all.events.form_lead ?? 0`. `aiSummary` adds `forms` to latest7, previous7 and latest30 only when it is not null. Get `formsSince` from the site's config by hostname without creating an import cycle (an optional third parameter of `aiSummary` passed by its callers is fine). WhatsApp `leads` keeps its meaning.
3. `page.ts`: in the AI visits table add a column `Forms sent` after `WhatsApp clicks` only for sites with `formsSince` (`–` when null), and in the overview line append ` · N forms sent` when not null.
4. `agents.ts` analyst prompt, the line starting `aiTraffic viene de Clarity`: add `Si trae forms, son formularios enviados (contactos reales): dilos aparte de los clics de WhatsApp.` Same sentence in the board prompt in `src/agents/director.ts` (allowed file too).
5. Tests in `test/ai.test.ts`: formCount (no config, before the date, zero, 3, bad JSON) and aiSummary with and without forms.
Run only: node --test test/ai.test.ts, plus any test file that covers page.ts.
