// Rubik's Cube solver entry (make.fun "Build the best Rubik's Cube solver").
//
// Reads every instance under the input dir (default /input, override with
// MAKEFUN_INPUT_DIR), solves each cube with the two-phase solver in solver.mjs and
// writes <output>/<instance>/solution.txt (default /output, MAKEFUN_OUTPUT_DIR).
// Local run on the kit's practice set:
//   MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { initTables, solveFacelets, moveName } from './solver.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
// One deterministic node budget per cube. All search decisions are governed by node
// counts only — the program never reads the clock — so two runs on the same input
// write byte-identical output.
const NODE_BUDGET = 36_000_000;
initTables();
for (const id of readdirSync(I).sort()) {
  if (!statSync(join(I, id)).isDirectory() || !existsSync(join(I, id, 'cube.txt'))) continue;
  const s = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  let moves = solveFacelets(s, NODE_BUDGET);
  if (moves === null) moves = solveFacelets(s, NODE_BUDGET * 20); // unreachable in practice
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
}
