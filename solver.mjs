// Two-phase Rubik's Cube solver (Kociemba), written for rubiks-cube-solver-01.
//
// Design:
//  - Cubie model and move definitions follow the kit's generator/subject/cube.mjs
//    (itself ported from cubejs 1.3.2, MIT), so solutions replay exactly under the checker.
//  - Phase 1 brings the cube into G1 = <U,D,R2,L2,F2,B2> (orientations solved, slice
//    edges in the slice); phase 2 solves inside G1. Pruning tables are built by BFS
//    at startup: (twist,slice) and (flip,slice) for phase 1, (cornerPerm,slicePerm)
//    and (edgePerm,slicePerm) for phase 2.
//  - The driver enumerates phase-1 solutions in increasing length and, for each new
//    G1 endpoint, runs an optimal phase-2 IDA* under the remaining length budget,
//    keeping the shortest total. It also tries the inverse cube and two whole-cube
//    rotations (which change which axis phase 1/2 split on), all under one
//    deterministic node budget: no clock is ever read, so runs are byte-identical.

export const FACES = 'URFDLB';

// The six face turns as cubie permutations/orientation changes: exactly cube.mjs's BASIC
// (corners URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB = 0..7; edges UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR = 0..11).
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

// --- Cubie move tables for all 18 moves (move = face*3 + power; power 0 CW, 1 half, 2 CCW)
const MOVE_CP = [], MOVE_CO = [], MOVE_EP = [], MOVE_EO = [];
const INV_MOVE = new Int8Array(18);
for (let face = 0; face < 6; face++) {
  const b = BASIC[face];
  let cur = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
  for (let p = 0; p < 3; p++) {
    cur = multiply(cur, b);
    MOVE_CP.push(cur.cp); MOVE_CO.push(cur.co); MOVE_EP.push(cur.ep); MOVE_EO.push(cur.eo);
  }
}
for (let m = 0; m < 18; m++) INV_MOVE[m] = (m / 3 | 0) * 3 + [2, 1, 0][m % 3];

function multiply(a, b) {
  // a * b in cube.mjs's convention: (a after b?) -- matches Cube.cornerMultiply/edgeMultiply
  // where this.cornerMultiply(m) sets cp[to] = this.cp[m.cp[to]].
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) { const from = b.cp[to]; cp[to] = a.cp[from]; co[to] = (a.co[from] + b.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const from = b.ep[to]; ep[to] = a.ep[from]; eo[to] = (a.eo[from] + b.eo[to]) % 2; }
  return { cp, co, ep, eo };
}

// --- Facelet <-> cubie (same tables as cube.mjs) -------------------------------------
const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

export function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

export const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

export function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

function invertCube(c) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[c.cp[i]] = i; co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[c.ep[i]] = i; eo[c.ep[i]] = c.eo[i]; }
  return { cp, co, ep, eo };
}
function invertSeq(moves) {
  const out = new Array(moves.length);
  for (let i = 0; i < moves.length; i++) out[i] = INV_MOVE[moves[moves.length - 1 - i]];
  return out;
}

// --- Coordinates ----------------------------------------------------------------------
const Cnk = (n, k) => { if (k < 0 || n < k) return 0; let r = 1; for (let i = 0; i < k; i++) r = r * (n - i) / (i + 1); return r; };
function getTwist(co) { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + co[i]; return t; }
function getFlip(eo) { let t = 0; for (let i = 0; i < 11; i++) t = t * 2 + eo[i]; return t; }
function getSlice(ep) {
  let r = 0, k = 0;
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) { k++; r += Cnk(i, k); }
  return r;
}
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function permRank(p) {
  let r = 0;
  for (let i = 0; i < p.length - 1; i++) { let c = 0; for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) c++; r += c * FACT[p.length - 1 - i]; }
  return r;
}
function rankToPerm(rank, n, base = 0) {
  const p = new Array(n), avail = [];
  for (let i = 0; i < n; i++) avail.push(base + i);
  for (let i = 0; i < n; i++) { const f = FACT[n - 1 - i]; const idx = (rank / f) | 0; rank -= idx * f; p[i] = avail.splice(idx, 1)[0]; }
  return p;
}

