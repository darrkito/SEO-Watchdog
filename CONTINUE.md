# Continue here (updated 2026-12-20): Director feedback loop, autonomy, wait-for-Claude

## State on 2026-12-20
- **Director retry (C11 d308414):** rejected fix batches go back to the fixer with the Director's file-by-file issues (scheduled fixes: up to 3 rejections per site in 3 days). Pass rate had been 1/10 for fixes.
- **"Published" means live (C12 ca5c692):** sites with `deployHint` and no live check (Luvory/Lovable) stay `approved` with note "pushed to main, NOT live yet" until verified.
- **Luvory selling pages (C13 938bade, C14 ff8ca17):** agents may change only SEO title, meta description and existing FAQ text on `sellingSeoPaths`; figures and model names may be reworded/dropped, never added. Calculator excluded until 2027-01-26.
- **Improver was never dispatched (3dc6956):** on-demand agents need an agent_settings row; seedSettings now seeds improver.
- **Autonomy (C15 c70dcb9):** daily fixer also takes info findings (not links.*/task.*); `findings.fixer_skipped_at` = 14-day cooldown for findings the fixer judged unfixable by rule; legal pages never get links.few_contextual; scheduled agents get a 3rd try (30 min, then 120 min).
- **Never fail for lack of Claude (owner rule; 0369b10 + C17 a9ac309):** Director rethrows LimitError (draft stays pending); scheduler `UNAVAILABLE` regex (claude auth status, ENOENT, usage limit, network) marks runs `limited` = queued and resumed after the reset; limited scheduled slots retry until end of day.
- **Writer merge target (C16 37c36ab):** missing merge target post fails at once and rejects the topic; researcher turns merge into new when the slug is not a crawled page.
- **UI (W1 064a71a, 8904a93):** operator pages use the client report-card look; agent labels for board/authority/explorer.

## Open
- ~12-27: recheck Director pass rate; /remolques CTR from 2027-01-17.
- blockchains #910/#914 (17 posts) may be resent from 2027-01-18 (6-week rule); topic 307 target measuring until 2027-01-18.
- Luvory owner: photos and real cases (opp 120).

---

# Continue here (updated 2026-10-29): hybrid fleet is LIVE

**Read first:** `PLAN-hybrid.md` (design), `docs/FIX-LIST-2026-10-29.md` (audit), `docs/TOKEN-AUDIT-2026-10-29.md` (Anthropic-token work and measured results). The older 4a text below is history.

## State on 2026-10-29
- Fleet runs in **hybrid mode**: Claude plans/reviews (no repo access, rules as `--system-prompt` per role, `src/agents/templates/`), Codex executes work orders. All coding goes through Codex tickets; tickets T1..T23 were written by Claude, executed by Codex via `codex exec -m gpt-6.1-terra`, verified by Claude (tests, diff) before commit.
- Failed jobs **retry automatically** (3 attempts, 2 min apart) with the failure fed back to the planner; identical repeated failures stop. A usage-limit hit parks the whole queue until the parsed reset time.
- Generated files (`derivedPaths` per site) are never planned, ordered, linted or reviewed. Per-site `neverWrite` lists come from real reviewer rejections.
- Web research is a separate cached call (`research_cache`); planning has no tools. Measured: ~335k -> ~217k input tokens per first-attempt draft.
- **Publish of a second draft made from the same base** no longer fails: `resolveRebaseByUnion` replays the draft's pure insertions on the latest main (context on both sides, `placeInsertion`), regenerates derived files via `postEdit`, refuses (and restores the draft) otherwise. Sites: `unionPaths` in `sites.ts`.
- Test hygiene: the Dizayn replay test cloned ~100 MB per run into /tmp and filled the disk; it now cleans up. `/tmp` is tmpfs (8 GB): check `df -h /tmp` if commands fail oddly.

