// Runs `claude -p` on the Claude SUBSCRIPTION, never the API. The child env is built from scratch so ANTHROPIC_API_KEY
// (which SEO-Watchdog/.env holds for competitor discovery) can never reach it; the login must say `claude.ai`.
import { spawn, execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export type ClaudeResult = { ok: boolean; limited: boolean; text: string; tokensIn: number; tokensOut: number; costUsd: number; fresh: number; cacheWrite: number; cacheRead: number; model: string; error?: string };

/** Parse Claude's reset time in its stated time zone (or the local zone if omitted). */
export function parseLimitReset(message: string, now: Date): number | null {
  if (/\bcodex\b|usage limit/i.test(message)) return null;
  const match = message.match(/\bresets\s+(1[0-2]|[1-9])(?::([0-5]\d))?\s*(am|pm)\b(?:\s*\(([^)]+)\))?/i);
  if (!match) return null;
  const zone = match[4] ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  try {
    const formatter = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    const parts = (ms: number): number[] => {
      const values = Object.fromEntries(formatter.formatToParts(ms).map((p) => [p.type, p.value]));
      return ['year', 'month', 'day', 'hour', 'minute', 'second'].map((k) => Number(values[k]));
    };
    const [year, month, day] = parts(now.getTime());
    const hour = Number(match[1]) % 12 + (match[3].toLowerCase() === 'pm' ? 12 : 0);
    const minute = Number(match[2] ?? 0);
    const convert = (dayOffset: number): number => {
      const target = Date.UTC(year, month - 1, day + dayOffset, hour, minute);
      let result = target;
      for (let i = 0; i < 3; i++) {
        const [y, m, d, h, min, sec] = parts(result);
        result += target - Date.UTC(y, m - 1, d, h, min, sec);
      }
      return result;
    };
    let reset = convert(0);
    if (reset < now.getTime()) reset = convert(1);
    return Math.max(now.getTime() + 5 * 60_000, Math.min(reset + 2 * 60_000, now.getTime() + 6 * 3600_000));
  } catch { return null; }
}

/** Only what the CLI needs. Anything ANTHROPIC_* / API-ish is dropped by construction (allowlist, not blocklist). */
export function cleanEnv(src: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const keep = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'USER', 'SHELL', 'TMPDIR', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'NVM_DIR'];
  return Object.fromEntries(keep.filter((k) => src[k]).map((k) => [k, src[k]!]));
}

// Single-shot calls cannot reuse the costly one-hour prompt cache.
export function claudeEnv(o: { tools: string[] }, src: NodeJS.ProcessEnv = process.env): Record<string, string> {
  return { ...cleanEnv(src), ...(o.tools.length === 0 && src.AGENT_CACHE !== '1' ? { DISABLE_PROMPT_CACHING: '1' } : {}) };
}

export function retryTransient<T>(fn: () => T, tries = 20, sleepMs = 15_000): T {
  for (let attempt = 1; ; attempt++) {
    try { return fn(); }
    catch (e) {
      if (!(e instanceof Error) || !/ENOENT|EACCES|EBUSY|ETXTBSY/.test(e.message) || attempt >= tries) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, sleepMs);
    }
  }
}

let authChecked = 0;
/** Throws unless the CLI is logged in with a claude.ai subscription. Cached for 10 min. */
export function assertSubscription(): void {
  if (Date.now() - authChecked < 600_000) return;
  let s: { loggedIn?: boolean; authMethod?: string };
  try { s = JSON.parse(retryTransient(() => execFileSync('claude', ['auth', 'status'], { env: cleanEnv(), encoding: 'utf8', timeout: 30_000 }))); }
  catch (e) { throw new Error(`claude auth status failed: ${(e as Error).message}`); }
  if (!s.loggedIn || s.authMethod !== 'claude.ai') throw new Error(`Claude CLI is not on the subscription (authMethod=${s.authMethod}); refusing to run agents on the API.`);
  authChecked = Date.now();
}

const LIMIT = /usage limit|rate.?limit|limit reached|quota|overloaded|too many requests|529|429/i;

type ClaudeOptions = { prompt: string; cwd: string; tools: string[]; maxTurns: number; timeoutMs: number; model?: string; system?: string; effort?: string };

export function claudeArgs(o: ClaudeOptions): string[] {
  const args = ['-n', '19', 'claude', '-p', '--output-format', 'json', '--max-turns', String(o.maxTurns), '--no-session-persistence',
    '--setting-sources', 'project', '--model', o.model ?? process.env.AGENT_MODEL ?? 'sonnet',
    '--tools', o.tools.join(','), '--allowedTools', o.tools.join(',')];
  if (o.system !== undefined) args.push('--system-prompt', o.system);
  if (o.effort !== undefined) args.push('--effort', o.effort);
  return args;
}

