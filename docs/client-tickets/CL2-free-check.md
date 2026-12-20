# Ticket CL2: free check without an account (`/check`), Spanish and English

Depends on CL1 (uses `grade`, `GROUPS`, `aiPrompt`, `pickLang`, `PLATFORMS`, `layout(..., { client: true, lang })` and the `es` texts in `RULES`).
Files you may change: `src/catalog.ts`, `src/crawl.ts` (only: add `export` to `sslCheck`), `src/db.ts`, `src/dashboard.ts`, `src/views/report.ts` (only: add the `maps` group), NEW `src/check.ts`, NEW `src/views/check.ts`, NEW `test/check.test.ts`.
Forbidden: every other file, `data/`, git commit, pm2. No new dependencies.
This page will be PUBLIC on the internet later: anyone can type any URL. Treat input as hostile.

## 1. `src/db.ts`
New table in SCHEMA:
```sql
CREATE TABLE IF NOT EXISTS free_checks (
  id INTEGER PRIMARY KEY, token TEXT NOT NULL UNIQUE, host TEXT NOT NULL, url TEXT NOT NULL,
  result_json TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS free_checks_host ON free_checks(host, created_at);
```

## 2. `src/catalog.ts`
- `Area` gets `'Local'`.
- New RULES entries (area `'Local'`, English + `es`, plain words): `local.missing` (the homepage does not describe the business for maps: no LocalBusiness/Organization data), `local.no_address`, `local.no_phone`, `local.no_hours`, `local.no_geo` (no exact map position). Each `fix` says what to add in plain words. These are used only by the free check for now.

## 3. `src/views/report.ts`
Add a 5th entry to `GROUPS`, after `data`: key `maps`, areas `['Local']`, es "En Google Maps" / "Lo que tu página le dice a Google Maps: dirección, teléfono y horario."; en "On Google Maps" / "What your site tells Google Maps: address, phone and hours.". `reportPage` must still work (no Local findings exist there → the group shows "Nothing to fix here").