## Open
- **Deploy dizaynseo.com (2026-11-13):** Vercel's Git deploys and the deploy hook for that project are `BLOCKED` (commit-author check), so a push to main is not enough. After every push the watchdog now runs `/home/darrkito/deploy-dizaynseo.sh` (`deployCmd` in `sites.ts`, `deployAfterPush()` in `agents.ts`). `DIZAYNSEO_VERCEL_TOKEN` (token of the dizayn Vercel account) is set in `SEO-Watchdog/.env` since 2026-11-13 (chmod 600, gitignored); if it is ever removed or revoked every publish alerts "pushed but NOT deployed" or "deploy failed". The running pm2 process needs ONE restart to load this (not while the owner's queue is running). See `~/seo-agent-fleet-playbook.md`, section "Deploys per site".
- Luvory posts #81 #82 #83 are on `main` but **404 until the owner presses Publish in Lovable**. Do not send them to IndexNow/GSC/Bing before they return 200.
- Vexon: no Search Console property for the logged-in Google account and no Bing site; IndexNow works. Owner must add/verify both.
- Not built: review-only "recheck" mode for the 50 cancelled re-check jobs (list in /tmp, may be gone), phase-2 prompt templates (static text in files, code pre-fills wiring steps), dashboard job panel with Retry/Dismiss, async publish.
- Owner items: US phone line for the Dizayn "Text us" link, LEAD_TO/LEAD_WEBHOOK_URL in Vercel, Telegram vars, Bing key for the fleet.

---

# Continue here (written 2026-10-20)

This is the pickup point for the next session. The long-term roadmap is in [PLAN.md](PLAN.md); this file is what's left to finish **Phase 4a (competitor discovery)** and what comes after.

## Where things stand