export function runClaude(o: ClaudeOptions): Promise<ClaudeResult> {
  assertSubscription();
  const model = o.model ?? process.env.AGENT_MODEL ?? 'sonnet';
  const args = claudeArgs({ ...o, model });
  return new Promise((resolve) => {
    const child = spawn('nice', args, { cwd: o.cwd, env: claudeEnv(o), stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), o.timeoutMs);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('close', (code) => {
      clearTimeout(timer);
      let j: any;
      try { j = JSON.parse(out); } catch { /* not JSON: crash or timeout */ }
      if (!j) { const msg = (err || out || `exit ${code}`).slice(0, 500); return resolve({ ok: false, limited: LIMIT.test(msg), text: '', tokensIn: 0, tokensOut: 0, costUsd: 0, fresh: 0, cacheWrite: 0, cacheRead: 0, model, error: msg }); }
      const u = j.usage ?? {};
      const text = String(j.result ?? '');
      resolve({
        ok: !j.is_error && j.subtype === 'success', limited: !!j.is_error && LIMIT.test(text + (j.api_error_status ?? '')), text,
        tokensIn: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), tokensOut: u.output_tokens ?? 0,
        fresh: u.input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, model,
        costUsd: j.total_cost_usd ?? 0, // list-price equivalent; on the subscription nothing is billed per token
        error: j.is_error || j.subtype !== 'success' ? `${j.subtype}: ${text}`.slice(0, 500) : undefined,
      });
    });
    child.stdin.end(o.prompt);
  });
}

/** Pull the first JSON object/array out of a model reply (plain, or inside a ```json fence). */
export function extractJson<T = unknown>(text: string): T {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = (fenced ? fenced[1] : text).trim();
  const start = body.search(/[[{]/);
  if (start < 0) throw new Error('no JSON in reply');
  // end of the FIRST balanced value (strings respected), so trailing prose or a second object never gets pulled in
  let depth = 0, inStr = false;
  for (let i = start; i < body.length; i++) {
    const c = body[i];
    if (inStr) { if (c === '\\') i++; else if (c === '"') inStr = false; }
    else if (c === '"') inStr = true;
    else if (c === '{' || c === '[') depth++;
    else if ((c === '}' || c === ']') && --depth === 0) return JSON.parse(body.slice(start, i + 1));
  }
  return JSON.parse(body.slice(start, body.lastIndexOf(body[start] === '{' ? '}' : ']') + 1)); // unbalanced: old behaviour, surfaces the real error
}

export function codexEnv(src: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const keep = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'USER', 'SHELL', 'TMPDIR', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'NVM_DIR', 'CODEX_HOME'];
  return Object.fromEntries(keep.filter((k) => src[k] !== undefined).map((k) => [k, src[k]!]));
}

let codexAuthChecked = 0;
export function resetCodexAuthCache(): void { codexAuthChecked = 0; }

export function assertCodexSubscription(): void {
  if (Date.now() - codexAuthChecked < 600_000) return;
  const r = spawnSync('codex', ['login', 'status'], { env: codexEnv(), encoding: 'utf8', timeout: 30_000 });
  const text = (r.stdout ?? '') + (r.stderr ?? '') + (r.error ? String(r.error.message) : '');
  if (!text.includes('Logged in using ChatGPT')) throw new Error(`Codex is not logged in with a ChatGPT plan (got: ${text.trim().slice(0, 200)}); refusing to run it on an API key.`);
  codexAuthChecked = Date.now();
}

export type CodexResult = { ok: boolean; limited: boolean; blocked: boolean; text: string; error?: string };

export function runCodex(o: { prompt: string; cwd: string; write: boolean; timeoutMs: number; model?: string }): Promise<CodexResult> {
  assertCodexSubscription();
  return new Promise((resolve) => {
    let dir = '', done = false, timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (result: CodexResult) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { if (dir) rmSync(dir, { recursive: true, force: true }); }
      catch (e) { result = { ok: false, limited: false, blocked: false, text: '', error: (e as Error).message }; }
      resolve(result);
    };
    const fail = (err: Error) => finish({ ok: false, limited: false, blocked: false, text: '', error: err.message });
    try {
      dir = mkdtempSync(join(tmpdir(), 'codex-'));
      const lastFile = join(dir, 'last.txt');
      const child = spawn('nice', ['-n', '19', 'codex', 'exec', '-C', o.cwd, '-s', o.write ? 'workspace-write' : 'read-only',
        '--ephemeral', '--color', 'never', '-o', lastFile, ...(o.model ? ['-m', o.model] : []), '-'],
      { cwd: o.cwd, env: codexEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
      let stdout = '', stderr = '';
      timer = setTimeout(() => {
        child.kill('SIGKILL');
        finish({ ok: false, limited: false, blocked: false, text: '', error: `timeout after ${Math.round(o.timeoutMs / 1000)}s` });
      }, o.timeoutMs);
      child.stdout.on('data', (d) => (stdout += d));
      child.stderr.on('data', (d) => (stderr += d));
      child.on('error', fail);
      child.stdin.on('error', () => {}); // An early exit can close stdin before the prompt is written.
      child.on('close', (code) => {
        if (done) return;
        try {
          const text = (existsSync(lastFile) ? readFileSync(lastFile, 'utf8') : '').trim();
          const blocked = /^BLOCKED:/m.test(text), failed = code !== 0 || text === '';
          const limited = failed && /usage limit|rate.?limit|limit reached|quota|too many requests|429/i.test(stderr + stdout + text);
          const ok = !failed && !blocked;
          finish({ ok, limited, blocked, text, ...(!ok ? { error: blocked ? text.split('\n').find((line) => line.startsWith('BLOCKED:'))! : (limited ? ((stderr + stdout).split('\n').find((line) => /usage limit|rate.?limit|limit reached|quota|too many requests|429/i.test(line)) ?? 'usage limit') : (stderr || stdout || `exit ${code}`)).slice(0, 500) } : {}) });
        } catch (e) { fail(e as Error); }
      });
      child.stdin.end(o.prompt);
    } catch (e) { fail(e as Error); }
  });
}
