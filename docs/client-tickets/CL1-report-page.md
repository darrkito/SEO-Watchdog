# Ticket CL1: client report page (grade + AI prompts), Spanish and English

Files you may change: `src/catalog.ts`, `src/html.ts`, `src/db.ts`, `src/dashboard.ts`, NEW `src/views/report.ts`, NEW `test/report.test.ts`.
Forbidden: every other file, `data/`, git commit, pm2. No new dependencies. No extra abstractions beyond what is listed.
Audience: a business owner with no SEO knowledge. Every visible sentence is short and plain. Never show rule ids, "canonical", "hreflang", "JSON-LD", "noindex" etc. in owner-facing text (prompt text for the AI may use them).

## 1. `src/db.ts`
Add to the additive-migration list: `"ALTER TABLE sites ADD COLUMN platform TEXT NOT NULL DEFAULT ''"`.

## 2. `src/catalog.ts`
- `RuleInfo` gets a required field `es: { title: string; why: string; fix: string }`.
- Fill `es` for EVERY entry of `RULES`: Mexican Spanish, "tú", plain words for a business owner, max ~2 short sentences each. Same meaning as the English. Explain any unavoidable technical word in parentheses once.
- Do not change existing English text.

## 3. `src/html.ts`
`layout(title, body, opts)` gets two optional opts: `client?: boolean`, `lang?: string`.
- `lang` sets `<html lang>` (default stays `en`).
- When `client` is true: do not render `<nav class="app-nav">`, the brand link `href` is `#`, the brand text is `Watchdog`, and `<body class="client">`.
- Add to SHELL_CSS: `body.client main{margin-left:auto;padding-bottom:48px;max-width:760px}` and inside the existing `@media(min-width:900px)` block `body.client .top{position:static;width:auto;flex-direction:row;align-items:center}`.

## 4. NEW `src/views/report.ts`
Exports exactly:
```ts
export type Lang = 'es' | 'en';
export type Letter = 'A' | 'B' | 'C' | 'D' | 'F';
export function grade(rows: { rule_id: string; severity: string }[]): { score: number; letter: Letter };
export const GROUPS: { key: string; areas: Area[]; es: { name: string; desc: string }; en: { name: string; desc: string } }[];
export const PLATFORMS: Record<string, { es: string; en: string; whereEs: string; whereEn: string }>;
export function aiPrompt(o: { rule: string; urls: string[]; platform: string; lang: Lang; site: string }): string;
export function pickLang(param: string | null, acceptLanguage: string | undefined): Lang;
export function reportPage(db: DatabaseSync, siteId: number, lang: Lang, flash?: { ok?: string; error?: string }): string | null;
```
- `grade`: count each distinct `rule_id` once at its worst severity. score = 100 − 25 × critical rules − 10 × warn rules (info = 0), clamped 0..100. letter: ≥90 A, ≥80 B, ≥70 C, ≥60 D, else F.
- `GROUPS` (in this order):
  - `found`, areas `['Indexing']`: es "Que Google te encuentre" / "Si Google puede ver y guardar tus páginas."; en "Google can find you" / "Whether Google can see and keep your pages."
  - `works`, `['Site health']`: es "Que tu página funcione" / "Que cargue, sin errores y con candado de seguridad."; en "Your site works" / "It loads, without errors, with a valid security lock."
  - `looks`, `['Content']`: es "Cómo te ves en Google" / "El título y el texto que la gente lee antes de hacer clic."; en "How you look on Google" / "The title and text people read before they click."
  - `data`, `['Structured data', 'Languages']`: es "Datos para Google, Maps e IA" / "La información de tu negocio que leen Google, Maps y ChatGPT."; en "Data for Google, Maps and AI" / "Your business details that Google, Maps and ChatGPT read."
- `PLATFORMS` keys and texts:
  - `lovable`: "Lovable" / "Lovable"; whereEs "Pégalo en el chat de tu proyecto en Lovable y luego presiona Publish."; whereEn "Paste it in your project's chat in Lovable, then press Publish."
  - `wordpress`: "WordPress"; whereEs "Pégalo en ChatGPT o Claude y sigue los pasos que te dé. Títulos y descripciones se cambian en tu plugin de SEO (Yoast o Rank Math)."; whereEn "Paste it in ChatGPT or Claude and follow the steps. Titles and descriptions are changed in your SEO plugin (Yoast or Rank Math)."
  - `shopify`: "Shopify"; whereEs "Pégalo en Shopify Sidekick (el asistente de tu panel)."; whereEn "Paste it in Shopify Sidekick (the assistant in your admin)."
  - `wix`: "Wix"; whereEs "Pégalo en el asistente de IA de Wix."; whereEn "Paste it in Wix's AI assistant."
  - `code`: es "Código propio (GitHub)" en "Custom code (GitHub)"; whereEs "Pégalo en Claude Code, Cursor o Codex abierto en tu repositorio."; whereEn "Paste it in Claude Code, Cursor or Codex opened in your repository."
  - `other`: es "Otra / no sé" en "Other / not sure"; whereEs "Pégalo en ChatGPT o Claude, o mándaselo a quien te hizo la página."; whereEn "Paste it in ChatGPT or Claude, or send it to whoever built your site."
- `aiPrompt` (unknown platform → `other`; at most 10 URLs, then a line "…and N more" / "…y N más"). Exact Spanish template (English is the same structure translated):
  ```
  Mi página web {site} está hecha con {platform label}. Necesito arreglar esto para que Google y las IA la muestren bien:

  Problema: {es.title}
  Por qué importa: {es.why}
  Qué hacer: {es.fix}

  Páginas afectadas:
  - {url}
  ...

  Haz solo este cambio y no toques nada más. Al terminar, dime qué cambiaste y en qué archivos o secciones.
  ```
  English: "My website {site} is built with {label}. I need to fix this so Google and AI assistants show it correctly:" / "Problem:" / "Why it matters:" / "What to do:" / "Affected pages:" / "Make only this change and don't touch anything else. When you finish, tell me what you changed and in which files or sections." Use the English `title/why/fix` for `en`.
