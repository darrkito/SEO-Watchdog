import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { extractJson } from './runner.ts';
import { pathAllowed } from './sites.ts';

export type EditOp = 'create' | 'replace' | 'replace-range' | 'insert-after' | 'insert-before' | 'append' | 'delete';
export type EditStep = { n: number; file: string; do: EditOp; anchor?: string; endAnchor?: string; text?: string; note?: string };
export type WorkOrder = { title: string; steps: EditStep[]; mustContain: string[]; forbiddenPaths: string[]; doneWhen: string; analysis?: string; claims?: { claim: string; source: string }[] };

export const BIG = 1200;
export type StepFiles = Map<number, { text?: string; anchor?: string; endAnchor?: string }>;

export function writeStepFiles(order: WorkOrder, root: string): StepFiles {
  const files: StepFiles = new Map();
  for (const step of order.steps) {
    for (const field of ['text', 'anchor', 'endAnchor'] as const) {
      const value = step[field];
      if (value === undefined || value.length <= BIG) continue;
      const path = `.agent-order/step-${step.n}.${field}`;
      mkdirSync(join(root, '.agent-order'), { recursive: true });
      writeFileSync(join(root, path), value, 'utf8');
      const entry = files.get(step.n) ?? {};
      entry[field] = path;
      files.set(step.n, entry);
    }
  }
  return files;
}

export function clearStepFiles(root: string): void {
  rmSync(join(root, '.agent-order'), { recursive: true, force: true });
}

const ops: EditOp[] = ['create', 'replace', 'replace-range', 'insert-after', 'insert-before', 'append', 'delete'];
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export function stripOrderDerived(reply: string, derived: string[] = []): string {
  if (!derived.length) return reply;
  try {
    const data: unknown = extractJson(reply);
    if (!record(data) || !Array.isArray(data.steps)) return reply;
    const kept = data.steps.filter((step) => !record(step) || typeof step.file !== 'string' || !pathAllowed(derived, step.file));
    if (kept.length === data.steps.length) return reply;
    data.steps = kept.map((step, index) => record(step) ? { ...step, n: index + 1 } : step);
    return JSON.stringify(data);
  } catch { return reply; }
}

export function parseOrder(reply: string, o: { allowedPaths?: string[]; derivedPaths?: string[]; allowEmpty?: boolean } = {}): WorkOrder {
  const problems: string[] = [];
  let value: unknown;
  try { value = extractJson(stripOrderDerived(reply, o.derivedPaths)); }
  catch (error) { problems.push(`JSON: ${(error as Error).message}`); }
  if (!record(value)) problems.push('order must be an object');
  const data = record(value) ? value : {};
  if (!nonempty(data.title)) problems.push('title must be a non-empty string');
  const mustContain = data.mustContain === undefined ? [] : data.mustContain;
  const forbiddenPaths = data.forbiddenPaths === undefined ? [] : data.forbiddenPaths;
  const doneWhen = data.doneWhen === undefined ? '' : data.doneWhen;
  if (!Array.isArray(mustContain) || !mustContain.every(nonempty)) problems.push('mustContain must be an array of non-empty strings');
  if (!Array.isArray(forbiddenPaths) || !forbiddenPaths.every((p) => typeof p === 'string')) problems.push('forbiddenPaths must be an array of strings');
  if (typeof doneWhen !== 'string') problems.push('doneWhen must be a string');
  if (!Array.isArray(data.steps) || data.steps.length < (o.allowEmpty ? 0 : 1) || data.steps.length > 40) problems.push('steps must have 1 to 40 items');
  const steps: EditStep[] = [];
  if (Array.isArray(data.steps)) data.steps.forEach((value, index) => {
    const label = `step ${index + 1}`;
    if (!record(value)) { problems.push(`${label} must be an object`); return; }
    const step = value;
    if (step.n !== index + 1) problems.push(`${label}: n must equal ${index + 1}`);
    if (!nonempty(step.file) || step.file.startsWith('/') || step.file.includes('\\') || step.file.split('/').includes('..')) {
      problems.push(`${label}: file must be a non-empty relative path with no .. segment or backslash`);
    }
    if (typeof step.file === 'string') {
      const file = step.file;
      if (o.allowedPaths !== undefined && !pathAllowed(o.allowedPaths, file)) problems.push(`${label}: ${file} is outside allowedPaths`);
      if (Array.isArray(forbiddenPaths) && forbiddenPaths.some((p) => typeof p === 'string' && file.startsWith(p))) problems.push(`${label}: ${file} is under forbiddenPaths`);
    }
    if (!ops.includes(step.do as EditOp)) problems.push(`${label}: unknown do`);
    if (['replace', 'replace-range', 'insert-after', 'insert-before', 'delete'].includes(step.do as string) && !nonempty(step.anchor)) problems.push(`${label}: anchor must be a non-empty string`);
    if (step.do === 'replace-range' && !nonempty(step.endAnchor)) problems.push(`${label}: endAnchor must be a non-empty string`);
    if (step.do !== 'replace-range' && 'endAnchor' in step) problems.push(`${label}: ${step.do} must not have endAnchor`);
    if (step.do === 'replace-range' && typeof step.text !== 'string') problems.push(`${label}: text must be a string`);
    if (['create', 'append'].includes(step.do as string) && 'anchor' in step) problems.push(`${label}: ${step.do} must not have anchor`);
    if (step.do === 'delete' && 'text' in step) problems.push(`${label}: delete must not have text`);
    if (['create', 'replace', 'insert-after', 'insert-before', 'append'].includes(step.do as string)
      && (typeof step.text !== 'string' || (step.do !== 'replace' && step.text.length === 0))) problems.push(`${label}: text must be a string, non-empty except for replace`);
    steps.push({ n: step.n as number, file: step.file as string, do: step.do as EditOp,
      ...(typeof step.anchor === 'string' ? { anchor: step.anchor } : {}),
      ...(typeof step.endAnchor === 'string' ? { endAnchor: step.endAnchor } : {}),
      ...(typeof step.text === 'string' ? { text: step.text } : {}),
      ...(typeof step.note === 'string' ? { note: step.note } : {}) });
  });
  if (problems.length) throw new Error('Invalid work order: ' + problems.join('; '));
  const rawClaims = Array.isArray(data.claims) ? data.claims : record(data.meta) && Array.isArray(data.meta.claims) ? data.meta.claims : undefined;
  const claims = rawClaims?.filter((item): item is { claim: string; source: string } => record(item) && nonempty(item.claim) && nonempty(item.source))
    .map(({ claim, source }) => ({ claim, source }));
  return { title: data.title as string, steps, mustContain: mustContain as string[], forbiddenPaths: forbiddenPaths as string[], doneWhen: doneWhen as string,
    ...(typeof data.analysis === 'string' ? { analysis: data.analysis } : {}), ...(claims !== undefined ? { claims } : {}) };
}

