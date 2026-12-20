import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPublicIp, assertPublicHost, normalizeInput, safeGet, localFindings, freeCheck, allowCheck } from '../src/check.ts';
import { checkResult } from '../src/views/check.ts';
import { RULES } from '../src/catalog.ts';

test('public IP and host validation', async () => {
  for (const ip of ['10.0.0.1', '127.0.0.1', '192.168.1.1', '172.20.0.1', '169.254.169.254', '::1', 'fe80::1', '::ffff:127.0.0.1', 'garbage']) assert.equal(isPublicIp(ip), false, ip);
  for (const ip of ['8.8.8.8', '2606:4700::1']) assert.equal(isPublicIp(ip), true, ip);
  await assert.rejects(assertPublicHost('example.com', async () => [{ address: '8.8.8.8' }, { address: '10.0.0.1' }]), /private-host/);
  await assert.rejects(assertPublicHost('localhost'), /private-host/);
  await assertPublicHost('example.com', async () => [{ address: '8.8.8.8' }]);
});
test('normalization and redirect validation', async () => {
  assert.equal(normalizeInput('Example.com'), 'https://example.com/');
  for (const url of ['http://x.com:8080', 'ftp://x.com', 'user:pw@x.com', 'nodot']) assert.throws(() => normalizeInput(url), /bad-url/);
  assert.equal(normalizeInput('https://x.com/a/b?c'), 'https://x.com/');
  const calls: string[] = [];
  await assert.rejects(safeGet('http://good.test/', {}, async host => [{ address: host === 'evil.test' ? '127.0.0.1' : '8.8.8.8' }], async (url: string) => { calls.push(url); return { status: 302, headers: { location: 'http://evil.test/' } }; }), /private-host/);
  assert.deepEqual(calls, ['http://good.test/']);
});
test('local structured data', () => {
  const ex = { url: 'https://example.com/' } as any;
  assert.deepEqual(localFindings(ex, '<script type="application/ld+json">{"@type":"LocalBusiness","address":"a","telephone":"1"}</script>').map(f => f.rule), ['local.no_hours', 'local.no_geo']);
  for (const html of ['', '<script type="application/ld+json">{</script>']) assert.deepEqual(localFindings(ex, html).map(f => f.rule), ['local.missing']);
});
test('free check and escaped result', async () => {
  const url = 'https://example.com/';
  const get = async (u: string) => ({ url: u, final_url: u, status: u === url ? 200 : 404, headers: { 'content-type': 'text/html' }, body: { text: '<html><head></head><body>Hello</body></html>', sha256: '' }, redirects: { hops: 0 }, status_chain: [], error: null });
  const result = await freeCheck(url, { get, ssl: async () => ({ daysLeft: 100 }) });
  for (const id of ['title.missing', 'sitemap.missing', 'local.missing']) assert.ok(result.findings.some(f => f.rule === id), id);
  assert.ok(result.findings.every(f => Object.hasOwn(RULES, f.rule)));
  result.title = '<script>alert(1)</script>';
  const html = checkResult({ token: 'a'.repeat(32), host: 'example.com', url, result_json: JSON.stringify(result), created_at: '2026-01-01 00:00:00' }, 'es');
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('Texto para tu IA'));
});
test('sliding rate limit', () => {
  for (let i = 0; i < 5; i++) assert.equal(allowCheck('test-ip', 10000000), true);
  assert.equal(allowCheck('test-ip', 10000000), false);
  assert.equal(allowCheck('another-ip', 10000000), true);
});

test('free result shares report filtering, icons and copy script', () => {
  const row = { token: 'a'.repeat(32), host: 'www.example.com', url: 'https://www.example.com/', created_at: '2026-01-01 00:00:00', result_json: '' };
  const render = (findings: { rule: string; severity: string }[]) => checkResult({ ...row, result_json: JSON.stringify({ findings, title: null, description: null }) }, 'es');
  const html = render([{ rule: 'local.no_hours', severity: 'info' }, { rule: 'local.no_geo', severity: 'info' }]);
  const maps = html.slice(html.indexOf('<h2>En Google Maps</h2>'));
  assert.ok(maps.includes('Nada que arreglar aquí.'));
  assert.ok(maps.includes('100/100'));
  assert.ok(html.includes('<h1>example.com</h1>'));
  assert.ok(html.includes('<title>example.com · SEO Watchdog</title>'));
  assert.equal((html.match(/document.querySelectorAll\('\[data-copy\]'\)/g) ?? []).length, 1);
  assert.ok(!html.includes(RULES['local.no_hours'].es.title));
  const warn = render([{ rule: 'local.no_address', severity: 'warn' }]);
  const warnMaps = warn.slice(warn.indexOf('<h2>En Google Maps</h2>'));
  assert.ok(warnMaps.includes(RULES['local.no_address'].es.title));
  assert.ok(warnMaps.includes('<span class="sr-only">Importante: </span>'));
});