// --- Tables ----------------------------------------------------------------------------
let twistMove, flipMove, sliceMove, cpMove2, epMove2, spMove2;
let pruneTS, pruneFS, pruneTF, pruneCS, pruneES;
const SLICE_SOLVED = 494;
const P2MOVES = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16]; // U,U2,U',R2,F2,D,D2,D',L2,B2

function repCube({ cp, co, ep, eo }) {
  return {
    cp: cp ?? [0, 1, 2, 3, 4, 5, 6, 7], co: co ?? [0, 0, 0, 0, 0, 0, 0, 0],
    ep: ep ?? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: eo ?? [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}
function twistRep(twist) {
  const co = new Array(8).fill(0); let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = twist % 3; sum += co[i]; twist = (twist / 3) | 0; }
  co[7] = (3 - (sum % 3)) % 3;
  return repCube({ co });
}
function flipRep(flip) {
  const eo = new Array(12).fill(0); let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = flip % 2; sum += eo[i]; flip = (flip / 2) | 0; }
  eo[11] = sum % 2;
  return repCube({ eo });
}
function sliceRep(slice) {
  // positions of slice edges from rank; other edges fill in order
  const pos = [];
  let r = slice;
  for (let k = 4; k >= 1; k--) { let n = 11; while (Cnk(n, k) > r) n--; pos.unshift(n); r -= Cnk(n, k); }
  const ep = new Array(12); let si = 8, ni = 0;
  const inSlice = new Set(pos);
  for (let i = 0; i < 12; i++) ep[i] = inSlice.has(i) ? si++ : ni++;
  return repCube({ ep });
}

function buildMoveTables() {
  twistMove = new Uint16Array(2187 * 18);
  for (let t = 0; t < 2187; t++) { const c = twistRep(t); for (let m = 0; m < 18; m++) twistMove[t * 18 + m] = getTwist(multiply(c, moveCubeOf(m)).co); }
  flipMove = new Uint16Array(2048 * 18);
  for (let t = 0; t < 2048; t++) { const c = flipRep(t); for (let m = 0; m < 18; m++) flipMove[t * 18 + m] = getFlip(multiply(c, moveCubeOf(m)).eo); }
  sliceMove = new Uint16Array(495 * 18);
  for (let t = 0; t < 495; t++) { const c = sliceRep(t); for (let m = 0; m < 18; m++) sliceMove[t * 18 + m] = getSlice(multiply(c, moveCubeOf(m)).ep); }
  cpMove2 = new Uint16Array(40320 * 10);
  for (let t = 0; t < 40320; t++) { const c = repCube({ cp: rankToPerm(t, 8) }); P2MOVES.forEach((m, i) => { cpMove2[t * 10 + i] = permRank(multiply(c, moveCubeOf(m)).cp); }); }
  epMove2 = new Uint16Array(40320 * 10);
  for (let t = 0; t < 40320; t++) { const c = repCube({ ep: [...rankToPerm(t, 8), 8, 9, 10, 11] }); P2MOVES.forEach((m, i) => { epMove2[t * 10 + i] = permRank(multiply(c, moveCubeOf(m)).ep.slice(0, 8)); }); }
  spMove2 = new Uint8Array(24 * 10);
  for (let t = 0; t < 24; t++) { const c = repCube({ ep: [0, 1, 2, 3, 4, 5, 6, 7, ...rankToPerm(t, 4, 8)] }); P2MOVES.forEach((m, i) => { spMove2[t * 10 + i] = permRank(multiply(c, moveCubeOf(m)).ep.slice(8).map((x) => x - 8)); }); }
}
const _moveCubes = [];
function moveCubeOf(m) {
  if (!_moveCubes[m]) _moveCubes[m] = { cp: MOVE_CP[m], co: MOVE_CO[m], ep: MOVE_EP[m], eo: MOVE_EO[m] };
  return _moveCubes[m];
}