## 4. NEW `src/check.ts`
Exports exactly:
```ts
export function isPublicIp(ip: string): boolean;
export async function assertPublicHost(host: string, lookup?: (h: string) => Promise<{ address: string }[]>): Promise<void>;
export function normalizeInput(input: string): string; // throws Error('bad-url')
export async function safeGet(url: string, opts?: Record<string, unknown>, lookup?: (h: string) => Promise<{ address: string }[]>, fetcher?: typeof fetchRaw): Promise<any>; // same shape fetchRaw returns; fetcher defaults to fetchRaw
export function localFindings(ex: Extract, html: string): Finding[];
export async function freeCheck(url: string, deps?: { get?: typeof safeGet; ssl?: (host: string) => Promise<{ daysLeft?: number; error?: string }> }): Promise<{ url: string; host: string; findings: Finding[]; title: string | null; description: string | null }>;
export function allowCheck(ip: string, now?: number): boolean;
```
- `isPublicIp`: false for IPv4 0/8, 10/8, 100.64/10, 127/8, 169.254/16, 172.16/12, 192.168/16, 198.18/15, 224/4 and above; IPv6 `::`, `::1`, `fc00::/7`, `fe80::/10`, IPv4-mapped (`::ffff:a.b.c.d` → check the IPv4). Anything unparsable → false.
- `assertPublicHost`: default lookup = `dns.promises.lookup(host, { all: true })`. Throws `Error('private-host')` if any address is not public, or the host is an IP literal that is not public, or the host is `localhost`/ends with `.local`/`.internal`.
- `normalizeInput`: trim; add `https://` when there is no scheme; only `http:`/`https:`; no username/password; port must be empty, 80 or 443; hostname must contain a dot; return `origin + '/'` (homepage only). Else throw `Error('bad-url')`.
- `safeGet`: loop max 5 hops: `assertPublicHost(new URL(u).hostname)`, then `fetchRaw(u, { ua: 'googlebot', timeoutMs: 10000, retries: 0, maxBytes: 2_000_000, ...opts, follow: false })`; if status is 3xx with a `location` header, resolve it against `u`, require http(s), continue; else return the result. More than 5 hops → return the last result with `error: 'too many redirects'`. Add a comment: `// ponytail: DNS is checked before each hop but fetch resolves again (rebinding window); pin the IP with a custom agent if this ever runs on a network with sensitive internal hosts.`
- `localFindings(ex, html)`: parse every `<script type="application/ld+json">` block of `html` with `JSON.parse` in try/catch; flatten with `flattenNodes` from `./vendor/claude-seo-ai/jsonld.mjs`; the business node = first node whose type (via `typesOf`) is `LocalBusiness`, `Organization`, or any type ending in `Business`, `Store`, `Restaurant`, `Service`, or one of `Dentist`, `Physician`, `Hotel`, `AutoDealer`, `RealEstateAgent`, `ProfessionalService`, `HomeAndConstructionBusiness`. None → only `local.missing` (warn). Else: no `address` → `local.no_address` (warn); no `telephone` → `local.no_phone` (warn); no `openingHoursSpecification` and no `openingHours` → `local.no_hours` (info); no `geo` → `local.no_geo` (info). Subject = `ex.url`.
- `freeCheck`: `const get = deps.get ?? safeGet`; home = get(url); if home has error or status 0 → findings `[{ rule: 'fetch.error', severity: 'critical', ... }]` only. Else: `extractPage(home)`, `pageRules({ ex, inSitemap: true })`, robots = `robotsFromFetch(await get(origin + '/robots.txt', { accept: 'text/plain,*/*' }))`, sitemaps via `discoverSitemaps(origin, robots, get, { maxFiles: 3, maxUrls: 5000 })`, then `siteRules({...})` with robots mode/googleAllowed/blockedAiBots/sitemapFound filled like `runSite` does, ssl via `deps.ssl ?? sslCheck` (export it from crawl.ts; do not change it), `domainDaysLeft: null`. Add `localFindings(ex, home.body.text)`. Drop findings whose rule has no `RULES` entry. Return title and meta description from `ex`.
- `allowCheck`: in-memory sliding window: max 5 checks per IP per hour and max 60 checks in total per hour; returns true and records when allowed. Comment: `// ponytail: in-memory, resets on restart; move to the DB if abuse shows up.`

## 5. NEW `src/views/check.ts`
Exports `checkLanding(lang: Lang, error?: string): string` and `checkResult(row: { token: string; host: string; url: string; result_json: string; created_at: string }, lang: Lang): string`, both `layout(..., { client: true, lang })`. All text from one `const T = { es, en }`. Language link like CL1.
- Landing: H1 es "¿Tus clientes te encuentran en Google?" en "Can customers find you on Google?"; subtitle es "Escribe tu página y recibe tu calificación en segundos, con consejos claros de qué arreglar primero." en "Type in your website and get a grade in seconds, with plain tips on what to fix first."; `<form method="post" action="/check">` with hidden `lang`, input `name="url"` (label "Tu página web" / "Your website", placeholder `tunegocio.com` / `yourbusiness.com`, `required`, `maxlength="200"`, `inputmode="url"`), button primary "Revisar mi página" / "Check my site"; a tiny inline script that on submit disables the button and changes its text to "Revisando… (unos segundos)" / "Checking… (a few seconds)". Then "Qué revisamos" / "What we check": 5 small cards = the names + descs of `GROUPS`. Error text (when given) in a `banner warn` above the form, mapped: `bad-url` → es "Esa dirección no parece una página web. Prueba algo como tunegocio.com." en "That doesn't look like a website. Try something like yourbusiness.com."; `private-host` → same text as bad-url; `limit` → es "Hiciste muchas revisiones seguidas. Intenta de nuevo en una hora." en "Too many checks in a row. Try again in an hour."; `busy` → es "Estamos revisando muchas páginas ahora. Intenta en un minuto." en "We're checking a lot of sites right now. Try again in a minute."; anything else → es "No pudimos revisar tu página. Intenta otra vez." en "We couldn't check your site. Please try again.".
- Result: same visual structure as CL1's report (big letter + "N de 100", host, sentence by letter, date of `created_at`), then "Qué arreglar primero" (max 5, critical first) where each item has title, why and the `<details>` "Texto para tu IA" with `aiPrompt({ rule, urls: [url], platform: 'other', lang, site: host })` and the Copy button (reuse the same script/CSS approach as CL1; if CL1 put them in reportPage, extract the minimal shared pieces into exported constants of report.ts rather than copying), then the 5 group cards (letter, bar, list of rule titles or "Nada que arreglar aquí."), then a "Revisar otra página" / "Check another site" link to `/check?lang=…`. If `process.env.CLIENT_SIGNUP_URL` is set, a final card: es "¿Quieres que la vigilemos cada semana y te avisemos qué arreglar?" en "Want us to watch it every week and tell you what to fix?" with a primary link "Quiero eso" / "I want that" to that URL; when unset, no card.
- Never render the page's own title/description unescaped (use `h`).

