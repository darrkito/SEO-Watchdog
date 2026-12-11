# Ticket C5: sharper experts (AEO, SXO, Local, Competition), outcome-weighted dispatch, top-3 KPI

Repo: /home/darrkito/luvory-genius-generator/SEO-Watchdog. Builds on C1-C4. Execute exactly; `BLOCKED: <why>` if something does not match the code. Git tests fail in your sandbox (EPERM): expected. NEVER delete a test.

## Files you may change
- `src/agents/agents.ts` (`improverAgent` only, section 1)
- `src/agents/company.ts` (new detectors in `detect`, weighting in `dispatchTick`, section 2-3)
- `src/agents/director.ts` (`scorecard` only, section 4)
- `test/company.test.ts`, NEW `test/company-experts.test.ts`

## 1. `improverAgent` accepts reasons from the company
Current code gates on `blogScores` action ∈ {retitle, improve, measuring}. Change ONLY this: if `c.args?.reasons` is a non-empty array of strings (add `reasons?: string[]; query?: string` to the `args` type in `Ctx`), then:
- keep the existing early returns for `blockedFact` and for an existing pending/approved draft;
- still require the crawled row (`blogScores(...).find(r => r.slug === slug)`), else throw as today;
- if `row.action === 'measuring'` return `` `skipped: ${slug}: measuring` `` (do not touch a post that is being measured);
- otherwise skip the action gate and call `draftTopic` exactly like the existing improve path but with `reasons: c.args.reasons`, `improveAction: 'improve'`, `query: c.args.query ?? row.topQuery ?? ''`, and `why` = `c.args.reasons.join('; ')` + the same Search Console suffix the existing code builds.
Without `args.reasons` behavior is unchanged. Also make sure `agent_queue` slug encoding still works: `runAgent` derives `detail` from `args.slug` first, so nothing else changes there; BUT `queueArgs` cannot restore `reasons` after a restart. Accept that (a restarted job simply runs the normal improver path).

## 2. New detectors in `detect()` (each in its own try/catch, zero LLM calls)

Add `battle` (from `../gaps.ts`) to the `deps` default object: `deps = { blogScores, positions, battle }`.

A. **AEO answer blocks** (only if `capable(site, 'improver')`):
```sql
SELECT query, page, SUM(impressions) i, SUM(impressions * position) / SUM(impressions) pos
FROM metrics WHERE site_id = ? AND source = 'gsc' AND page != '' AND query != '' AND date >= date('now','-28 days')
GROUP BY query, page HAVING i >= 30 AND pos BETWEEN 3 AND 15 ORDER BY i DESC LIMIT 200
```
Keep rows whose query matches `/^(c[oó]mo|qu[eé]|cu[aá]nt[oa]s?|cu[aá]l(es)?|d[oó]nde|por ?qu[eé]|cu[aá]ndo|qui[eé]n|how|what|which|where|why|when|can|does|is)\b/i` and whose page path matches `/^\/(?:en\/)?blog\/([^/]+)\/?$/` (slug = group 1). One opp per slug (the highest-impression question). Opp: `{ expert: 'aeo', kind: 'answer_block', subject: slug, hypothesis: 'Una pregunta real con impresiones llega a este post: una respuesta directa bajo un H2 con la pregunta puede ganar el fragmento y la cita en IA.', evidence: { query, impressions: i, position: round1(pos), page }, kpi: 'ctr', impact: 3, confidence: 3, effort: 1, action: 'improver', action_args: { slug, query, reasons: [`Agrega un H2 que sea la pregunta "${query}" y debajo una respuesta directa y autocontenida de 40 a 60 palabras con datos propios del negocio; luego el detalle. Search Console 28 días: ${i} impresiones, posición ${round1(pos)}.`] } }`. Skip a slug that already has an opp of kind 'retitle' or 'improve' in this same `detect` output.

B. **SXO on selling pages** (no capability needed; owner decision: product/service pages are report-only):
```sql
SELECT page, SUM(impressions) i, SUM(clicks) c, SUM(impressions * position) / SUM(impressions) pos
FROM metrics WHERE site_id = ? AND source = 'gsc_page' AND page != '' AND date >= date('now','-28 days')
GROUP BY page HAVING i >= 200 AND pos <= 8
```
Keep pages whose path does NOT contain `/blog/` and where `c / i < 0.015`. Opp: `{ expert: 'sxo', kind: 'selling_ctr', subject: page, hypothesis: 'Página que vende con buena posición y casi sin clics: el title y la meta no convencen.', evidence: { impressions: i, clicks: c, position: round1(pos) }, kpi: 'ctr', impact: 4, confidence: 3, effort: 1, action: 'owner' }`. Max 5, by impressions desc.

