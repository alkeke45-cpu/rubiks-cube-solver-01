// Rubik's Cube solver: Herbert Kociemba's two-phase algorithm, written for
// make.fun's rubiks-cube-solver-01 (10 scrambled cubes, 60 s for the set,
// deterministic: every cutoff is a node count, never the clock).
//
// How it works, in one paragraph. A cube is kept as cubies: corner
// permutation + orientation (8 each) and edge permutation + orientation
// (12 each). Phase 1 drives the cube into the subgroup G1 (all cubies
// oriented, the four middle-slice edges in the slice) with an iterative
// deepening search over three coordinates (corner twist 2187, edge flip
// 2048, slice-edge positions 495), pruned by two tables that give the exact
// distance of the (twist, slice) and (flip, slice) projections. Phase 2
// finishes inside G1, where only U/D quarter turns and half turns are
// possible, over corner permutation (40320), the eight U/D edge permutation
// (40320) and the slice-edge permutation (24), pruned by two more tables.
// Every move table and pruning table is built at run time by breadth-first
// search from the solved cube, so the repository ships no tables at all.
// The search keeps the best solution found inside a fixed node budget per
// cube, so a longer search can only shorten the answer, never lengthen it.
//
// Move numbering: 18 moves, face * 3 + power; faces in the order U R F D L
// B, power 0 a quarter turn clockwise (as seen looking at the face), 1 a
// half turn, 2 a counter-clockwise quarter turn. Each move counts one in
// the half-turn metric. The facelet string is Kociemba's order, faces
// U R F D L B, nine facelets each read row by row as the face is seen from
// outside, U up for the side faces.

import { chmodSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const FACES = 'URFDLB';
export const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// The six face turns as cubie permutations and orientation changes. For a
// move m, the cubie now at position `to` came from position m.cp[to] (corners)
// or m.ep[to] (edges), and its orientation gained m.co[to] (mod 3) or
// m.eo[to] (mod 2). Corners are URF UFL ULB UBR DFR DLF DBL DRB; edges are
// UR UF UL UB DR DF DL DB FR FL BL BR.
export const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// A cube in cubie form. cp/co hold the corner at each corner position,
// ep/eo the edge at each edge position.
export function solvedCube() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}

export function cloneCube(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

// Applies one face turn (BASIC[face]) to the cube, in place.
export function turnFace(c, face) {
  const m = BASIC[face];
  const cp = new Array(8);
  const co = new Array(8);
  for (let to = 0; to < 8; to++) {
    cp[to] = c.cp[m.cp[to]];
    co[to] = (c.co[m.cp[to]] + m.co[to]) % 3;
  }
  const ep = new Array(12);
  const eo = new Array(12);
  for (let to = 0; to < 12; to++) {
    ep[to] = c.ep[m.ep[to]];
    eo[to] = (c.eo[m.ep[to]] + m.eo[to]) % 2;
  }
  c.cp = cp;
  c.co = co;
  c.ep = ep;
  c.eo = eo;
  return c;
}

// Applies move number m (face * 3 + power) to the cube, in place.
export function turnMove(c, m) {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) turnFace(c, face);
  return c;
}

export function applyMoves(c, moves) {
  for (const m of moves) turnMove(c, m);
  return c;
}

export function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// ---- facelets ------------------------------------------------------------
// Facelet numbers: face f occupies 9*f .. 9*f+8. Corner positions list the
// facelet on the U/D face first, then the other two clockwise; edge
// positions list the facelet on the U/D (or F/B for the slice edges) face
// first.
const fidx = (face, n) => 9 * FACES.indexOf(face) + n - 1;
export const CORNER_FACELET = [
  [fidx('U', 9), fidx('R', 1), fidx('F', 3)],
  [fidx('U', 7), fidx('F', 1), fidx('L', 3)],
  [fidx('U', 1), fidx('L', 1), fidx('B', 3)],
  [fidx('U', 3), fidx('B', 1), fidx('R', 3)],
  [fidx('D', 3), fidx('F', 9), fidx('R', 7)],
  [fidx('D', 1), fidx('L', 9), fidx('F', 7)],
  [fidx('D', 7), fidx('B', 9), fidx('L', 7)],
  [fidx('D', 9), fidx('R', 9), fidx('B', 7)],
];
export const EDGE_FACELET = [
  [fidx('U', 6), fidx('R', 2)],
  [fidx('U', 8), fidx('F', 2)],
  [fidx('U', 4), fidx('L', 2)],
  [fidx('U', 2), fidx('B', 2)],
  [fidx('D', 6), fidx('R', 8)],
  [fidx('D', 2), fidx('F', 8)],
  [fidx('D', 4), fidx('L', 8)],
  [fidx('D', 8), fidx('B', 8)],
  [fidx('F', 6), fidx('R', 4)],
  [fidx('F', 4), fidx('L', 6)],
  [fidx('B', 6), fidx('L', 4)],
  [fidx('B', 4), fidx('R', 6)],
];
export const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
export const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The facelet string of a cubie cube (the solved cube reads
// UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB).
export function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  }
  return out.join('');
}