export function patchPrompt(order: WorkOrder, problems: string[], context = ''): string {
  return [
    'Tu orden de trabajo es válida, pero su texto no pasó estas comprobaciones automáticas:',
    ...problems.map((problem) => `- ${problem}`),
    'Corrige SOLO eso con parches mínimos. No reescribas el post ni devuelvas la orden completa.',
    'Responde SOLO con JSON: { "patches": [ { "step": <n del paso>, "find": "fragmento EXACTO del text de ese paso, que aparece una sola vez", "replace": "texto nuevo" } ] }',
    'Reglas: "find" se copia carácter por carácter del TEXTO de abajo y debe aparecer exactamente una vez en ese paso; hazlo lo bastante largo para que sea único. Para quitar un enlace interno que no existe, deja solo su texto visible o usa una ruta de la lista de enlaces válidos. Una respuesta directa debe quedar entre 40 y 60 palabras. Sin rayas largas.',
    ...(context ? [context] : []),
    ...order.steps.flatMap((step) => typeof step.text === 'string' ? [`=== PASO ${step.n} (${step.file}) ===`, step.text] : []),
  ].join('\n');
}

export function applyPatches(order: WorkOrder, reply: string): WorkOrder {
  let value: unknown;
  try { value = extractJson(reply); } catch { throw new Error('Invalid patch: invalid JSON at patch index 0'); }
  if (!record(value) || !Array.isArray(value.patches) || !value.patches.length || value.patches.length > 40) throw new Error('Invalid patch: patches must have 1 to 40 items at patch index 0');
  const steps = order.steps.map((step) => ({ ...step }));
  value.patches.forEach((patch: unknown, index: number) => {
    if (!record(patch)) throw new Error(`Invalid patch: expected object at patch index ${index}`);
    const step = steps.find((item) => item.n === patch.step && typeof item.text === 'string');
    if (!step) throw new Error(`Invalid patch: unknown step at patch index ${index}`);
    if (typeof patch.find !== 'string' || !patch.find.length) throw new Error(`Invalid patch: empty or invalid find at patch index ${index}`);
    if (typeof patch.replace !== 'string') throw new Error(`Invalid patch: invalid replace at patch index ${index}`);
    const text = step.text!;
    const first = text.indexOf(patch.find);
    if (first === -1 || text.indexOf(patch.find, first + 1) !== -1) throw new Error(`Invalid patch: find must occur exactly once at patch index ${index}`);
    step.text = text.slice(0, first) + patch.replace + text.slice(first + patch.find.length);
  });
  const mustContain = order.mustContain.filter((entry) => !order.steps.some((step) => step.text?.includes(entry)) || steps.some((step) => step.text?.includes(entry)));
  return { ...order, steps, mustContain };
}