C. **Local (Google Maps reviews)**: `const b = deps.battle(db, site); const r = b?.reviews;` If `r`:
- `!r.own && r.rivals.length` -> `{ expert: 'local', kind: 'maps_missing', subject: 'google-maps', hypothesis: 'El negocio no aparece en Google Maps para sus búsquedas y los rivales sí.', evidence: { rivals: r.rivals.slice(0, 3) }, kpi: 'maps', impact: 5, confidence: 3, effort: 2, action: 'owner' }`.
- `r.own && r.rivals[0] && (r.rivals[0].reviews ?? 0) > (r.own.reviews ?? 0) * 1.5` -> `{ expert: 'local', kind: 'reviews_gap', subject: 'google-reviews', hypothesis: 'Las reseñas son la palanca #1 de Maps (Whitespark 2026): el rival líder tiene muchas más.', evidence: { own: r.own, leader: r.rivals[0], missing: (r.rivals[0].reviews ?? 0) - (r.own.reviews ?? 0) }, kpi: 'reviews', impact: 4, confidence: 3, effort: 2, action: 'owner' }`.

D. **Competition**:
- From `b?.actions ?? []` (each `{ text, fix }`), max 5: `{ expert: 'competencia', kind: 'win', subject: text.slice(0, 120), hypothesis: fix, evidence: { text }, kpi: 'position', impact: 3, confidence: 2, effort: 3, action: 'owner' }`. Skip actions whose text mentions Google Maps or reviews (Local already covers them): `/maps|review|reseñ/i`.
- New rival pages in the last 7 days:
```sql
SELECT e.subject url, s.url rival FROM events e JOIN sites s ON s.id = e.site_id
WHERE s.kind = 'competitor' AND s.parent_site_id = ? AND e.type = 'page.new' AND e.created_at >= datetime('now','-7 days') LIMIT 10
```
-> `{ expert: 'competencia', kind: 'rival_new_page', subject: url, hypothesis: 'Un rival publicó una página nueva: revisar si cubre una necesidad que nosotros no.', evidence: { rival }, kpi: 'position', impact: 2, confidence: 2, effort: 2, action: 'owner' }`.

`round1 = (n) => Math.round(n * 10) / 10`.

## 3. Outcome-weighted dispatch (the Director gives more work to experts that deliver)
Add `export function expertWeight(db, expert: string): number`: over opportunities of that expert with `outcome IS NOT NULL AND updated_at >= datetime('now','-56 days')`, `better` = count of outcome 'better', `worse` = count of 'worse'; return `Math.min(1.5, Math.max(0.5, 1 + 0.1 * (better - worse)))`. In `dispatchTick`, sort candidates by `oppScore(o) * expertWeight(db, o.expert)` instead of `oppScore(o)` (rest of the tie-breakers unchanged). Compute each expert's weight once per tick (cache in a Map).

## 4. `scorecard` in `src/agents/director.ts`: add the top-3 KPI
Add field `top3: { targets: number; inTop3: number; inTop10: number } | null` from `positions(db, siteId)?.yours` (import from `../search.ts`): targets = rows count, inTop3 = rows with `now.position != null && now.position <= 3`, inTop10 likewise `<= 10`. try/catch -> null.

## 5. Tests
In NEW `test/company-experts.test.ts` (temp DB, site `https://studioyume.mx/` id 2; `capable()` is false without agent config in tests, so for A call the AEO logic through an exported helper):
- Export `aeoRows(db, siteId): { slug: string; query: string; i: number; pos: number; page: string }[]` from company.ts that holds the SQL + filters of section A, and make the detector use it. Test: metrics rows for 'como elegir stickers' (page /blog/stickers, 40 impressions, position 6) and 'stickers baratos' (not a question) -> only the question row; a question with 10 impressions is ignored.
- SXO: a gsc_page row for `https://studioyume.mx/stickers` with 300 impressions, 2 clicks, position 4 -> `selling_ctr` opp; a `/blog/x` page with the same numbers -> none.
- Local: `detect(db, site, { blogScores: () => [], positions: () => null, battle: () => ({ reviews: { own: { rating: 4.8, reviews: 10 }, rivals: [{ domain: 'r.com', name: 'R', rating: 4.9, reviews: 40 }] }, actions: [{ text: 'Rival has FAQ', fix: 'Add FAQ' }, { text: 'R has 40 Google reviews', fix: 'ask' }] }) })` -> one `reviews_gap` with evidence.missing === 30, one `win` ('Rival has FAQ'), and no `win` for the reviews text.
- expertWeight: 3 better + 1 worse -> 1.2; 10 worse -> 0.5; none -> 1.
- improver reasons path is covered by existing tests only if easy; otherwise skip (Claude verifies live).

## Definition of done (Claude runs outside your sandbox)
```
node --test test/company-experts.test.ts test/company.test.ts
npm test
node src/cli.ts company-detect studioyume.mx
```