// The cube a facelet string names, or null when no cube can have it.
export function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

// A move string (moves separated by white space) as move numbers, or null
// when a token is no move.
export function parseMoves(text) {
  const out = [];
  for (const tok of text.split(/\s+/)) {
    if (tok === '') continue;
    const m = /^([URFDLB])([2']?)$/.exec(tok);
    if (m === null) return null;
    out.push(FACES.indexOf(m[1]) * 3 + (m[2] === '' ? 0 : m[2] === '2' ? 1 : 2));
  }
  return out;
}

// ---- coordinates ---------------------------------------------------------
// A coordinate is a number that names one aspect of a cube and is closed
// under moves: knowing the coordinate and the move is enough to know the
// new coordinate. Every coordinate below names the solved cube 0, which is
// what the pruning tables' breadth-first search needs. The `set` functions
// below build a cube with a given coordinate value and everything else
// solved (or, where that is impossible, canonically completed: the untracked
// cubies in increasing order); `get` reads the coordinate back. A move
// table is built by setting every value, applying each move, and reading
// back, so the tables are correct whatever canonical completion `set` uses.

export const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

export function cnk(n, k) {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = 0; i < k; i++) s = (s * (n - i)) / (i + 1);
  return Math.round(s);
}

// Lehmer code: a permutation of 0..n-1 as one number, 0 .. n!-1.
export function permIndex(a) {
  const n = a.length;
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (a[j] < a[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}

export function permFromIndex(idx, n, out) {
  const pool = [];
  for (let i = 0; i < n; i++) pool.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const d = (idx / f) | 0;
    idx -= d * f;
    out[i] = pool.splice(d, 1)[0];
  }
  return out;
}

// Combinadic: sorted positions q[0] < ... < q[k-1] as one number.
export function combIndex(q) {
  let s = 0;
  for (let i = 0; i < q.length; i++) s += cnk(q[i], i + 1);
  return s;
}

export function combFromIndex(idx, k, n, out) {
  let rem = idx;
  for (let i = k - 1; i >= 0; i--) {
    let q = i;
    while (q + 1 < n && cnk(q + 1, i + 1) <= rem) q++;
    out[i] = q;
    rem -= cnk(q, i + 1);
  }
  return out;
}

// Corner twist: base-3 number of co[0..6]; co[7] follows from the twist
// sum being 0 mod 3. Range 0..2186.
export function twistGet(c) {
  let v = 0;
  for (let i = 0; i <= 6; i++) v = 3 * v + c.co[i];
  return v;
}

export function twistSet(c, v) {
  let parity = 0;
  for (let i = 6; i >= 0; i--) {
    c.co[i] = v % 3;
    v = (v / 3) | 0;
    parity += c.co[i];
  }
  c.co[7] = (3 - (parity % 3)) % 3;
  return c;
}

// Edge flip: base-2 number of eo[0..10]; eo[11] follows from the flip sum
// being 0 mod 2. Range 0..2047.
export function flipGet(c) {
  let v = 0;
  for (let i = 0; i <= 10; i++) v = 2 * v + c.eo[i];
  return v;
}

export function flipSet(c, v) {
  let parity = 0;
  for (let i = 10; i >= 0; i--) {
    c.eo[i] = v % 2;
    v = (v / 2) | 0;
    parity += c.eo[i];
  }
  c.eo[11] = (2 - (parity % 2)) % 2;
  return c;
}

// The four middle-slice edges (FR FL BL BR, edge numbers 8..11) as one
// number: slicePos * 24 + perm, where slicePos (0..494) names their four
// positions among the twelve slots (494 minus the combinadic index, so the
// solved positions 8,9,10,11 read 0) and perm (0..23) is their order.
// Range 0..11879.
export function frtoBrGet(c) {
  const q = [];
  const seq = [];
  for (let j = 0; j < 12; j++) {
    if (c.ep[j] >= 8) {
      q.push(j);
      seq.push(c.ep[j] - 8);
    }
  }
  return (494 - combIndex(q)) * 24 + permIndex(seq);
}

export function frtoBrSet(c, v) {
  const slicePos = (v / 24) | 0;
  const perm = v % 24;
  const q = combFromIndex(494 - slicePos, 4, 12, [0, 0, 0, 0]);
  const seq = permFromIndex(perm, 4, [0, 0, 0, 0]);
  const used = new Array(12).fill(false);
  for (let i = 0; i < 4; i++) {
    c.ep[q[i]] = seq[i] + 8;
    used[q[i]] = true;
  }
  // Canonical completion: the other eight edges in increasing order.
  let e = 0;
  for (let j = 0; j < 12; j++) {
    if (!used[j]) c.ep[j] = e++;
  }
  return c;
}

// The slice coordinate alone: the positions of the slice edges, 0..494.
// A move sends a set of positions to a set of positions, so the new slice
// depends only on the old slice, never on which slice edge sits where:
// the transition is read off the FRtoBR move table at perm 0.
export function sliceGet(c) {
  return (frtoBrGet(c) / 24) | 0;
}

// Corner permutation: the Lehmer code of cp[0..7]. Range 0..40319.
export function cornerPermGet(c) {
  return permIndex(c.cp);
}

export function cornerPermSet(c, v) {
  permFromIndex(v, 8, c.cp);
  return c;
}

// The eight U/D edges (numbers 0..7) as they sit in slots 0..7: only
// meaningful inside G1, where those slots hold exactly those edges.
// Range 0..40319.
export function udEdgePermGet(c) {
  return permIndex(c.ep.slice(0, 8));
}

export function udEdgePermSet(c, v) {
  permFromIndex(v, 8, c.ep);
  for (let j = 8; j < 12; j++) c.ep[j] = j;
  return c;
}

// The four slice edges as they sit in slots 8..11: only meaningful inside
// G1. Range 0..23.
export function sliceEdgePermGet(c) {
  return permIndex(c.ep.slice(8, 12).map((e) => e - 8));
}

export function sliceEdgePermSet(c, v) {
  const seq = permFromIndex(v, 4, [0, 0, 0, 0]);
  for (let j = 0; j < 4; j++) c.ep[8 + j] = seq[j] + 8;
  return c;
}

// ---- tables --------------------------------------------------------------
// All tables are built once at run time, deterministically, by exhaustive
// breadth-first search from the solved cube. Sizes:
//   twistMove 2187x18, flipMove 2048x18, frtoBrMove 11880x18 (phase 1)
//   cornerPermMove 40320x10, udEdgePermMove 40320x10, sliceEdgePermMove 24x10
//   (phase 2, its ten moves only)
//   sliceTwist 2187x495, sliceFlip 2048x495 (phase-1 pruning)
//   cornerSlicePrune 40320x24, edgeSlicePrune 40320x24 (phase-2 pruning)
// The pruning values are exact distances in the projected coordinates, so
// each is a lower bound on the true distance and the searches never prune a
// state that could still lead to a solution.

export const N_TWIST = 2187;
export const N_FLIP = 2048;
export const N_FRTOBR = 11880;
export const N_SLICE = 495;
export const N_CORN_PERM = 40320;
export const N_SLICE_PERM = 24;

// Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
export const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;
export { IN_MOVES2 };

// Moves allowed after a move of face `last` (6 = no previous move): never
// the same face twice running, and never the opposite face after its
// partner (U after D is kept, D after U is dropped) so no sequence is
// tried twice in two spellings.
function allowedMoves(moves, last) {
  const out = [];
  for (const m of moves) {
    const face = (m / 3) | 0;
    if (last === 6 || (face !== last && face !== last - 3)) out.push(m);
  }
  return out;
}

export const NEXT1 = Array.from({ length: 7 }, (_, last) => allowedMoves(Array.from({ length: 18 }, (_, m) => m), last));
export const NEXT2 = Array.from({ length: 7 }, (_, last) => allowedMoves(MOVES2, last));

export const T = { ready: false };

// Builds one move table: for every coordinate value, set it on a fresh
// cube and apply each move, reading the coordinate back.
function buildMoveTable(size, moves, setFn, getFn, applyFn) {
  const table = new Int32Array(size * moves.length);
  for (let i = 0; i < size; i++) {
    const base = solvedCube();
    setFn(base, i);
    for (let j = 0; j < moves.length; j++) {
      const cc = cloneCube(base);
      applyFn(cc, moves[j]);
      table[i * moves.length + j] = getFn(cc);
    }
  }
  return table;
}

// Breadth-first pruning table: table[start] = 0 and every other entry the
// fewest moves to reach it, 255 where unreachable (a projection no real
// cube reaches; the search only ever visits reachable ones). Stops when a
// whole depth adds nothing, so unreachable entries can never hang it.
function buildPruneTable(size, moves, nextFn) {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  let done = 1;
  for (let depth = 0; done < size; depth++) {
    let added = 0;
    for (let i = 0; i < size; i++) {
      if (table[i] !== depth) continue;
      for (let k = 0; k < moves.length; k++) {
        const j = nextFn(i, moves[k]);
        if (table[j] === 255) {
          table[j] = depth + 1;
          done++;
          added++;
        }
      }
    }
    if (added === 0) break;
  }
  return table;
}

const ALL18 = Array.from({ length: 18 }, (_, m) => m);

export function initTables() {
  if (T.ready) return T;
  T.twist = buildMoveTable(N_TWIST, ALL18, twistSet, twistGet, (c, m) => turnMove(c, m));
  T.flip = buildMoveTable(N_FLIP, ALL18, flipSet, flipGet, (c, m) => turnMove(c, m));
  T.frtoBr = buildMoveTable(N_FRTOBR, ALL18, frtoBrSet, frtoBrGet, (c, m) => turnMove(c, m));
  T.cornerPerm = buildMoveTable(N_CORN_PERM, MOVES2, cornerPermSet, cornerPermGet, (c, m) => turnMove(c, m));
  T.udEdgePerm = buildMoveTable(N_CORN_PERM, MOVES2, udEdgePermSet, udEdgePermGet, (c, m) => turnMove(c, m));
  T.sliceEdgePerm = buildMoveTable(N_SLICE_PERM, MOVES2, sliceEdgePermSet, sliceEdgePermGet, (c, m) => turnMove(c, m));
  // Phase-1 pruning: (twist, slice) and (flip, slice). The slice after a
  // move is read off the FRtoBR table at perm 0 (see sliceGet's note).
  T.sliceTwist = buildPruneTable(N_TWIST * N_SLICE, ALL18, (i, m) => {
    const slice = i % N_SLICE;
    const twist = (i / N_SLICE) | 0;
    return T.twist[twist * 18 + m] * N_SLICE + ((T.frtoBr[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceFlip = buildPruneTable(N_FLIP * N_SLICE, ALL18, (i, m) => {
    const slice = i % N_SLICE;
    const flip = (i / N_SLICE) | 0;
    return T.flip[flip * 18 + m] * N_SLICE + ((T.frtoBr[slice * 24 * 18 + m] / 24) | 0);
  });
  // Phase-2 pruning: (corner perm, slice perm) and (U/D edge perm, slice).
  T.cornerSlicePrune = buildPruneTable(N_CORN_PERM * N_SLICE_PERM, MOVES2, (i, m) => {
    const k = MOVES2.indexOf(m);
    const sp = i % N_SLICE_PERM;
    const cp = (i / N_SLICE_PERM) | 0;
    return T.cornerPerm[cp * 10 + k] * N_SLICE_PERM + T.sliceEdgePerm[sp * 10 + k];
  });
  T.edgeSlicePrune = buildPruneTable(N_CORN_PERM * N_SLICE_PERM, MOVES2, (i, m) => {
    const k = MOVES2.indexOf(m);
    const sp = i % N_SLICE_PERM;
    const ud = (i / N_SLICE_PERM) | 0;
    return T.udEdgePerm[ud * 10 + k] * N_SLICE_PERM + T.sliceEdgePerm[sp * 10 + k];
  });
  T.ready = true;
  return T;
}

// ---- search --------------------------------------------------------------
// Two nested depth-first searches, both cut off by node counts only, so two
// runs always write the same bytes. Moves are tried in face order at every
// node; the pruning tables do the cutting. The phase-1 search enumerates
// subgroup states by increasing depth and, for each, the phase-2 search
// tries completions from the shortest possible length upward, so the first
// solution found at a depth is the shortest for that state, and the search
// keeps only the shortest solution it has seen overall.

// Column of a move inside the phase-2 move tables (-1 outside phase 2).
const COL2 = new Int8Array(18).fill(-1);
for (let k = 0; k < MOVES2.length; k++) COL2[MOVES2[k]] = k;

const dist1 = (flip, twist, slice) =>
  Math.max(T.sliceFlip[flip * N_SLICE + slice], T.sliceTwist[twist * N_SLICE + slice]);
const dist2 = (cp, ud, sp) =>
  Math.max(T.cornerSlicePrune[cp * N_SLICE_PERM + sp], T.edgeSlicePrune[ud * N_SLICE_PERM + sp]);

// Search nodes allowed for one cube (first solution plus improvement).
const NODES_PER_CUBE = 25000000;

/**
 * The shortest solution of `cube` found within `maxLength` moves and
 * `nodes` search nodes. With `first` it stops at its first solution;
 * otherwise it keeps searching for shorter ones until the node budget is
 * spent. {moves, nodes}; moves is null when none fits maxLength.
 */
export function solve(cube, { maxLength = 22, nodes = NODES_PER_CUBE, first = false } = {}) {
  initTables();
  const cube0 = cloneCube(cube);
  const flip0 = flipGet(cube);
  const twist0 = twistGet(cube);
  const slice0 = sliceGet(cube);
  const path = new Int8Array(64);
  let best = null;
  let bestLen = maxLength + 1;
  let spent = 0;
  let stop = false;

  function phase2(depth, togo, cp, ud, sp, last) {
    if (++spent > nodes) {
      stop = true;
      return false;
    }
    if (togo === 0) return cp === 0 && ud === 0 && sp === 0;
    if (dist2(cp, ud, sp) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      const col = COL2[m];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, T.cornerPerm[cp * 10 + col], T.udEdgePerm[ud * 10 + col], T.sliceEdgePerm[sp * 10 + col], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    // Replay the phase-1 path on the cube to read the phase-2 coordinates.
    const c1 = cloneCube(cube0);
    for (let i = 0; i < d1; i++) turnMove(c1, path[i]);
    const cp = cornerPermGet(c1);
    const ud = udEdgePermGet(c1);
    const sp = sliceEdgePermGet(c1);
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(cp, ud, sp);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, cp, ud, sp, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (first) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, slice, last) {
    if (++spent > nodes) {
      stop = true;
      return;
    }
    if (togo === 0) {
      // A phase-1 sequence ending in a subgroup move is the same solution
      // with that move counted in phase 2 instead; skip the duplicate.
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, T.flip[flip * 18 + m], T.twist[twist * 18 + m], (T.frtoBr[slice * 24 * 18 + m] / 24) | 0, (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, nodes) };
}

// ---- driver --------------------------------------------------------------
function main() {
  process.umask(0o022);
  initTables();
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(I).sort()) {
    let moves = null;
    const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
    if (cube !== null) {
      const r = solve(cube, { maxLength: 22, nodes: NODES_PER_CUBE, first: false });
      moves = r.moves;
      if (moves === null) {
        // A longer cap as a safety net: a 24-move answer still scores.
        const r2 = solve(cube, { maxLength: 24, nodes: NODES_PER_CUBE, first: true });
        moves = r2.moves;
      }
    }
    const dir = join(O, id);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'solution.txt');
    writeFileSync(file, (moves ?? []).map(moveName).join(' ') + '\n');
    chmodSync(dir, 0o755);
    chmodSync(file, 0o644);
  }
}

const IS_MAIN = process.argv[1] ? process.argv[1].endsWith('main.ts') : false;
if (IS_MAIN) main();