function bfsPrune(size, start, transitions) {
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  dist[start] = 0; queue[tail++] = start;
  while (head < tail) {
    const cur = queue[head++];
    const d = dist[cur] + 1;
    transitions(cur, (nxt) => { if (dist[nxt] === 255) { dist[nxt] = d; queue[tail++] = nxt; } });
  }
  return dist;
}
function buildPruneTables() {
  pruneTS = bfsPrune(2187 * 495, SLICE_SOLVED, (cur, emit) => {
    const tw = (cur / 495) | 0, sl = cur % 495;
    for (let m = 0; m < 18; m++) emit(twistMove[tw * 18 + m] * 495 + sliceMove[sl * 18 + m]);
  });
  pruneFS = bfsPrune(2048 * 495, SLICE_SOLVED, (cur, emit) => {
    const fl = (cur / 495) | 0, sl = cur % 495;
    for (let m = 0; m < 18; m++) emit(flipMove[fl * 18 + m] * 495 + sliceMove[sl * 18 + m]);
  });
  pruneTF = bfsPrune(2187 * 2048, 0, (cur, emit) => {
    const tw = (cur / 2048) | 0, fl = cur % 2048;
    for (let m = 0; m < 18; m++) emit(twistMove[tw * 18 + m] * 2048 + flipMove[fl * 18 + m]);
  });
  pruneCS = bfsPrune(40320 * 24, 0, (cur, emit) => {
    const cp = (cur / 24) | 0, sp = cur % 24;
    for (let i = 0; i < 10; i++) emit(cpMove2[cp * 10 + i] * 24 + spMove2[sp * 10 + i]);
  });
  pruneES = bfsPrune(40320 * 24, 0, (cur, emit) => {
    const ep = (cur / 24) | 0, sp = cur % 24;
    for (let i = 0; i < 10; i++) emit(epMove2[ep * 10 + i] * 24 + spMove2[sp * 10 + i]);
  });
}

let tablesReady = false;
export function initTables() {
  if (tablesReady) return;
  buildMoveTables();
  buildPruneTables();
  tablesReady = true;
}

// --- Search ------------------------------------------------------------------------------
const h1 = (tw, fl, sl) => Math.max(pruneTS[tw * 495 + sl], pruneFS[fl * 495 + sl], pruneTF[tw * 2048 + fl]);
const h2 = (cp, ep, sp) => Math.max(pruneCS[cp * 24 + sp], pruneES[ep * 24 + sp]);

// Phase-2 IDA* with threshold jumping: shortest solution for a G1 cube (coords) with
// length <= limit, or -1. On success pathOut receives the phase-2 moves.
function phase2Search(cp0, ep0, sp0, limit, ctr, pathOut) {
  let bound = h2(cp0, ep0, sp0);
  const path = [];
  let next = Infinity;
  while (bound <= limit) {
    next = Infinity;
    if (dfs(cp0, ep0, sp0, 0, bound, -1)) { pathOut.push(...path); return path.length; }
    if (next === Infinity || ctr.n > ctr.budget) return -1;
    bound = next;
  }
  return -1;
  function dfs(cp, ep, sp, d, bound, lastFace) {
    ctr.n++;
    if (ctr.n > ctr.budget) return false;
    const h = h2(cp, ep, sp);
    const f = d + h;
    if (f > bound) { if (f < next) next = f; return false; }
    if (h === 0) return true; // in G1 coords, h==0 iff cp==0, ep==0, sp==0 (BFS tables)
    for (let i = 0; i < 10; i++) {
      const m = P2MOVES[i], face = (m / 3) | 0;
      if (face === lastFace) continue;
      if (lastFace !== -1 && ((face + 3) % 6) === lastFace && face < lastFace) continue;
      path.push(m);
      if (dfs(cpMove2[cp * 10 + i], epMove2[ep * 10 + i], spMove2[sp * 10 + i], d + 1, bound, face)) return true;
      path.pop();
      if (ctr.n > ctr.budget) return false;
    }
    return false;
  }
}

