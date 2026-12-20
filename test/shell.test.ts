import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { h, layout } from '../src/html.ts';
import { agentReturnPath } from '../src/dashboard.ts';

test('layout only polls when requested and redirects stay on this app', () => {
  assert.doesNotMatch(layout('Test', h`hello`), /fetch\(location.href/);
  for (const html of [layout('Test', h`hello`), layout('Test', h`hello`, { refresh: 6 })]) new Function(html.match(/<script>([\s\S]*)<\/script>/)![1]);
  assert.match(layout('Test', h`hello`, { refresh: 6 }), /fetch\(location.href/);
  assert.equal(agentReturnPath('http://evil.test/approve', 'localhost:4321'), '/sites');
  assert.equal(agentReturnPath('http://localhost:4321/site/4?tab=issues', 'localhost:4321'), '/site/4?tab=issues');
});

test('operator shell uses report card styling without client selector leaks', () => {
  const operator = layout('Test', h`hello`);
  const client = layout('Test', h`hello`, { client: true });
  assert.match(operator, /class="brand-pill"/);
  assert.match(client, /<body class="client">/);
  const style = operator.match(/<style>([\s\S]*?)<\/style>/)![1];
  assert.match(style, /:root\{[^}]*--page:#f7f2e7(?:;|})/);
  const shell = style.slice(style.indexOf(':root{--header-height:'));
  for (const match of shell.matchAll(/([^{}]+)\{[^{}]*\}/g)) {
    const selector = match[1].trim();
    if (selector.includes('.client')) for (const part of selector.split(',')) assert.ok(part.trim().startsWith('body.client'), selector);
  }
});

test('preview serves routes and assets while refusing actions', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'watchdog-preview-'));
  const setup = spawn(process.execPath, ['--input-type=module', '-e', `const {openDb}=await import('./src/db.ts');const db=openDb();db.exec("INSERT INTO sites (id,url) VALUES (1,'https://luvory.com.mx'),(2,'https://example.com')");db.close()`], { env: { ...process.env, WATCHDOG_DATA: dir }, stdio: 'ignore' });
  await new Promise<void>((resolve, reject) => setup.on('exit', c => c === 0 ? resolve() : reject(Error(`setup ${c}`))));
  const port = 23000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, ['src/cli.ts', 'serve', '--preview'], { env: { ...process.env, WATCHDOG_DATA: dir, PORT: String(port) }, stdio: 'pipe' });
  try {
    await new Promise<void>((resolve, reject) => { server.stdout.on('data', () => resolve()); server.stderr.on('data', data => { if (String(data).includes('Error:')) reject(Error(String(data))); }); server.on('exit', c => reject(Error(`server ${c}`))); setTimeout(() => reject(Error('server did not start')), 30000).unref(); });
    const base = `http://127.0.0.1:${port}`;
    for (const path of ['/', '/sites', '/approve', '/activity', '/settings', '/site/1?tab=settings', '/site/1?tab=content']) {
      const r = await fetch(base + path); assert.equal(r.status, 200, path); const html = await r.text(); assert.match(html, /Preview/);
      // Hidden inputs are not exposed as controls in the accessibility tree.
      const labels = [...html.matchAll(/<label\b[^>]*>([\s\S]*?)<\/label>/gi)].map(m => m[0]);
      for (const control of html.matchAll(/<(?:input|select|textarea)\b[^>]*>/gi)) {
        const tag = control[0]; if (/type=["']hidden["']/i.test(tag)) continue;
        assert.ok(/aria-label(?:ledby)?=["'][^"']+["']/i.test(tag) || labels.some(label => label.includes(tag)) || (tag.match(/\bid=["']([^"']+)["']/i) && labels.some(label => label.includes(`for="${tag.match(/\bid=["']([^"']+)["']/i)![1]}"`))), `${path}: unnamed ${tag}`);
      }
    }
    for (const id of [1, 2]) for (const tab of ['overview','content','issues','competitors','settings','changes','checks','pages','win']) { const r = await fetch(`${base}/site/${id}?tab=${tab}`); assert.equal(r.status, 200, `${id} ${tab}`); }
    for (const [path, target] of [['/agents?ok=done', '/sites?ok=done'], ['/agents/luvory?ok=done', '/site/1?ok=done'], ['/agents/luvory?topics=all&err=bad', '/site/1?topics=all&err=bad&tab=content']]) { const r = await fetch(base + path, { redirect: 'manual' }); assert.equal(r.status, 303); assert.equal(r.headers.get('location'), target); }
    const post = await fetch(base + '/agents/run', { method: 'POST' }); assert.equal(post.status, 403); assert.match(await post.text(), /preview mode: actions are disabled/);
    for (const [path, type] of [['/manifest.webmanifest', 'application/manifest+json'], ['/assets/icon-192.png', 'image/png'], ['/assets/icon-512.png', 'image/png'], ['/assets/apple-touch-icon.png', 'image/png']]) { const r = await fetch(base + path); assert.equal(r.status, 200); assert.ok(r.headers.get('content-type')?.startsWith(type)); }
    assert.equal((await fetch(base + '/assets/unknown.png')).status, 404);
  } catch (e) { if (String(e).includes('listen EPERM')) t.skip('Sandbox forbids listening on localhost'); else throw e; } finally { if (server.exitCode === null) { server.kill(); await new Promise(resolve => server.on('exit', resolve)); } rmSync(dir, { recursive: true, force: true }); }
});
