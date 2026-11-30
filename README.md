# Rubik's Cube solver

A Kociemba two-phase solver in dependency-free JavaScript (Node 22, run as
`node main.ts`). No packages, no network, no clock reads: every search decision is
governed by deterministic node budgets, so repeated runs produce byte-identical
output.

## How it works

- **Representation.** Cubie model (corner/edge permutation + orientation) converted
  from the 54-letter facelet string (order U,R,F,D,L,B). Move tables for all 18
  half-turn-metric moves are built at startup, together with pruning tables:
  phase 1 uses (twist × slice) and (flip × slice); phase 2 uses (corner permutation ×
  slice permutation) and (UD-edge permutation × slice permutation). Startup table
  building takes about a second.
- **Phase 1** enumerates, level by level, every distinct state reachable into the
  subgroup G1 = ⟨U, D, R2, L2, F2, B2⟩ (orientations solved, slice edges in the
  slice), using coordinate-level search with cross-depth deduplication.
- **Phase 2** solves each G1 endpoint optimally with an A*-style threshold-jumping
  IDA* over the three phase-2 coordinates; endpoints are tried in order of the lower
  bound d1 + h2 and the best total solution wins.
- **Six decompositions per cube.** The same search runs on the cube, its inverse, and
  on the cube rotated so each of the three axes can serve as the U/D axis (× inverse),
  with solutions mapped back to the original colour scheme; the shortest result is
  kept. A fixed per-cube node budget (36M, split across the variants) is shared across all variants.

On the kit's practice set (scrambles of 16–18 moves, par = length − 2) this finds
16–20-move solutions (most cubes at scramble length + 2 or better), scoring
≈ 728k of 1M against the official two-phase baseline's ≈ 565k, in ≈ 24 s total
for the 10-cube set including table building — inside the 60 s limit with margin.