- `pickLang`: `param` 'es'|'en' wins; else 'es' if acceptLanguage starts with `es` (case-insensitive), else 'en'.
- `reportPage`: returns `null` when the site does not exist or `kind != 'own'`. Otherwise `layout(title, body, { client: true, lang })`. All strings come from one `const T = { es: {...}, en: {...} }`. Content in order:
  1. Small link top right to the other language (`?lang=en` / `?lang=es`), text "English" / "Español".
  2. Flash banners (`banner info` for ok, `banner warn` for error) like other pages.
  3. Grade card: big letter, "{score} de 100" / "{score} out of 100", host (hostname without `www.`), and one sentence by letter — A es "Te encuentran fácil. Buen trabajo." en "Customers can find you easily. Nice work."; B "Vas bien, quedan detalles por pulir." / "You're doing well, a few details left."; C "Hay cosas que te están costando clientes." / "Some things are costing you customers."; D and F "Google está teniendo problemas para mostrar tu página." / "Google is having trouble showing your site.". Under it "Última revisión: {date}" / "Last check: {date}" from the latest `runs.finished_at` of the site formatted with `toLocaleDateString(lang === 'es' ? 'es-MX' : 'en-US', { day: 'numeric', month: 'long', year: 'numeric' })`, or "Todavía no la revisamos" / "Not checked yet".
  4. Platform form: `<form method="post" action="/report/{id}/platform">` with hidden `lang`, label "¿Con qué está hecha tu página?" / "What is your site built with?", a `<select name="platform">` of PLATFORMS (current value selected; empty value option "Elige una" / "Choose one"), button "Guardar" / "Save".
  5. "Qué arreglar primero" / "What to fix first": open findings (`status = 'open' AND severity != 'info'`) of the site grouped by `rule_id`, ordered critical first, then by page count desc, max 5 rules. Each card: title, why, "Páginas afectadas: N" / "Affected pages: N", then `<details>` summary "Texto para tu IA" / "Text for your AI" containing the platform's `where` sentence, a `<textarea readonly rows="10">` with `aiPrompt(...)` (urls = the findings' `subject` values, distinct), and a button `type="button" class="btn primary" data-copy` "Copiar" / "Copy". When no platform is saved yet, above the list show "Elige con qué está hecha tu página para que el texto sea exacto." / "Pick what your site is built with so the text is exact." When nothing is open: card "Nada urgente. Tu página está en buena forma." / "Nothing urgent. Your site is in good shape."
  6. One card per GROUP: name, desc, the group's letter and score from `grade()` over its open non-muted findings, a progress bar (`<div class="bar"><i style="width:{score}%"></i></div>`), and the list of its open rule titles (lang) or "Nada que arreglar aquí." / "Nothing to fix here.".
  7. `<form method="post" action="/report/{id}/recheck">` with hidden `lang`, button primary "Ya hice los cambios, revisa otra vez" / "I made the changes, check again".
  8. Inline `<script>`: clicking `[data-copy]` copies the textarea in the same `details` with `navigator.clipboard.writeText`, falls back to `select()` + `document.execCommand('copy')`, and changes the button text to "¡Copiado!" / "Copied!" for 2 s.
  Add the small CSS needed (`.grade` big letter ~64px, `.bar` 8px rounded track with filled `i`) as a `<style>` inside the body. Use existing classes (`card`, `btn`, `banner`) for the rest. Escape everything via `h`.

## 5. `src/dashboard.ts`
- GET `/report/(\d+)`: `reportPage(db, id, pickLang(url.searchParams.get('lang'), req.headers['accept-language']), flash)`; null → `notFound`.
- POST `/report/(\d+)/platform`: platform must be a key of `PLATFORMS` (else redirect back with `err`); `UPDATE sites SET platform = ?`; redirect `/report/{id}?lang={lang}&ok=` + "Guardado." / "Saved.".
- POST `/report/(\d+)/recheck`: site must exist and be `own`; call the existing `startRun(db, site)`; redirect with ok "Revisando tu página. Tarda unos minutos." / "Checking your site. It takes a few minutes.".
- Both POSTs go after the existing same-origin and preview checks (place them before `if (!site) return notFound(res);`).
- In `sitePage` for `kind = 'own'` sites, add a link `Client view` to `/report/{id}` next to the existing site actions.

## 6. NEW `test/report.test.ts` (pattern: `test/company-page.test.ts`, temp db via `openDb`)
- every `RULES` entry has non-empty `es.title/why/fix`.
- `grade`: [] → 100/A; one critical → 75/C; same rule critical twice → 75; critical+warn on one rule counts once as critical; 5 critical → 0/F.
- `pickLang`: ('en','es-MX') → en; (null,'es-MX,es') → es; (null, undefined) → en.
- `aiPrompt`: contains the platform label, the Spanish title, 12 urls → 10 listed + "y 2 más"; unknown platform → "Otra / no sé".
- `reportPage`: own site with one critical `title.missing` finding and one muted finding → contains the Spanish title of title.missing, "75 de 100", not the muted rule's title, and no `app-nav`; competitor site → null; a finding message `<script>x</script>` never appears unescaped.

## Done when
`node --test test/report.test.ts test/company-page.test.ts` passes and `node --test test/*.test.ts` has no new failures. Report the list of changed files.
