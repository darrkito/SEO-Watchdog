import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseOrder, orderPrompt, fixPrompt, patchPrompt, applyPatches, applyOrder, simulateOrder, preflightOrder, compareFiles, verbatimCheck, writeStepFiles, clearStepFiles, type WorkOrder } from './orders.ts';
import type { CodexResult } from './runner.ts';
import { diagnose, rejectionMessage } from './feedback.ts';

export class HybridLimit extends Error {}
export type Review = { ok: boolean; problems: string[]; minor?: string[]; changeOrder?: string };
export type HybridDeps = {
  stage?: (stage: string, note?: string) => void;
  plan: (prompt: string) => Promise<string>;
  patch?: (prompt: string) => Promise<string>;
  revise: (prompt: string) => Promise<string>;
  execute: (prompt: string) => Promise<CodexResult>;
  verify: () => string | null;
  lint?: () => string[];
  lintText?: (texts: string[]) => string[];
  addedText: () => string;
  diff: () => string;
  reviewDiff?: () => string;
  review: (orders: WorkOrder[], diff: string, previousProblems: string[]) => Promise<Review>;
  root: string;
  log: (m: string) => void;
};
export type HybridInput = { planPrompt: string; revisePrompt?: string; patchContext?: string; rules: string; allowedPaths: string[]; maxRounds?: number; apply?: 'code' | 'codex'; allowEmpty?: (reply: string) => boolean };
export type HybridResult = { orders: WorkOrder[]; review: Review; stages: { plans: number; patches: number; revisions: number; executions: number; reviews: number; rounds: number } };

export function revisePrompt(problems: string[], diff: string, ctx: { planPrompt: string; previousOrder: WorkOrder }): string {
  const previousOrder = diff.trim() ? { ...ctx.previousOrder, steps: ctx.previousOrder.steps.map((step) => step.text && step.text.length > 400 ? { ...step, text: `[${step.text.length} characters, already applied: see the DIFF]` } : step) } : ctx.previousOrder;
  return [
    'Below is the ORIGINAL BRIEF you were given, then the order you wrote from it, then why it is not approved. Write a corrected order.',
    '=== ORIGINAL BRIEF ===', ctx.planPrompt, '=== END OF ORIGINAL BRIEF ===',
    '=== YOUR PREVIOUS ORDER (JSON) ===', JSON.stringify(previousOrder, null, 2), '=== END OF PREVIOUS ORDER ===',
    '=== PROBLEMS ===', ...problems.map((problem) => '- ' + problem),
    '=== CURRENT CHANGES IN THE WORKTREE (diff with context; empty means nothing was written) ===',
    diff.slice(0, 60000) + (diff.length > 60000 ? '\n[diff cut]' : ''), '=== END OF DIFF ===',
    'Return a CHANGE ORDER: the same JSON format as in the brief (analysis, title, meta, steps, mustContain, forbiddenPaths, doneWhen). If the diff is empty, nothing was written: the steps must then apply to the ORIGINAL files exactly as in the brief (use the verified anchors from the brief). If the diff is not empty, the steps fix ONLY the problems against the CURRENT state of the files, and every anchor must occur exactly once in the current files: copy it from the diff context. If a problem says text is not allowed or not in the repo facts, REMOVE that text instead of rewording it. JSON only, no prose.',
  ].join('\n');
}