| Phase | Status |
|---|---|
| 0-1 Watchdog core (crawl, snapshot, diff, findings, alerts) | ✅ done, pushed (`95e63cf`) |
| 2 Dashboard (`npm run dashboard` → http://127.0.0.1:4321) | ✅ done, pushed (`2954229`) |
| 4a Competitor discovery | 🟡 **engine, Competitors tab and tests done (2026-10-20)**; pending: `.env` key (+ Serper), discovery on the other 4 sites + owner review |

Separate fix on the blockchains.click site: the NFT pages' noindex fallback is fixed and live (BetweenChain `7788478`, `lib/nft/metadataFallback.ts`). It was verified with 0 noindex pages in 2 parallel crawls.

## What 4a already does (working)

- **Engine:** `src/competitors.ts` runs `discover(db, site)`:
  1. Builds a site profile from the latest crawl: JSON-LD business data, page titles, homepage text, market.
  2. Picks keywords. With Search Console connected, the LLM may only **select** from the real queries, and that is verified in code; it generates queries only when fewer than 6 qualify.
  3. Runs a localized search per keyword.
  4. Scores visibility with a CTR curve × keyword demand.
  5. Filters out platforms and directories, then has the LLM verify the top 12 against each candidate's real homepage text. A verdict whose quote isn't actually on the page is rejected (anti-hallucination guard).
  6. On the first discovery, the top 3 are activated automatically as competitor sites (`kind='competitor'`, `parent_site_id`, 300-page limit).
- **Search Console** (`src/gsc.ts`): service-account JWT with zero dependencies. The property (URL-prefix or `sc-domain:`) is auto-detected from the key. Connected for luvory, studioyume, dizayn and blockchains via `npm run wd -- gsc <site> <key.json>`. Vexon has no key.
- **LLM** (`src/llm.ts`): official `@anthropic-ai/sdk` (the only npm dependency), model `claude-sonnet-5-5` by default since 2026-10-20, overridable with `WATCHDOG_MODEL`. Test on 4 sites: Sonnet $0.06/site vs Haiku $0.0035; Sonnet rejected wrong-customer rivals Haiku accepted (basic vs luxury toilets, industrial vs retail labels), so the owner chose Sonnet. Haiku needs SERPER_API_KEY (no `web_search_20260209`) and gets no server-side fallback; Opus 5.5 / Sonnet 5.5 / Fable 5.1 send `fallbacks: "default"`. It produces structured JSON via `output_config.format`, and runs web search via `web_search_20260209` with `user_location`.
- **CLI:** `discover <site>`, `competitors <site>`, `gsc <site> <key>`.
- **Live result on Luvory (discovery #1, cost $1.02):**
  - Watching saniglobal.com.mx, berentoilet.com and blueplanetgdl.com.mx.
  - Alternatives: sanitarios-portatiles.com.mx, sanitariosportatileseventos.com.
  - Directory: bodas.net.
  - All 12 keywords came from real Search Console queries.
- **Dashboard:** the overview shows own sites only, plus "watching N competitors". Own sites have a **Competitors** tab, currently a read-only stub: watching / alternatives / directories. Competitor pages link back to their parent. There's a job queue (`enqueue`, `startRun` and `startDiscovery` in `src/dashboard.ts`), so crawls and discoveries run one at a time.

## Pending, in order

### 1. ✅ DONE 2026-10-20: Competitors tab (`competitorsTab` + `competitorPost` in `src/dashboard.ts`)

All routes below are live and were exercised against a scratch DB copy (pin/unpin, swap, exclude, profile save keeps GSC badges only for real queries, GSC path errors, bad ids → 400, cross-site → 403). Not built: an "undo Never suggest" list. The original spec is kept for reference:

**Already imported in `dashboard.ts`, waiting to be used:** `activate`, `deactivate`, `addOwnCompetitor`, `findProperty`, `MODEL`, `startDiscovery`.

**Content:**
- **Empty state:** a "Find my top 3 competitors" button (POST `/site/:id/discover`) that says what it will use (Search Console connected or not, ~12 searches, rough cost). If `ANTHROPIC_API_KEY` is missing, show the setup message instead. If a discovery is running, show "Finding competitors…" (the page already auto-refreshes while `discovering` has the site).
- **Show `discoveryError`:** errors are stored per site but not displayed yet.
- **Watching cards:**
  - Domain, badges (Search / Local / Added by you / Pinned), the evidence sentence, and the quote.
  - A summary of the competitor's latest check: N changes, how long ago, with a link.
  - Buttons: **Pin/Unpin**, **Stop watching** (`deactivate(..., false)`), **Never suggest** (`deactivate(..., true)`).
- **Swap proposals:** a banner when a `suggested` candidate's score is above the lowest-scoring active one that isn't pinned or user-added: "X now shows up more than Y, swap?". The swap is `deactivate(old)` + `activate(new)`, then `startRun(new)`.
- **Alternatives (top 7):** a "Watch" button, plus a "Watch instead of [select]" form.
- **Directories:** keep the list ("worth checking you're listed").
- **Add your own competitor:** a form that calls `addOwnCompetitor()` and then `startRun`.
- **Profile card:** "What the watchdog thinks your business is": industry, services, city/region/country, scope, keywords with [Search Console]/[generated] badges.
  - An **Edit** form saves `site_profiles.source='user'`. Discovery then reuses it instead of regenerating it (already handled in `discover`).
  - Also show Search Console status, with a form to connect a key path (`findProperty` → UPDATE `sites.gsc_key` / `gsc_property`).
- **Footer:** the last discovery (when it ran, provider, model, cost from `discoveries.stats_json`), plus a **"Find competitors again"** button. Later runs only *propose* swaps; they never swap silently.

**Routes** (the POST handler's regex is `/^\/site\/(\d+)(\/[a-z]+)?$/`; widen it to `[a-z-]+`):

| Route | Action |
|---|---|
| `/site/:id/discover` | `startDiscovery` |
| `/site/:id/competitor` | form: `action` = watch / pin / unpin / stop / exclude / swap, plus `cid` and `replace` |
| `/site/:id/competitor-add` | form: `url` |
| `/site/:id/profile` | form: industry, services (one per line), city, region, country, scope, keywords (one per line) |
| `/site/:id/gsc` | form: `key` path |

**Validate every form field at the boundary:** the candidate id must belong to this site; the country must be 2 letters; keywords are capped at 15 and 120 characters each.

### 2. Make discovery work without the terminal key trick

- Create `SEO-Watchdog/.env` by hand with `ANTHROPIC_API_KEY=...`. Claude can't write `.env` files, because the claude-seo-ai plugin blocks it. The CLI loads `.env` automatically.
- **Optional but recommended:** sign up at serper.dev (free, 2,500 searches, no card) and add `SERPER_API_KEY=...`. That gives:
  - **Real Google positions plus Maps / local pack.** Local competitors get the "Local" badge; the Claude web-search fallback has no Maps data.
  - **Far lower cost:** about $0.01 (Haiku) instead of about $1 per discovery (estimate; confirm on the first run), because web-search pages are about 12k input tokens each.
- 2026-10-20: Serper key obtained and field names verified live by curl (organic[].link/position, places[].title/website/rating/ratingCount all match). A full discovery through Serper hasn't run yet.
- The Serper code path (`serper()` in `competitors.ts`) was written before that check. Test it on the first run with a key, and check the `organic[].link/position` and `places[].website/rating/ratingCount` field names.

### 3. 🟡 Discovery run on all 5 sites (2026-10-20, Haiku 5.5 + Serper); waiting on the owner's review

Total cost for all 5 sites was about $0.017 (each $0.003-0.004, 30 s), versus $1.02 for one Opus run. Results to review:

| Site | Top 3 now watched | Notes |
|---|---|---|
| luvory (re-run, proposals only) | saniglobal, berentoilet, blueplanetgdl (kept from run 1) | Haiku rejected tronorent/saniprime (CDMX, not GDL). Maps found luxusc4, moviban, rentarsanitariosportatiles, sanijal. Swap banner proposes luxusc4 for blueplanetgdl (score 0 this run). |
| studioyume | agavestudio.com.mx, personalizadosgdl.com, garinetiquetas.com | alts: etiquetasyformasgdl, creatify.mx |
| dizayn | diseñodepaginas-web.com (punycode xn--…), autenticoseo.com, paginaswebenguadalajara.com.mx | alts: kerneldigital, alphapro, solucionse |
| blockchains.click | changenow.io, simpleswap.io, 1inch.com | scope online, only 3 of 10 keywords from GSC; alts okx, tradeport.xyz, changelly |
| vexon | cvsolucionesmoviles.com, atcoespaciomovil.com, remobras.mx | no GSC; inmuebles24/habitissimo/oficinasvirtuales correctly in directories |

The new competitor sites were **not crawled yet** (the CLI `discover` doesn't start checks). Crawling 15 sites × 300 pages is heavy on the Pi, so ask before running `npm run wd -- run all`. Possible fix: punycode domains should be shown decoded in the UI.

Original step text:

- Run `npm run wd -- discover <site>` for studioyume.mx, dizayn.com.mx (market MX,US), blockchains.click (scope probably "online") and vexonmexico.com.mx (no Search Console, so generated keywords).
- **The owner reviews the top 3 per site.** It passes if at least 2 of 3 are real rivals on at least 4 of 5 sites, with no directories among them. Each correction becomes a blocklist or prompt fix in `competitors.ts` (`PLATFORMS`, `DIRECTORIES`, or the verify prompt), not a one-off override.
- Then crawl the competitors: `npm run wd -- run all`, or "Check now" on each competitor page.

### 4. ✅ DONE 2026-10-20: tests for 4a (`test/watchdog.test.ts`, last test; `discover(db, site, log, deps)` takes fakes)

Note: the rank counts own-site and platform hits as occupied SERP slots (correct: they really are above the rival).

- Scoring and aggregation with a fake `search()`: inject results, and check that the distinct-domain rank, own-domain exclusion and the platform/directory split behave.
- The quote guard: a verdict whose quote isn't on the page must not become `suggested`.
- The keyword guard: a `from_gsc=true` keyword that isn't in the real list gets flipped to false.
- `activate` / `deactivate`: the competitor site is created or linked, `excluded` is never re-suggested, and re-discovery keeps `pinned`, `user_added` and `excluded`.
- This needs a small refactor so `discover()` accepts injected `search`, `askJson` and `fetch` functions. Keep it minimal: one optional `deps` param.

### 5. Commit, push, update memory

- Commit with the attribution line and push to `origin main` (github.com/darrkito/SEO-Watchdog).
- Update `PLAN.md` status and README: the "Competitors" section, `.env` keys, and the `gsc` / `discover` commands.

## 4d (part): "How to win" tab, done 2026-10-20

- `discover` now keeps the full search results per keyword (`discoveries.serp_json`): own position and URL, every result's URL, Maps places (own included), and Search Console figures.
- `src/gaps.ts` → `battle(db, site)` builds the tab from that, plus the latest own/competitor crawls. Everything is deterministic, with no LLM.
- Choices made after looking at real output:
  - Maps reviews compare only against candidates (Maps also lists wedding venues).
  - Topics are page counts per set of search words, theirs vs ours ("they have 71, you have 7"), never "you have none".
  - Identical advice is merged across searches.
- It needs a discovery that ran after the change; all 4 sites (not blockchains) were re-run on 2026-10-20.
- Possible next steps:
  - An LLM pass that drafts the actual new title/description text for each action (Sonnet, a few cents).
  - Track position changes between discoveries ("you moved #5 → #3").
  - Robots-blocked URLs shouldn't count toward the crawl page cap.

## Using it on a real site: the loop (first run on Yume, 2026-10-20)

1. Open **How to win** and read "Do these first".
2. Before acting, check constraints in that site's memory (e.g. titles frozen for a CTR test).
3. Check real demand (GSC; the watchdog's per-search figures are 90-day impressions).
4. Fix the page with real facts only, re-crawl the own site (`npm run wd -- run <id>`), and confirm the action disappeared.

What this caught on Yume:
- The GDL guide was thin with no FAQ. It was expanded (Yume 8341b13).
- A topic gap on "impresión de etiquetas" (agavestudio 13 pages vs 0) got a new guide (f7f968f).
- Watchdog false advice: "add Article" when the site uses BlogPosting, plus junk types (QAPage/ItemPage). Fixed with the `USEFUL` schema whitelist in gaps.ts (f504d1d).
- Not visible in the tab yet: Yume is absent from Maps. Discovery treated it as national, so it never searched Maps. It was checked by hand with Serper places.
  - Possible fix: also search Maps for sites with a city in the profile, even when scope=national.

Dizayn (2026-10-20, dizayn-web df1dc7e): 12 actions went down to 7 after one change. The SEO page title/H1 and description now carry "posicionamiento web" and "agencia SEO en Guadalajara", plus 4 real FAQs (1,051 words). The store page title is now "Diseño de tiendas en línea".
- What's left is the real gap: Dizayn sits at GSC positions 80-95 on every search, it isn't in Maps (rivals have 11-100 reviews), and the content volume is small. Those need authority (GBP, reviews, links), which titles can't fix.
- Watchdog gaps found:
  - The own page is picked by title coverage when the site isn't in the top 10, with ties going to the page with more words. Before the fix it picked a blog guide over `/servicios/seo`, even though GSC shows `/servicios/seo` getting most impressions. Fix: store the GSC page per query at discovery and prefer it.
  - HowTo was removed from `USEFUL`.

## After 4a (from PLAN.md)

- **pm2 + schedule:**
  - The dashboard isn't under pm2, so it won't survive a reboot.
  - There are no scheduled checks yet. Suggested: daily own-site checks, weekly competitor checks, monthly re-discovery (proposals only).
  - Use `nice` / low concurrency, since `dca-mstr-bull` is live on this Pi.
- **Telegram alerts:** create a bot, then add `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` to `.env`. The code already exists.
- **Phase 3:** daily Search Console data, position/CTR drop alerts, a cannibalization detector, URL Inspection rotation, Bing API, deploy annotations, and IndexNow auto-ping on new or changed URLs.
- **Phase 4d:** competitor change digest (new pages, price changes, schema they added that we lack) plus a gap view.
- **Phases 5-7:** GEO (AI-crawler panel, answer-fit scores, citation sources, prompt probes with a budget cap), Core Web Vitals (CrUX/PSI), weekly digest email.

## Known issues / notes

- **blockchains.click:** NFT pages still lose their H1/body content when the upstream lookup fails. The metadata is fixed; the page body isn't (`app/nft/[vendor]/[slug]/page.tsx` + `CollectionPageClient`).
- **blockchains.click:** its sitemap is dynamic (141-358 URLs between runs), so "page no longer found" events are expected noise there.
- **Fetching as Googlebot:** own sites are fetched with the Googlebot UA by default, because Next.js streams `<title>` to unknown UAs. Use `--ua` on `add` if a CDN blocks it.
- **Stopping the dashboard:** stop it by port (`ss -ltnp | grep :4321`). `pkill -f "cli.ts serve"` kills the calling shell.
- **Untouched files:** `blockchains.click-Coverage-2026-08-10.xlsx` is untracked in the BetweenChain repo; it isn't ours.

## Market sections as their own site (Dizayn US, 2026-10-21)

- A site whose URL has a path (`npm run wd -- add https://dizayn.com.mx/us --market US,MX`) is its own own-site: the crawl stays inside that path (`inScope` in crawl.ts), and Search Console only counts queries whose landing page is in that path (`pageFilter` in gsc.ts). Root sites behave as before. Any page of the domain that ranks still counts as own (registrable domain), and `ownUrl` says which one.
- Dizayn US is site **#21** (market `US,MX`: with `US` alone its hreflang alternates to the MX pages were flagged as 14 false findings). Profile is a `user` profile (country US, national, es+en, 11 keywords, 4 from US-section GSC). Discovery #16 (Sonnet + Serper, $0.034) watches agenciaseousa.com, brimaronlinemarketing.com, ljrankingseo.com (sites 22-24, crawled). Dizayn is not in the US top 10 for any of the 11 searches.

## dizaynseo.com (www) as site #25 (2026-10-25)

- Added with `add https://www.dizaynseo.com --market US,MX`; 43 pages crawled. Discovery #17 ($0.048, no GSC) watches thriveagency.com, percepture.com, mapranking.com (crawled, 300 pages each); suggested: mediaspearhead.com, brimaronlinemarketing.com, webfx.com.
- Pending: verify the GSC property for www.dizaynseo.com and connect with `gsc 25 <key.json>`, then re-run `discover 25` on real queries. Known gap: "How to win" can compare against the wrong own page (see seo-ai-search-playbook §36).


## 2026-10-26: agent fleet (Yume pilot)
Built `src/agents/` (runner on the Claude subscription, collector, analyst/researcher/writer/fixer, in-process scheduler, `/agents` dashboard tab). Plan and status: `PLAN-agents-yume.md` (§10). Runs under pm2 as `seo-watchdog`. Open: `BING_WEBMASTER_API_KEY` + Telegram vars in `.env`, three items waiting in `/agents`, then replicate to Luvory/Dizayn via `src/agents/sites.ts`.

## 2026-10-27: Luvory + Vexon in the fleet, Write now, audit
Luvory (#1) and Vexon (#5) run all seven agents (`src/agents/sites.ts`, `hooks.ts`, briefs in `audience/`). New "Write now" button on every Topic backlog row. Fleet-wide additions: mini audit step for writers, keyword criteria for the researcher, `effectOfOurPosts` for the analyst, `audience/<host>.questions.md` hook, playbook section G. Dizayn SEO brief rewritten (US only, San Antonio, new prices). Full list of what was applied and what is still pending (owner and dev): `docs/agents-pending-audit-2026-10-27.md`. Details: `PLAN-agents-yume.md` §10.6. Open: Search Console access for Vexon and Dizayn SEO, Bing key check, Telegram vars, Lovable publish for Luvory.

**Dizayn SEO writer ON (2026-10-27):** replaced the missing partner generator with `src/agents/dizayn/` (proven by replay, see PLAN-agents-yume.md §10.7). Writer + improver run there; fixer stays off.

## 2026-11-12: verified topic research, parity diagnostics
- Researcher (`src/agents/topicdata.ts`, `trends.py`): 3 candidate calls by angle, then code-only verification with Serper, Google autocomplete, Bing Webmaster keyword stats (`GetKeyword`/`GetRelatedKeywords`), Google Trends (pytrends venv `~/Yume/.trends-venv`, override `TRENDS_PY`) and Search Console. Score computed in code, kept only if >= `MIN_TOPIC_SCORE` (default 9). 9-10 needs measured demand; unverified or zero-demand is capped at 7; our own top-3 queries are excluded. All candidates land in `topic_candidates` with `dropReason`; the run summary ends with the best dropped.
- Env: `TOPIC_SERPER_MAX` (40), `TOPIC_TRENDS_MAX` (12), `TRENDS_PY`, `MIN_TOPIC_SCORE`. A Trends 429 pauses Trends 60 min (`topic-trends-blocked` in `research_cache`); do not probe Trends by hand.
- Open: Google Trends was 429-blocked on 2026-11-12, so the first live runs (Luvory best 8, Vexon best 6) kept 0 topics. Re-check after the unblock.
- Dizayn SEO: `check_post.py` now names the exact h2 ids/hrefs that differ between the EN post and its ES twin.
- After switching Claude accounts run `pm2 restart seo-watchdog --update-env`: the scheduler keeps the old limit pause in memory.

## 2026-11-12 (later): topic researcher v2, demand-first (PLAN-topic-research-v2.md)
- Flow: `buildDemandPool` (Search Console pos >3, Google autocomplete expansion, Bing related, Serper questions) -> `clusterQueries` -> ONE model call that picks up to 12 clusters (query is always the cluster primary, out-of-pool picks are rejected) -> Serper check -> `scoreTopic` v2 (demand 0-5, winnability 0-3, fit 0-2), keep >= 9.
- Why: the old flow let the model invent queries; Bing is empty in Mexico, Trends has no data for long queries, and Serper returns no PAA with `gl=mx`. Spanish questions come from a call with `hl=es-419` and no `gl` (Spanish-language demand, not Mexico-measured).
- Trends: at most 5 head terms per site per run (`headTerms`), never from tests or probes.
- Commands: `research-replay <site> [--no-expand]` (pool and clusters, no model), `research-rescore <site> [--apply]` (old backlog vs measured demand, dry run by default), `research-outcomes [site]` (published topics by score bucket vs impressions in 28 days).
- Env: `TOPIC_PAA_MAX` (8) besides the earlier ones.
- First live run (Luvory, before Trends/questions were added): pool 260, 11 picked, 2 kept at 9, one call, 19.6k tokens in.
- Owner decisions applied 2026-11-12: keep threshold is now 8 (`minTopicScore()`, `MIN_TOPIC_SCORE` clamped 8..10); a local business query earns the local point with the city in it OR >=10 own Search Console impressions; `research-rescore --apply` ran on all sites (57 old topics rejected; backlog left: Luvory 1, Vexon 3).
- "Already covered" check: a taken slug/title hides a query only when it has at most 2 more significant words than the query (a long slug had hidden the 123-impression Vexon head query).
- Search Console rows have no country, so foreign impressions are filtered only by the model's `fit`.

## 2026-11-18: topic researcher found nothing for dizaynseo / retired services leaked into dizayn.com.mx
- Cause (dizaynseo): seeds were the top-12 GSC queries, which are exactly the topics already published, so autocomplete only re-found them; and the model shortlist was the top 60 clusters by GSC impressions (all already written). Last run kept 0 (best 6).
- Fix: `AgentSite.seedKeywords` (curated seeds, searched first; dizaynseo has 14 from its brief), seeds already covered by a post/backlog title are skipped, `maxSeeds` 12 -> 24, and the shortlist is 30 GSC clusters + 30 zero-GSC clusters (`agents.ts`). Autocomplete counts as demand 3, so zero-GSC clusters can still reach >=8. Result: pool 1043, 4 topics kept at 9-10.
- `AgentSite.offLimits`: query substrings dropped from the pool (same filter as `brand_terms`). dizayn.com.mx lists video, fotograf, redes sociales, social media, community manager, instagram, facebook, tiktok, graphic design, diseno grafico, embudo, funnel (those services were retired 2026-10). Substring match: remove a term if it blocks a good topic.
- Commits: e0b07f9 (offLimits), 0313fb0 (seedKeywords), 701b3b3 (shortlist). Rejected by hand in the DB: 3 retired-service topics on dizayn.com.mx (ids 174,175,197) and a duplicate review-reply topic on dizaynseo (229).
- Open: dizayn.com.mx has no `seedKeywords` yet; post id 195 "Agencia de redes sociales en Guadalajara" is published and describes a retired service (owner to decide: retire/redirect).

## 2026-11-19 — Vexon competitors + How to win rebuild
- Vexon (site id 5) rents oficinas móviles ONLY. Capelton (capeltonmexico.com) is its PARENT, never a rival. `offLimits` + researcher context in `src/agents/sites.ts` block venta/dormitorios/baños/plantas/maquinaria/vigilancia. Profile locked `source='user'`.
- Added rivals: casetas.mx, commosa.com.mx, multimoviloficinas.com.mx, rentaexpressportatiles.com, tracsa.com.mx, armultiservicios.com, trenta.mx, willscotmexico.com (inserted directly, bad cert chain + robots disallow-all). The Competitors tab lists `competitor_candidates`; link a site with `activate(db, site, candidateId, 'user_added')`, `add --competitor-of` alone does not show.
- `rivalBattle()` (src/gaps.ts): crawl-based, independent of the SERP snapshot. Same page-kind + same size matching, parent-brand exclusion, profile-services + offLimits + far-city filter for "Rental pages they have and you don't", deduped schema tips, own summary row, honest "no on-page gaps" verdict.
- `src/serppages.ts` + table `serp_pages` + `wd serp-pages <site>` (also at end of `discover`): fetches the pages Google ranks above the site so `battle()` compares against them.
- Result for Vexon: on-page beats rivals; gap is Google Maps + authority. Ranks 11-19: #1 clima, #3 obra, #2 remodelación; head terms still outside top 10.
- Codex job status is per cwd: run `codex-companion status` from the repo dir. Ticket pattern that worked: tell Codex to reply BLOCKED on contradictions; fix the ticket, rerun.
- Open: tracked search "renta de caseta de obra Guadalajara" is adjacent (owner to decide), Vexon H1 is two block spans (optional `{' '}` fix in VexonWeb).

## 2026-12-15: company triage, Director feedback, owner table, form count (C7-C10)
- Tickets in `docs/company-tickets/C7..C10`; master doc `~/Multi Agents plan/empresa-seo-autonoma.md`.
- Every owner item is checked by its expert first (`src/agents/triage.ts`, 06:00-22:00; by hand: `node src/cli.ts agent triage <site>`). `/company` opens with "100% needs you".
- Next checks: Director pass rate after C7, first real `form_lead` for dizaynseo, blockchains.click sitemap read by GSC (12-17).