## 6. `src/dashboard.ts`
- GET `/check` → `checkLanding(pickLang(...))`.
- GET `/check/([a-f0-9]{32})` → row by token or `notFound`; `checkResult`.
- POST `/check` (after the existing same-origin and preview checks): ip = `req.headers['cf-connecting-ip']` (string) else `req.socket.remoteAddress`. Order: `normalizeInput` (bad → 400 landing with `bad-url`); if a `free_checks` row for the same host exists from the last 24 h → redirect to it (does not count against the limit); `allowCheck(ip)` false → 429 landing `limit`; more than 2 checks already running (module-level counter) → 503 landing `busy`; else run `freeCheck` with a total 45 s timeout (`Promise.race`), errors `private-host`/`bad-url` → 400 landing with that code, other errors → 502 landing generic; on success insert with `token = randomBytes(16).toString('hex')` and redirect 303 to `/check/{token}?lang=…`. Always decrement the running counter in `finally`.

## 7. NEW `test/check.test.ts`
No network: inject `lookup`, `deps.get`, `deps.ssl`.
- `isPublicIp`: 10.0.0.1, 127.0.0.1, 192.168.1.1, 172.20.0.1, 169.254.169.254, ::1, fe80::1, ::ffff:127.0.0.1 → false; 8.8.8.8, 2606:4700::1 → true; 'garbage' → false.
- `assertPublicHost` with a fake lookup returning [8.8.8.8, 10.0.0.1] → rejects `private-host`; `localhost` → rejects; public only → resolves.
- `normalizeInput`: 'Example.com' → 'https://example.com/'; 'http://x.com:8080' → throws; 'ftp://x.com' → throws; 'user:pw@x.com' → throws; 'nodot' → throws; 'https://x.com/a/b?c' → 'https://x.com/'.
- `safeGet` with a fake lookup where `evil.test` resolves to 127.0.0.1: rejects with `private-host` when a fake `fetcher` answers `good.test` with a 302 to `http://evil.test/`, and the fake fetcher is never called for `evil.test`.
- `localFindings`: HTML with a LocalBusiness having address+telephone only → `local.no_hours` and `local.no_geo`; no JSON-LD → `local.missing` only; broken JSON → `local.missing`, no throw.
- `freeCheck` with a fake `get` (homepage with no title and no LocalBusiness, robots 404, no sitemap) and `ssl` → contains `title.missing`, `sitemap.missing`, `local.missing`; every finding rule exists in `RULES`.
- `checkResult` with a result whose page title is `<script>alert(1)</script>` → escaped; contains "Texto para tu IA".
- `allowCheck`: 5 allowed then 6th false for the same IP; a different IP still allowed.

## Done when
`node --test test/check.test.ts test/report.test.ts` passes and `node --test test/*.test.ts` has no new failures. Report the changed files.