export async function runHybrid(d: HybridDeps, input: HybridInput): Promise<HybridResult> {
  const stages = { plans: 0, patches: 0, revisions: 0, executions: 0, reviews: 0, rounds: 0 };
  const orders: WorkOrder[] = [];
  const seenProblems: string[] = [];
  let escalated = false;
  let knownClaims: NonNullable<WorkOrder['claims']> = [];
  async function getOrder(ask: (prompt: string) => Promise<string>, firstPrompt: string): Promise<WorkOrder> {
    let problems: string[] = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      const prompt = firstPrompt + (attempt ? '\n\nYour previous order failed validation. Problems:\n- '
        + problems.join('\n- ') + '\nReturn the COMPLETE corrected order (JSON only).' : '');
      const reply = await ask(prompt);
      let order: WorkOrder;
      try { order = parseOrder(reply, { allowedPaths: input.allowedPaths, allowEmpty: input.allowEmpty?.(reply) }); }
      catch (e) { problems = [(e as Error).message]; continue; }
      d.stage?.('checking-order');
      problems = preflightOrder(order, d.root);
      if (!problems.length) {
        problems = (d.lintText?.(order.steps.map((s) => s.text ?? '').filter(Boolean)) ?? []).map((p) => 'plan text: ' + p);
        if (problems.length) {
          try { writeFileSync(join(process.cwd(), 'data', `plan-rejected-${Date.now()}.txt`), problems.join('\n') + '\n\n' + order.steps.map((s) => s.text ?? '').join('\n\n----\n\n')); } catch { /* debug aid only */ }
          if (d.patch) for (let attempt = 0; attempt < 2; attempt++) {
            stages.patches++;
            d.stage?.('planning', 'patching text');
            const reply = await d.patch(patchPrompt(order, problems, input.patchContext ?? ''));
            try { order = applyPatches(order, reply); } catch (e) { d.log(`patch not applied: ${(e as Error).message}`); continue; } // keep the lint problems: they are what the next try must fix
            problems = preflightOrder(order, d.root);
            if (!problems.length) problems = (d.lintText?.(order.steps.map((s) => s.text ?? '').filter(Boolean)) ?? []).map((p) => 'plan text: ' + p);
            if (!problems.length) break;
          }
          if (problems.length) continue;
        }
        const claims = new Map(knownClaims.map((item) => [item.claim, item]));
        for (const item of order.claims ?? []) claims.set(item.claim, item);
        knownClaims = [...claims.values()];
        if (knownClaims.length || order.claims !== undefined) order.claims = knownClaims;
        return order;
      }
    }
    throw new Error('plan rejected: ' + problems.join('; '));
  }
  const revise = (prompt: string): Promise<string> => {
    d.stage?.('revising', `round ${stages.rounds} of ${input.maxRounds ?? 3}`);
    stages.revisions++;
    return d.revise(prompt);
  };
  let order = await getOrder((prompt) => { stages.plans++; d.stage?.('planning', `attempt ${stages.plans}`); return d.plan(prompt); }, input.planPrompt);
  for (;;) {
    orders.push(order);
    if (!order.steps.length) return { orders, review: { ok: true, problems: [] }, stages };
    let problems: string[];
    if ((input.apply ?? 'code') === 'code') {
      d.stage?.('building', `round ${stages.rounds + 1}`);
      const applyProblems = applyOrder(order, d.root);
      stages.executions++;
      d.stage?.('checking');
      problems = applyProblems.map((p) => 'apply: ' + p);
      if (!problems.length && d.diff().trim() === '') {
        problems = ['apply: the order changed nothing in the files (the new text equals the old text, or the steps replace a range with itself). Write steps that really change the post.'];
        try { writeFileSync(join(process.cwd(), 'data', `order-nochange-${Date.now()}.json`), JSON.stringify(order, null, 2)); } catch { /* debug aid only */ }
      }
    } else {
      const expected = simulateOrder(order, d.root).files;
      const deviations = (): string[] => {
        const contents: string[] = [];
        for (const file of new Set(order.steps.map((step) => step.file))) {
          try {
            const path = join(d.root, file);
            if (existsSync(path)) contents.push(readFileSync(path, 'utf8'));
          } catch { /* Skip unreadable files. */ }
        }
        const present = d.addedText() + '\n' + contents.join('\n');
        return [...compareFiles(expected, d.root), ...verbatimCheck(order, present)];
      };
      const files = writeStepFiles(order, d.root);
      let r: CodexResult;
      d.stage?.('building', `round ${stages.rounds + 1}`);
      try { r = await d.execute(orderPrompt(order, input.rules, files)); }
      finally { clearStepFiles(d.root); }
      stages.executions++;
      if (r.limited) throw new HybridLimit(r.error ?? 'codex usage limit');
      d.stage?.('checking');
      problems = r.ok ? deviations() : ['executor: ' + (r.error ?? r.text)];
      if (problems.length && r.ok) {
        let r2: CodexResult;
        d.stage?.('building', 'fixing a deviation');
        try { r2 = await d.execute(fixPrompt(problems.join('\n'), [...new Set(order.steps.map((step) => step.file))], input.rules)); }
        finally { clearStepFiles(d.root); }
        stages.executions++;
        if (r2.limited) throw new HybridLimit(r2.error ?? 'codex usage limit');
        d.stage?.('checking');
        problems = r2.ok ? deviations() : ['executor could not fix it: ' + (r2.error ?? r2.text)];
      }
      if (!problems.length && d.diff().trim() === '') problems = ['executor: the order changed nothing in the files (the new text equals the old text, or the steps replace a range with itself). Write steps that really change the post.'];
    }
    if (!problems.length) {
      const other = d.lint?.() ?? [];
      if (!other.length) {
        const v = d.verify();
        if (v) other.push(v);
      }
      problems = other.map((p) => 'check: ' + p);
    }
    let changeRaw: string | undefined;
    const earlier = [...seenProblems];
    let dx = diagnose(problems, earlier);
    if (!problems.length) {
      d.stage?.('reviewing');
      let review = await d.review([...orders], d.reviewDiff?.() ?? d.diff(), [...seenProblems]);
      stages.reviews++;
      if (review.ok) return { orders, review, stages };
      for (const problem of review.problems) {
        const shortened = problem.slice(0, 300);
        if (!seenProblems.includes(shortened)) seenProblems.push(shortened);
      }
      if (seenProblems.length > 20) seenProblems.splice(0, seenProblems.length - 20);
      problems = review.problems.map((p) => 'reviewer: ' + p);
      dx = diagnose(problems, earlier);
      if (dx.kind === 'missing-context' && !escalated) {
        escalated = true;
        d.log('review missing context; retrying with wide diff');
        review = await d.review([...orders], d.diff(), [...seenProblems]);
        stages.reviews++;
        if (review.ok) return { orders, review, stages };
        problems = review.problems.map((p) => 'reviewer: ' + p);
        dx = diagnose(problems, earlier);
        for (const problem of review.problems) {
          const shortened = problem.slice(0, 300);
          if (!seenProblems.includes(shortened)) seenProblems.push(shortened);
        }
        if (seenProblems.length > 20) seenProblems.splice(0, seenProblems.length - 20);
      }
      changeRaw = review.changeOrder;
      if (dx.kind === 'repeat') throw new Error(rejectionMessage('stuck after ' + (stages.rounds + 1) + ' rounds', problems, dx));
    }
    stages.rounds++;
    if (stages.rounds >= (input.maxRounds ?? 3)) {
      throw new Error(rejectionMessage('not approved after ' + stages.rounds + ' rounds', problems, dx));
    }
    problems = [...problems, `diagnóstico (${dx.kind}): ${dx.action}`];
    if (changeRaw === undefined) changeRaw = await revise(revisePrompt(problems, d.diff(), { planPrompt: input.revisePrompt ?? input.planPrompt, previousOrder: order }));
    let first = true;
    order = await getOrder((prompt) => {
      if (first) { first = false; return Promise.resolve(changeRaw!); }
      return revise(prompt);
    }, revisePrompt(problems, d.diff(), { planPrompt: input.revisePrompt ?? input.planPrompt, previousOrder: order }));
  }
}
