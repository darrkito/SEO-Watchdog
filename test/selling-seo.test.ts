import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sellingSeoViolation } from '../src/agents/agents.ts';
import { directorPrompt } from '../src/agents/director.ts';
import type { Site } from '../src/db.ts';

const check = (before: string, after: string, locked: string[] = []) => sellingSeoViolation('file', before, after, locked);

test('allows wording changes to SEO title, description and FAQ text', () => {
  assert.equal(check('title: "Baños portátiles en remolque en Guadalajara | Luvory"', 'title: "Renta de baños portátiles en remolque | Luvory"'), null);
  assert.equal(check('"description": "a"', '"description": "b"'), null);
  assert.equal(check('"q": "x", "a": "y"', '"q": "new question", "a": "new answer"'), null);
});

test('protects other fields, numbers, model names and FAQ structure', () => {
  assert.notEqual(check('capacity: "Hasta 150 personas"', 'capacity: "Hasta 180 personas"'), null);
  assert.notEqual(check('a: "El Royal cubre hasta 100-150 personas"', 'a: "El Royal cubre hasta 100-200 personas"'), null);
  assert.equal(check('a: "El Royal cubre hasta 100-150 personas"', 'a: "Hasta 100-150 personas con el Royal"'), null);
  assert.notEqual(check('a: "El Royal es ideal"', 'a: "El Elite es ideal"', ['Royal', 'Elite']), null);
  assert.notEqual(check('"description": "Renta de remolques"', '"description": "Renta de remolques desde $5,000"'), null);
  assert.notEqual(check('title: "Remolque Royal"', 'title: "Remolque Royal VIP"'), null);
  assert.notEqual(check('title: "X | Luvory"', 'title: "X"'), null);
  assert.notEqual(check('{ q: "x", a: "y" },\n', '{ q: "x", a: "y" },\n{ q: "n", a: "m" },\n'), null);
});

test('allows reordering and dropping figures and model names', () => {
  const before = '"description": "Royal, Elite y Prestige. De 4 a 10+ tazas."';
  const locked = ['Royal', 'Elite', 'Prestige'];
  assert.equal(check(before, '"description": "De 4 a 10+ tazas: Royal, Elite y Prestige."', locked), null);
  assert.equal(check(before, '"description": "Remolques Royal y Elite para tu evento."', locked), null);
});

test('identifies added figures and model names in the affected value', () => {
  assert.match(check('a: "Royal hasta 150 personas"', 'a: "Royal hasta 180 personas"')!, /180/);
  assert.match(check('a: "El Royal es ideal"', 'a: "El Royal o el Elite son ideales"', ['Royal', 'Elite'])!, /elite/);
  assert.match(check('q: "150 personas", a: "150 personas"', 'q: "150 personas", a: "150 y 150 personas"')!, /adds 150/);
  assert.match(check('q: "150 personas", a: "Sin límite"', 'q: "150 personas", a: "Hasta 150 personas"')!, /the a .*adds 150/);
});

test('director prompt includes owner authorization for configured selling paths', () => {
  const site = { url: 'https://luvory.com.mx' } as Site;
  const approval = { kind: 'fix', title: 'Fix', payload_json: '{}', diff: 'diff --git a/src/data/destinations.ts b/src/data/destinations.ts' };
  assert.match(directorPrompt(site, approval, '', [], undefined, ['src/data/destinations.ts']), /AUTORIZACIÓN DEL DUEÑO \(2026-12-20\)/);
  assert.doesNotMatch(directorPrompt(site, approval, ''), /AUTORIZACIÓN DEL DUEÑO \(2026-12-20\)/);
});

test('keys that only end in a, q, description or title stay locked', () => {
  assert.notEqual(sellingSeoViolation('f', 'area: "Hasta 150 personas"', 'area: "Hasta 900 personas"'), null);
  assert.notEqual(sellingSeoViolation('f', 'subtitle: "Algo | Luvory"', 'subtitle: "Otro | Luvory"'), null);
});