function phase2Coords(cube) {
  return {
    cp: permRank(cube.cp),
    ep: permRank(cube.ep.slice(0, 8)),
    sp: permRank(cube.ep.slice(8).map((x) => x - 8)),
  };
}

// Collect the distinct G1 endpoints of phase-1 sequences of exactly length d1 that are
// not already in `seen` (key -> shortest d1 recorded). Coordinate-only DFS (fast); an
// endpoint's cubie state is recovered by replaying its path once.
function collectEndpoints(cube, d1, ctr, seen) {
  const out = [];
  const tw0 = getTwist(cube.co), fl0 = getFlip(cube.eo), sl0 = getSlice(cube.ep);
  const path = [];
  dfs(tw0, fl0, sl0, 0, -1);
  return out;
  function dfs(tw, fl, sl, d, lastFace) {
    ctr.n++;
    if (ctr.n > ctr.budget) return;
    const rem = d1 - d;
    const h = h1(tw, fl, sl);
    if (h > rem) return;
    if (rem === 0) {
      if (h !== 0) return;
      const c = { cp: cube.cp.slice(), co: cube.co.slice(), ep: cube.ep.slice(), eo: cube.eo.slice() };
      for (const m of path) {
        const r = multiply(c, moveCubeOf(m));
        c.cp = r.cp; c.co = r.co; c.ep = r.ep; c.eo = r.eo;
      }
      const { cp, ep, sp } = phase2Coords(c);
      const key = (cp * 40320 + ep) * 24 + sp;
      if (seen.has(key)) return;
      seen.set(key, d1);
      out.push({ d1, cp, ep, sp, path: path.slice(), lb: d1 + h2(cp, ep, sp) });
      return;
    }
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (face === lastFace) continue;
      if (lastFace !== -1 && ((face + 3) % 6) === lastFace && face < lastFace) continue;
      path.push(m);
      dfs(twistMove[tw * 18 + m], flipMove[fl * 18 + m], sliceMove[sl * 18 + m], d + 1, face);
      path.pop();
      if (ctr.n > ctr.budget) return;
    }
  }
}

// Solve one variant cube under the shared counter: sweep phase-1 depths upward; at
// each depth, run optimal phase-2 searches for the new endpoints in order of
// (phase-1 length + phase-2 lower bound); keep the shortest total within maxTotal.
function solveVariant(cube, ctr, maxTotal, stopAfterFirst = false) {
  let best = null;
  let bestLen = maxTotal + 1;
  const seen = new Map();
  const lb1 = h1(getTwist(cube.co), getFlip(cube.eo), getSlice(cube.ep));
  // Deep phase-1 levels are the expensive ones; once the incumbent is short, a deep
  // level can only win via an unusually short phase 2, so cap the sweep depth.
  const d1max = bestLen <= 17 ? 11 : 12;
  for (let d1 = lb1; d1 <= d1max && d1 < bestLen; d1++) {
    if (ctr.n > ctr.budget) break;
    const list = collectEndpoints(cube, d1, ctr, seen);
    list.sort((a, b) => a.lb - b.lb);
    for (const e of list) {
      if (ctr.n > ctr.budget) break;
      if (e.lb >= bestLen) break;
      const p2 = [];
      const got = phase2Search(e.cp, e.ep, e.sp, bestLen - 1 - e.d1, ctr, p2);
      if (got >= 0 && e.d1 + got < bestLen) {
        bestLen = e.d1 + got;
        best = [...e.path, ...p2];
        if (stopAfterFirst || bestLen <= 14) return best;
      }
    }
  }
  return best;
}

// First-solution fallback: guarantees an answer (two-phase, first fit within 22).
function solveFirst(cube) {
  // Own modest budget: this pass only needs a first complete solution; the variant
  // sweep below (sharing the caller's budget) does the improving.
  const ctr = { n: 0, budget: 5_000_000 };
  return solveVariant(cube, ctr, 22, true);
}