const HEADER = [
  'You are an executor, not a designer. Do exactly the numbered steps below. Do not improve, reformat, rename, refactor, translate, shorten or add anything.',
  'Only the files named in the steps may be edited. Files generated by the repo hook may also have changes; ignore them. Do not touch any other file. Never run installs, network access, or git commands that write. Read-only commands (ls, cat, grep, git diff, git status) are allowed. The only exception is the LARGE TEXT section below, when it is present.',
  'If a step cannot be done exactly as written (an anchor is missing, or occurs more than once, or the file does not exist when it should), change NOTHING and make your last line `BLOCKED: <one-line reason>`.',
  'Block ONLY for mechanical reasons (anchor missing or ambiguous, file missing, text that cannot be placed). NEVER block, edit, soften or question the CONTENT of a text block: its facts were checked by the planner against the sources listed under VERIFIED CLAIMS and a reviewer checks it afterwards.',
  'Text blocks below are copied character for character, including indentation and blank lines. Keep it that way.',
  'Operations: create writes the whole file (replacing it if it exists); replace swaps ANCHOR for TEXT; replace-range swaps everything from ANCHOR up to END ANCHOR (not included) for TEXT; insert-after / insert-before put TEXT next to ANCHOR; append adds TEXT at the end of the file; delete removes ANCHOR.',
].join('\n');
const DONE = 'Your last message must be `DONE` followed by one line per step (`1 ok`, `2 ok`, ...). Nothing else.';
const rulesBlock = (rules: string): string[] => rules ? ['SITE RULES (already applied by the planner and checked afterwards by a reviewer; you only execute, never enforce them):', rules] : [];

export function orderPrompt(order: WorkOrder, rules: string, files?: StepFiles): string {
  const stored = (label: string, path: string, value: string): string =>
    `${label}: stored in the file ${path} (${value.length} characters, ${value.split('\n').length} lines); use its content exactly and in full.`;
  const blocks = order.steps.map((step) => [
    `STEP ${step.n}: ${step.do} in ${step.file}`,
    ...(step.note ? [`NOTE: ${step.note}`] : []),
    ...(step.anchor !== undefined ? files?.get(step.n)?.anchor ? [stored('ANCHOR', files.get(step.n)!.anchor!, step.anchor)] : [step.do === 'replace-range' ? 'ANCHOR (must occur exactly once in the file; the replaced range starts here):' : 'ANCHOR (must occur exactly once in the file):', '<<<ANCHOR', step.anchor, 'ANCHOR>>>'] : []),
    ...(step.endAnchor !== undefined ? files?.get(step.n)?.endAnchor ? [stored('END ANCHOR', files.get(step.n)!.endAnchor!, step.endAnchor)] : ['END ANCHOR (first occurrence AFTER the anchor; everything from the start of ANCHOR up to, but NOT including, END ANCHOR is replaced by TEXT):', '<<<ENDANCHOR', step.endAnchor, 'ENDANCHOR>>>'] : []),
    ...(step.text !== undefined ? files?.get(step.n)?.text ? [stored('TEXT', files.get(step.n)!.text!, step.text)] : ['TEXT:', '<<<TEXT', step.text, 'TEXT>>>'] : []),
  ].join('\n'));
  return [HEADER, '', `ORDER: ${order.title}`, ...rulesBlock(rules), ...(order.claims?.length ? ['VERIFIED CLAIMS (each one was checked by the planner against the source shown; they are not yours to re-verify):', ...order.claims.map(({ claim, source }) => `- ${claim.slice(0, 300)} [source: ${source.slice(0, 300)}]`)] : []), '', blocks.join('\n\n'), '',
    ...(files?.size ? ['LARGE TEXT: some texts are stored in files under .agent-order/ so you do not have to retype them. Place them with a short command that reads the file and splices it into the target file (python3, sed, cat, head, tail and printf are allowed for this and nothing else; no network, no installs, no git writes), so that not one character changes. Afterwards check that the placed text equals the file (for example with diff or grep -c). Never copy a file\'s content by retyping it. Do not leave the .agent-order directory modified.'] : []),
    `FORBIDDEN PATHS: ${order.forbiddenPaths.join(', ') || 'none'}`,
    `DONE WHEN: ${order.doneWhen || 'all steps are applied'}`, DONE].join('\n');
}

export function fixPrompt(error: string, files: string[], rules: string): string {
  return [HEADER, 'A check failed after your edit. Fix ONLY what this error says. Change nothing else.',
    'ERROR:', error.slice(0, 3000), `FILES YOU MAY CHANGE: ${files.join(', ')}`, ...rulesBlock(rules), DONE].join('\n');
}

const normalize = (text: string): string => text.replace(/\r\n/g, '\n');

