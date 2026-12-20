# Watchdog for business owners (plan, 2026-12-20)

Goal: an outside business owner uses the Watchdog for their own site. Today the app is our internal operator tool
(localhost only, no accounts, sites hardcoded in `src/agents/sites.ts`).

## Owner decisions (2026-12-20)
- Hosting: stays on the Pi, opened to the internet with Cloudflare Tunnel on our own domain. Move to the cloud later.
- Autonomy v1: the agent **never edits the client's site**. It finds problems, explains them in plain words and gives the
  exact text ("prompt") the client pastes into their own AI (Lovable chat, ChatGPT/Claude, Shopify Sidekick, Wix AI,
  Claude Code/Cursor). After the client says "done", the Watchdog re-checks and confirms the fix.
- Languages: Spanish and English.
- A free check without an account (like Shopfront Check, storefront-search-grader.lovable.app) is the entry door.

## What we take from Shopfront Check
Big letter grade (A-F, /100), few categories with plain names, every item one sentence, warm tone.

## Phases (all code via Codex tickets in docs/client-tickets/)
| # | What | Notes |
|---|------|-------|
| CL1 | Client report page `/report/:id`: grade, 4 plain categories, "fix first" list, AI prompt per issue, platform picker, "I did it, check again" | No accounts yet; localhost only. ES/EN. |
| CL2 | Free check `/check` (homepage + robots + sitemap, no account) | Needs SSRF guard (no private IPs), rate limit per IP, 24h cache. |
| CL3 | Accounts + Google sign-in + Search Console (read-only) per client | Owner task: Google Cloud OAuth client + consent screen; Google must review the app before outsiders can connect (3-5 business days; privacy policy on our domain). Up to 100 test users until then. Clients only see their org's sites; operator pages need the admin role. |
| CL4 | Cloudflare Tunnel + domain | Only after CL3 (auth must exist before the Pi is public). |
| CL5 | Weekly re-check + email digest per client (new issues, fixes confirmed) | The "autonomous" part in prompt mode. |
| later | Write access: WordPress application passwords, GitHub App, Lovable via its GitHub sync | Lovable's REST API cannot make AI edits (only publish/settings); AI edits go through its MCP server (preview). |

The internal fleet (/company, Team, Codex drafts) stays internal and is never shown to clients.