// Whole-cube rotations (see rotations.mjs): rotate positions, then rename colours so
// the centres read U,R,F,D,L,B again -- the rotated cube as an ordinary facelet string.
import { ROTX_PERM, ROTZ_PERM, ROTX_FACE, ROTZ_FACE, ROTX_FACE_INV, ROTZ_FACE_INV } from './rotations.mjs';
function rotateRecolor(s, perm, face) {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[perm[i]] = FACES[face[FACES.indexOf(s[i])]];
  return out.join('');
}
function mapFaces(moves, faceMap) {
  return moves.map((m) => faceMap[(m / 3) | 0] * 3 + (m % 3));
}

// Solve a facelet string; budget is a node budget shared across variants.
export function solveFacelets(s, nodeBudget) {
  const cube = fromFacelets(s);
  if (cube === null) return null;
  if (cube.cp.every((v, i) => v === i) && cube.ep.every((v, i) => v === i) &&
      cube.co.every((v) => v === 0) && cube.eo.every((v) => v === 0)) return [];
  const ctr = { n: 0, budget: nodeBudget };
  let best = solveFirst(cube);
  let bestLen = best ? best.length : Infinity;
  if (bestLen <= 14) return best;
  const variants = [
    { str: s, back: null, inv: false },
    { str: s, back: null, inv: true },
    { str: rotateRecolor(s, ROTX_PERM, ROTX_FACE), back: ROTX_FACE_INV, inv: false },
    { str: rotateRecolor(s, ROTX_PERM, ROTX_FACE), back: ROTX_FACE_INV, inv: true },
    { str: rotateRecolor(s, ROTZ_PERM, ROTZ_FACE), back: ROTZ_FACE_INV, inv: false },
    { str: rotateRecolor(s, ROTZ_PERM, ROTZ_FACE), back: ROTZ_FACE_INV, inv: true },
  ];
  const perVariant = Math.max(10_000_000, (nodeBudget / 6) | 0);
  for (const v of variants) {
    if (ctr.n > ctr.budget || bestLen <= 14) break;
    let c = fromFacelets(v.str);
    if (c === null) continue;
    if (v.inv) c = invertCube(c);
    const vctr = { n: 0, budget: Math.min(perVariant, ctr.budget - ctr.n) };
    const sol = solveVariant(c, vctr, Math.min(bestLen - 1, 22));
    ctr.n += vctr.n;
    if (sol) {
      let out = v.inv ? invertSeq(sol) : sol;
      if (v.back) out = mapFaces(out, v.back);
      if (out.length < bestLen) { best = out; bestLen = out.length; }
    }
  }
  return best;
}

// Test hook: solve one transformed variant only, mapping back with the given face map.
export function _solveTransformed(s, perm, face, inv, backMap, budget) {
  initTables();
  const str = perm ? rotateRecolor(s, perm, face) : s;
  let c = fromFacelets(str);
  if (c === null) return null;
  if (inv) c = invertCube(c);
  const ctr = { n: 0, budget };
  const sol = solveVariant(c, ctr, 22) ?? solveFirst(c);
  if (!sol) return null;
  let out = inv ? invertSeq(sol) : sol;
  if (backMap) out = mapFaces(out, backMap);
  return out;
}

// Temporary debug exports (removed before packaging).

// --- Full-cube IDA* with the 3-axis phase-1 heuristic -----------------------------------
// h(state) = max over the three axis frames of the phase-1 distance in that frame; each
// frame distance lower-bounds the true distance, so the max is admissible. A real move
// with face f acts on frame X as the move with face FRAME_FACE[X][f] (conjugation).
const FRAME_FACE = [[0, 1, 2, 3, 4, 5], ROTX_FACE, ROTZ_FACE];
function frameCoords(cube) {
  const s = toFacelets(cube);
  const frames = [];
  const variants = [cube, fromFacelets(rotateRecolor(s, ROTX_PERM, ROTX_FACE)), fromFacelets(rotateRecolor(s, ROTZ_PERM, ROTZ_FACE))];
  for (const c of variants) frames.push([getTwist(c.co), getFlip(c.eo), getSlice(c.ep)]);
  return frames;
}
export function coordsOf(cube) { return frameCoords(cube); }
export function h3(frames) {
  let h = 0;
  for (let fr = 0; fr < 3; fr++) {
    const [tw, fl, sl] = frames[fr];
    const a = pruneTS[tw * 495 + sl], b = pruneFS[fl * 495 + sl], c2 = pruneTF[tw * 2048 + fl];
    if (c2 > h) h = c2;
    if (a > h) h = a;
    if (b > h) h = b;
  }
  return h;
}

