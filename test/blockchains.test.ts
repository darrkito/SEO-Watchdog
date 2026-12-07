import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AGENT_SITES } from '../src/agents/sites.ts';
import { blockchainsPostEdit, blockchainsValidate, esSlugOf } from '../src/agents/hooks.ts';
import { locatePost } from '../src/agents/locate.ts';

const site = '/home/darrkito/SwapperBetweenChains';
const post = (body = 'A valid paragraph.') => `---\ntitle: "A useful title"\ndescription: "${'a'.repeat(90)}"\nfaq:\n  - question: "Question?"\n    answer: "Answer."\n---\n\n${body}\n`;
test('Blockchains bilingual posts and hooks', () => {
  const wt = mkdtempSync(join(tmpdir(), 'blockchains-test-'));
  const cfg = AGENT_SITES['blockchains.click'], old = cfg.worktree;
  try {
    for (const dir of ['content/blog', 'content/blog-es', 'lib/content', 'public']) mkdirSync(join(wt, dir), { recursive: true });
    symlinkSync(join(site, 'node_modules'), join(wt, 'node_modules'), 'dir');
    writeFileSync(join(wt, 'lib/content/blogEsMap.ts'), 'export const ES_TO_EN_BLOG_SLUG: Record<string, string> = {\n  "hola": "hello",\n};\n');
    writeFileSync(join(wt, 'content/blog/hello.mdx'), post());
    writeFileSync(join(wt, 'content/blog-es/hola.mdx'), post());
    writeFileSync(join(wt, 'public/llms.txt'), '- [Old](https://blockchains.click/blog/old)\n');
    cfg.worktree = wt;
    assert.equal(esSlugOf(wt, 'hello'), 'hola');
    assert.equal(esSlugOf(wt, 'missing'), null);
    assert.deepEqual(cfg.blogUrl('hello'), ['https://blockchains.click/es/blog/hola', 'https://blockchains.click/blog/hello']);
    assert.deepEqual(locatePost(cfg, wt, 'hello').map(r => [r.file, r.lang]), [['content/blog/hello.mdx', 'primary'], ['content/blog-es/hola.mdx', 'en']]);
    const opts = { slug: 'hello', improve: false, merge: null };
    blockchainsPostEdit(wt, opts); blockchainsPostEdit(wt, opts);
    assert.equal(readFileSync(join(wt, 'public/llms.txt'), 'utf8').match(/\/blog\/hello\)/g)?.length, 1);
    assert.deepEqual(blockchainsValidate(wt, opts), []);
    rmSync(join(wt, 'content/blog-es/hola.mdx'));
    assert.ok(blockchainsValidate(wt, opts).some(e => e.includes('does not exist')));
    writeFileSync(join(wt, 'content/blog-es/hola.mdx'), post('<Broken>'));
    assert.ok(blockchainsValidate(wt, opts).some(e => e.includes('MDX error')));
  } finally { cfg.worktree = old; rmSync(wt, { recursive: true, force: true }); }
});
