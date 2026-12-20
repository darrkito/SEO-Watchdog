import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractPage } from '../src/extract.ts';
import { pageRules, crossRules, siteRules } from '../src/rules.ts';
import { robotsFromFetch, isAllowed } from '../src/vendor/claude-seo-ai/robots.mjs';
import { BOTS } from '../src/vendor/claude-seo-ai/bots.mjs';
import { canResolve } from '../src/crawl.ts';

const page = (url: string, html: string, status = 200, headers: Record<string, string> = {}) =>
  extractPage({ url, final_url: url, status, error: null, headers: { 'content-type': 'text/html', ...headers }, status_chain: [], redirects: { hops: 0, loop: false }, body: { text: html } });
const html = (head: string, body: string) => `<html><head>${head}</head><body><main>${body}</main></body></html>`;
const rules = (ex: ReturnType<typeof page>, inSitemap = true) => pageRules({ ex, inSitemap }).map((f) => f.rule);

test('snippet restrictions in meta and headers', () => {
  for (const directive of ['nosnippet', 'max-snippet:0', 'max-snippet: 0']) {
    assert.ok(rules(page('https://a.com/p', html(`<meta name="robots" content="${directive}">`, ''))).includes('snippet.blocked'));
    assert.ok(rules(page('https://a.com/p', html('', ''), 200, { 'x-robots-tag': directive })).includes('snippet.blocked'));
  }
  for (const directive of ['max-snippet:-1', 'max-snippet:10', 'noindex, nosnippet'])
    assert.ok(!rules(page('https://a.com/p', html(`<meta name="robots" content="${directive}">`, ''))).includes('snippet.blocked'));
  assert.ok(!rules(page('https://a.com/p', html('<meta name="robots" content="nosnippet">', '')), false).includes('snippet.blocked'));
});

test('content links and complete crawl link findings', () => {
  const make = (p: string, body = '') => page(`https://a.com${p}`, `<html><body>${body}</body></html>`);
  const home = make('/', '<nav><a href="/nav">nav</a></nav><main><a href="/old">a</a><a href="/two">b</a><a href="/one">c</a><a href="/logo.png">asset</a></main><footer><a href="/footer">f</a></footer>');
  assert.deepEqual(home.content_links, ['https://a.com/old', 'https://a.com/one', 'https://a.com/two']);
  const entries = [home, make('/en'), make('/orphan', '<main><a href="/orphan">self</a></main>'), make('/nav'), make('/one'), make('/two'), make('/source', '<main><a href="/two/">two</a></main>'), make('/old')];
  delete entries[6].content_links; // snapshots written before content_links existed
  const old = entries.at(-1)!; old.redirect_hops = 1; old.final_url = 'https://a.com/one';
  const pages = new Map(entries.map((ex) => [ex.url.replace(/\/$/, ''), { ex, inSitemap: true }]));
  const findings = (complete: boolean) => crossRules(pages, { hasSitemap: true, complete }).filter((f) => f.rule.startsWith('links.'));
  assert.deepEqual(findings(false), []);
  const f = findings(true);
  assert.ok(f.some((x) => x.rule === 'links.orphan' && x.subject.endsWith('/orphan')));
  assert.ok(f.some((x) => x.rule === 'links.few_contextual' && x.subject.endsWith('/nav') && x.message.startsWith('0 ')));
  assert.ok(f.some((x) => x.rule === 'links.few_contextual' && x.subject.endsWith('/one') && x.message.startsWith('1 ')));
  assert.ok(f.some((x) => x.rule === 'links.few_contextual' && x.subject.endsWith('/two')));
  entries[6].content_links = ['https://a.com/two/'];
  assert.ok(!findings(true).some((x) => ['/two', '/', '/en'].some((p) => x.subject === 'https://a.com' + p)));
  assert.ok(f.every((x) => x.severity === 'info'));
});

test('legal pages do not get few contextual link findings', () => {
  const names = ['privacidad', 'privacy', 'privacy-policy', 'politica-de-privacidad', 'aviso-de-privacidad', 'terminos', 'terminos-y-condiciones', 'terms', 'terms-and-conditions', 'terms-of-service', 'cookies', 'cookie-policy', 'legal'];
  const urls = [...names.map((name) => `https://a.com/en/${name.toUpperCase()}/`), 'https://a.com/en/normal', 'https://a.com/en/legal-orphan'];
  const home = page('https://a.com/', `<nav>${urls.slice(0, -1).map((url) => `<a href="${url}">link</a>`).join('')}</nav>`);
  const entries = [home, ...urls.map((url) => page(url, '<main>page</main>'))];
  const pages = new Map(entries.map((ex) => [ex.url.replace(/\/$/, ''), { ex, inSitemap: true }]));
  const findings = crossRules(pages, { hasSitemap: true, complete: true });
  for (const url of urls.slice(0, names.length)) assert.ok(!findings.some((f) => f.rule === 'links.few_contextual' && f.subject === url), url);
  assert.ok(findings.some((f) => f.rule === 'links.few_contextual' && f.subject === urls[names.length] && f.message.startsWith('0 ')));
  assert.ok(findings.some((f) => f.rule === 'links.orphan' && f.subject === urls.at(-1)));
});

test('incomplete crawls preserve stale link findings even for recrawled pages', () => {
  const cur = new Map([['https://a.com/p', 200]]), finding = { rule_id: 'links.orphan', subject: 'https://a.com/p' };
  assert.equal(canResolve(finding, cur, false), false);
  assert.equal(canResolve(finding, cur, true), true);
  assert.equal(canResolve({ ...finding, rule_id: 'title.missing' }, cur, false), true);
});

test('only blocked retrieval and user bots produce an AI search finding', () => {
  const check = (bot: string) => {
    const robots = robotsFromFetch({ status: 200, body: { text: `User-agent: ${bot}\nDisallow: /` } });
    const blockedAiBots = BOTS.filter((b: any) => ['retrieval', 'user'].includes(b.class) && !isAllowed(robots, b.name, '/').allowed).map((b: any) => b.name);
    return siteRules({ robotsMode: robots.mode, robotsReason: robots.reason, googleAllowed: true, blockedAiBots, sitemapFound: 1, sslDaysLeft: null, sslError: null, domainDaysLeft: null });
  };
  assert.ok(check('OAI-SearchBot').some((f) => f.rule === 'robots.blocks_ai_search' && f.message.includes('OAI-SearchBot') && f.severity === 'info'));
  assert.ok(!check('GPTBot').some((f) => f.rule === 'robots.blocks_ai_search'));
});