// IDA* for a solution of length <= maxLen; iterative deepening from h(root), so a
// solution found is optimal. Returns the move array or null (also on budget exhaustion).
export function idaSolve(cube, maxLen, ctr) {
  const frames = frameCoords(cube);
  const h0 = h3(frames);
  const cp = cube.cp.slice(), co = cube.co.slice(), ep = cube.ep.slice(), eo = cube.eo.slice();
  const tw = [frames[0][0], frames[1][0], frames[2][0]];
  const fl = [frames[0][1], frames[1][1], frames[2][1]];
  const sl = [frames[0][2], frames[1][2], frames[2][2]];
  const path = [];
  const isSolved = () => {
    for (let i = 0; i < 8; i++) if (cp[i] !== i || co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (ep[i] !== i || eo[i] !== 0) return false;
    return true;
  };
  if (isSolved()) return [];
  for (let target = h0; target <= maxLen; target++) {
    if (dfs(0, target, -1)) return path.slice();
    if (ctr.n > ctr.budget) return null;
  }
  return null;
  function dfs(d, target, lastFace) {
    ctr.n++;
    if (ctr.n > ctr.budget) return false;
    let h = 0;
    for (let fr = 0; fr < 3; fr++) {
      const a = pruneTS[tw[fr] * 495 + sl[fr]], b = pruneFS[fl[fr] * 495 + sl[fr]], c2 = pruneTF[tw[fr] * 2048 + fl[fr]];
      if (c2 > h) h = c2;
      if (a > h) h = a;
      if (b > h) h = b;
    }
    if (d + h > target) return false;
    if (h === 0 && isSolved()) return true;
    if (d === target) return false;
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (face === lastFace) continue;
      if (lastFace !== -1 && ((face + 3) % 6) === lastFace && face < lastFace) continue;
      const mcp = MOVE_CP[m], mco = MOVE_CO[m], mep = MOVE_EP[m], meo = MOVE_EO[m];
      const ocp = cp.slice(), oco = co.slice(), oep = ep.slice(), oeo = eo.slice();
      for (let to = 0; to < 8; to++) { const fr2 = mcp[to]; cp[to] = ocp[fr2]; co[to] = (oco[fr2] + mco[to]) % 3; }
      for (let to = 0; to < 12; to++) { const fr2 = mep[to]; ep[to] = oep[fr2]; eo[to] = (oeo[fr2] + meo[to]) % 2; }
      const otw = tw.slice(), ofl = fl.slice(), osl = sl.slice();
      for (let fr = 0; fr < 3; fr++) {
        const fm = FRAME_FACE[fr][face] * 3 + (m % 3);
        tw[fr] = twistMove[tw[fr] * 18 + fm];
        fl[fr] = flipMove[fl[fr] * 18 + fm];
        sl[fr] = sliceMove[sl[fr] * 18 + fm];
      }
      path.push(m);
      if (dfs(d + 1, target, face)) return true;
      path.pop();
      for (let i = 0; i < 8; i++) { cp[i] = ocp[i]; co[i] = oco[i]; }
      for (let i = 0; i < 12; i++) { ep[i] = oep[i]; eo[i] = oeo[i]; }
      for (let fr = 0; fr < 3; fr++) { tw[fr] = otw[fr]; fl[fr] = ofl[fr]; sl[fr] = osl[fr]; }
      if (ctr.n > ctr.budget) return false;
    }
    return false;
  }
}
