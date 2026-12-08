import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractPage } from '../src/extract.ts';
import { crossRules } from '../src/rules.ts';

const page = (url: string, html: string) => extractPage({ url, final_url: url, status: 200, error: null, headers: { 'content-type': 'text/html' }, status_chain: [], redirects: { hops: 0, loop: false }, body: { text: html } });
const html = (head: string, body: string) => `<html><head>${head}</head><body>${body}</body></html>`;
const faq = (_qs: string[]) => '<script type="application/ld+json">{"@type":"FAQPage"}</script>';


test('hreflang ignores canonicalised source variants but catches real missing returns', () => {
  const target = 'https://a.mx/es/contact', variant = 'https://a.mx/contact?plan=seo';
  const link = `<link rel="alternate" hreflang="es" href="${target}">`;
  const es = page(target, html('', ''));
  const check = (source: ReturnType<typeof page>) => crossRules(new Map([[source.url, { ex: source, inSitemap: false }], [target, { ex: es, inSitemap: true }]]), { hasSitemap: false });
  const canonical = page(variant, html(`<link rel="canonical" href="https://a.mx/contact">${link}` + faq(['Q?']), ''));
  assert.ok(!check(canonical).some((f) => f.rule.startsWith('hreflang.') || f.rule === 'schema.missing_in_alternate'));
  assert.ok(check(page('https://a.mx/contact', html(link, ''))).some((f) => f.rule === 'hreflang.not_reciprocal'));
});