export function simulateOrder(order: WorkOrder, root: string): { files: Map<string, string>; problems: string[] } {
  const files = new Map<string, string>();
  const loaded = new Set<string>();
  const problems: string[] = [];
  for (const step of order.steps) {
    const { file } = step;
    if (!loaded.has(file)) {
      loaded.add(file);
      try { files.set(file, normalize(readFileSync(join(root, file), 'utf8'))); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    const content = files.get(file);
    const text = normalize(step.text ?? '');
    const anchor = normalize(step.anchor ?? '');
    const endAnchor = normalize(step.endAnchor ?? '');
    if (step.do === 'create') { files.set(file, text); continue; }
    if (content === undefined) {
      problems.push(`step ${step.n}: ${file} does not exist${step.do === 'append' ? ' (use create)' : ''}`);
      continue;
    }
    if (step.do === 'append') { files.set(file, content + text); continue; }
    let count = 0;
    if (anchor.length) {
      for (let at = content.indexOf(anchor); at !== -1; at = content.indexOf(anchor, at + 1)) count++;
    }
    if (count !== 1) {
      problems.push(`step ${step.n}: anchor occurs ${count} times in ${file} (needs exactly 1)`);
      continue;
    }
    const i = content.indexOf(anchor);
    const before = content.slice(0, i);
    const after = content.slice(i + anchor.length);
    switch (step.do) {
      case 'replace': files.set(file, before + text + after); break;
      case 'insert-after': files.set(file, before + anchor + text + after); break;
      case 'insert-before': files.set(file, before + text + anchor + after); break;
      case 'delete': files.set(file, before + after); break;
      case 'replace-range': {
        const j = content.indexOf(endAnchor, i + anchor.length);
        if (j === -1) problems.push(`step ${step.n}: end anchor not found after the anchor in ${file}`);
        else files.set(file, before + text + content.slice(j));
        break;
      }
    }
  }
  for (const required of order.mustContain) {
    const text = normalize(required);
    if (![...files.values()].some((content) => content.includes(text))) problems.push(`missing required text: ${text.slice(0, 80)}`);
  }
  return { files, problems };
}

export function applyOrder(order: WorkOrder, root: string): string[] {
  const { files, problems } = simulateOrder(order, root);
  if (problems.length) return problems;
  for (const [file, content] of files) {
    const path = join(root, file);
    const crlf = existsSync(path) && readFileSync(path).includes(Buffer.from('\r\n'));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, crlf ? content.replace(/\n/g, '\r\n') : content, 'utf8');
  }
  return [];
}

export function preflightOrder(order: WorkOrder, root: string): string[] {
  return simulateOrder(order, root).problems;
}

export function compareFiles(expected: Map<string, string>, root: string): string[] {
  const problems: string[] = [];
  for (const [file, want] of expected) {
    let found: string;
    try { found = normalize(readFileSync(join(root, file), 'utf8')); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      problems.push(`${file}: expected file is missing`);
      continue;
    }
    if (found === want) continue;
    const wantedLines = want.split('\n');
    const foundLines = found.split('\n');
    let line = 0;
    while (wantedLines[line] === foundLines[line]) line++;
    problems.push(`${file}: differs from the order's expected result at line ${line + 1}: expected "${(wantedLines[line] ?? '<end of file>').slice(0, 80)}" but found "${(foundLines[line] ?? '<end of file>').slice(0, 80)}"`);
  }
  return problems;
}

export function applyCheck(order: WorkOrder, root: string): string[] {
  const problems: string[] = [];
  const contents = new Map<string, string>();
  for (const file of new Set(order.steps.map((step) => step.file))) {
    try { contents.set(file, normalize(readFileSync(join(root, file), 'utf8'))); }
    catch { /* Missing or unreadable files fail the step checks below. */ }
  }
  for (const step of order.steps) {
    const content = contents.get(step.file);
    const text = normalize(step.text ?? '');
    const anchor = normalize(step.anchor ?? '');
    if (step.do !== 'delete' && (content === undefined || (text.trim() && !content.includes(text.trim())))) problems.push(`step ${step.n}: the text is not in ${step.file}`);
    if (['replace', 'replace-range'].includes(step.do) && content?.includes(anchor) && !text.includes(anchor)) problems.push(`step ${step.n}: the old text is still in ${step.file}`);
    if (step.do === 'delete' && content?.includes(anchor)) problems.push(`step ${step.n}: the old text is still in ${step.file}`);
  }
  const all = [...contents.values()].join('\n');
  for (const required of order.mustContain) {
    if (!all.includes(normalize(required))) problems.push(`missing required text: ${required.slice(0, 80)}`);
  }
  return problems;
}

export function verbatimCheck(order: WorkOrder, added: string): string[] {
  const normalized = normalize(added);
  return order.mustContain.filter((text) => !normalized.includes(normalize(text))).map((text) => `missing in diff: ${text.slice(0, 80)}`);
}
