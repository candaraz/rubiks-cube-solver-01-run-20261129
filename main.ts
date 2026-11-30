import * as fs from "node:fs";

// Original two-phase (Kociemba) Rubik's Cube solver.
// Deterministic: no clock, no randomness, no network, no environment.
// Reads /input/<id>/cube.txt (54 facelets, Kociemba order U,R,F,D,L,B),
// writes /output/<id>/solution.txt (space-separated moves, half-turn metric).

const MOVE_NAMES = ["U","U2","U'","R","R2","R'","F","F2","F'","D","D2","D'","L","L2","L'","B","B2","B'"];
const P2_MOVES = [0,1,2,4,7,9,10,11,13,16]; // U,U2,U',R2,F2,D,D2,D',L2,B2
const FACT = [1,1,2,6,24,120,720,5040,40320];
function binom(n, k) {
  if (k < 0 || k > n || n < 0) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return Math.round(r);
}
function rankPerm(a) {
  const n = a.length; let r = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (a[j] < a[i]) c++;
    r += c * FACT[n - 1 - i];
  }
  return r;
}
function unrankPerm(r, n) {
  const rem = []; for (let i = 0; i < n; i++) rem.push(i);
  const a = [];
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const idx = Math.floor(r / f); r %= f;
    a.push(rem.splice(idx, 1)[0]);
  }
  return a;
}
function sliceRank(pos) { // pos sorted ascending, 4 positions of slice edges; rank reversed so solved {8,9,10,11} -> 0
  const q = [11 - pos[3], 11 - pos[2], 11 - pos[1], 11 - pos[0]];
  return binom(q[0], 1) + binom(q[1], 2) + binom(q[2], 3) + binom(q[3], 4);
}
function sliceUnrank(r) {
  const q = [0, 0, 0, 0]; let rem = r;
  for (let i = 3; i >= 0; i--) {
    let chosen = i;
    for (let cand = i + 1; cand < 12; cand++) {
      if (binom(cand, i + 1) <= rem) chosen = cand; else break;
    }
    q[i] = chosen; rem -= binom(chosen, i + 1);
  }
  return [11 - q[3], 11 - q[2], 11 - q[1], 11 - q[0]];
}

// ---- 3D geometry: corners (x=R+, y=U+, z=F+) and edges ----
const CORNER_POS = [[1,1,1],[-1,1,1],[-1,1,-1],[1,1,-1],[1,-1,1],[-1,-1,1],[-1,-1,-1],[1,-1,-1]];
const EDGE_POS = [[1,1,0],[0,1,1],[-1,1,0],[0,1,-1],[1,-1,0],[0,-1,1],[-1,-1,0],[0,-1,-1],[1,0,1],[-1,0,1],[-1,0,-1],[1,0,-1]];
// Corner facelets in cyclic order (kit's cube.mjs): twist = index of the U/D sticker.
// NOTE: the D-corner rows are [D,F,R] / [D,L,F] / [D,B,L] / [D,R,B], NOT [D,R,F] etc.
const CORNER_FACELET = [[8,9,20],[6,18,38],[0,36,47],[2,45,11],[29,26,15],[27,44,24],[33,53,42],[35,17,51]];
const CORNER_COLORS = [["U","R","F"],["U","F","L"],["U","L","B"],["U","B","R"],["D","F","R"],["D","L","F"],["D","B","L"],["D","R","B"]];
// axis (0=x,1=y,2=z) of each corner facelet, and axis -> twist index per corner
const CORNER_FACELET_AXIS = CORNER_FACELET.map((fl) => fl.map((idx) => { const f = Math.floor(idx / 9); return (f === 0 || f === 3) ? 1 : (f === 1 || f === 4) ? 0 : 2; }));
const CORNER_AXIS_TO_TWIST = CORNER_FACELET_AXIS.map((axes) => { const m = [0, 0, 0]; axes.forEach((ax, j) => { m[ax] = j; }); return m; });
function posIndex(list, x, y, z) {
  for (let i = 0; i < list.length; i++) if (list[i][0]===x && list[i][1]===y && list[i][2]===z) return i;
  return -1;
}
function baseRot(face, v) { // clockwise (viewed from outside that face), power 1
  const x=v[0], y=v[1], z=v[2];
  if (face===0) return [-z, y, x];      // U: Ry(-90), clockwise seen from above
  if (face===1) return [x, z, -y];      // R: Rx(-90), clockwise seen from the right
  if (face===2) return [y, -x, z];      // F: Rz(-90), clockwise seen from the front
  if (face===3) return [z, y, -x];      // D: Ry(+90), clockwise seen from below
  if (face===4) return [x, -z, y];      // L: Rx(+90), clockwise seen from the left
  return [-y, x, z];                    // B: Rz(+90), clockwise seen from the back
}
function inLayer(face, v) {
  if (face===0) return v[1]===1;
  if (face===1) return v[0]===1;
  if (face===2) return v[2]===1;
  if (face===3) return v[1]===-1;
  if (face===4) return v[0]===-1;
  return v[2]===-1;
}
function rotVec(face, power, v) {
  let r = [v[0], v[1], v[2]];
  for (let i = 0; i < power; i++) r = baseRot(face, r);
  return r;
}
function axisOf(v) { if (v[0]!==0) return 0; if (v[1]!==0) return 1; return 2; } // 0=x,1=y,2=z

// Move data, generated from geometry (not copied from any solver).
// cornerSrc[m][dest] = source corner; edgeSrc likewise.
// coTrans[m][src][twistIn] = twistOut; eoTrans[m][src][flipIn] = flipOut.
// Twist: 0 = U/D sticker on U/D face, 1 = on R/L face, 2 = on F/B face.
// Flip: 0 = distinguished sticker on the position's reference face
// (U/D for UD positions, F/B for middle positions), 1 = on the other face.
const cornerSrc = []; const edgeSrc = []; const coTrans = []; const eoTrans = [];
for (let m = 0; m < 18; m++) {
  const face = Math.floor(m / 3), power = (m % 3) + 1;
  const cs = new Array(8).fill(0); const es = new Array(12).fill(0);
  const ct = []; const et = [];
  for (let s = 0; s < 8; s++) {
    const p = CORNER_POS[s];
    const q = inLayer(face, p) ? rotVec(face, power, p) : p;
    const d = posIndex(CORNER_POS, q[0], q[1], q[2]);
    cs[d] = s;
    const row = [0,0,0];
    for (let t = 0; t < 3; t++) {
      // A corner with twist t has its U/D sticker on facelet t (cyclic order);
      // track that sticker's direction through the move, then read the twist
      // off the DESTINATION corner's facelet order. (Mapping twist to the
      // global axis directly is wrong: a U turn permutes axes x<->z but must
      // leave twists unchanged.)
      const ax = CORNER_FACELET_AXIS[s][t];
      let n;
      if (ax === 1) n = [0, p[1], 0]; else if (ax === 0) n = [p[0], 0, 0]; else n = [0, 0, p[2]];
      const n2 = inLayer(face, p) ? rotVec(face, power, n) : n;
      row[t] = CORNER_AXIS_TO_TWIST[d][axisOf(n2)];
    }
    ct.push(row);
  }
  for (let s = 0; s < 12; s++) {
    const p = EDGE_POS[s];
    const q = inLayer(face, p) ? rotVec(face, power, p) : p;
    const d = posIndex(EDGE_POS, q[0], q[1], q[2]);
    es[d] = s;
    const refAx = p[1]!==0 ? 1 : 2; // y for UD positions, z for middle
    const otherAx = p[0]!==0 ? 0 : 2; // the non-reference face axis of this position
    const row = [0,0];
    for (let f = 0; f < 2; f++) {
      let n;
      if (f===0) n = refAx===1 ? [0, p[1], 0] : [0, 0, p[2]];
      else n = otherAx===0 ? [p[0], 0, 0] : [0, 0, p[2]];
      const n2 = inLayer(face, p) ? rotVec(face, power, n) : n;
      const ax = axisOf(n2);
      const dpos = q;
      const refDest = dpos[1]!==0 ? 1 : 2;
      row[f] = ax===refDest ? 0 : 1;
    }
    et.push(row);
  }
  cornerSrc.push(cs); edgeSrc.push(es); coTrans.push(ct); eoTrans.push(et);
}

// ---- Coordinate move tables ----
const twistMove = new Uint16Array(2187 * 18);
for (let c = 0; c < 2187; c++) {
  const tw = [0,0,0,0,0,0,0,0];
  let s = 0;
  for (let i = 0; i < 7; i++) { tw[i] = Math.floor(c / FACT3(i)) % 3; s += tw[i]; }
  tw[7] = (3 - (s % 3)) % 3;
  for (let m = 0; m < 18; m++) {
    let nc = 0;
    for (let d = 0; d < 7; d++) {
      const src = cornerSrc[m][d];
      const nt = coTrans[m][src][tw[src]];
      nc += nt * FACT3(d);
    }
    twistMove[c * 18 + m] = nc;
  }
}
function FACT3(i) { let r = 1; for (let k = 0; k < i; k++) r *= 3; return r; }
const flipMove = new Uint16Array(2048 * 18);
for (let c = 0; c < 2048; c++) {
  const fl = [0,0,0,0,0,0,0,0,0,0,0,0];
  let s = 0;
  for (let i = 0; i < 11; i++) { fl[i] = (c >> i) & 1; s += fl[i]; }
  fl[11] = s % 2;
  for (let m = 0; m < 18; m++) {
    let nc = 0;
    for (let d = 0; d < 11; d++) {
      const src = edgeSrc[m][d];
      const nf = eoTrans[m][src][fl[src]];
      nc |= nf << d;
    }
    flipMove[c * 18 + m] = nc;
  }
}
const sliceMove = new Uint16Array(495 * 18);
for (let c = 0; c < 495; c++) {
  const pos = sliceUnrank(c);
  const ep = new Array(12).fill(0);
  // slice edges (8..11) occupy pos in increasing order; UD edges fill the rest
  let si = 0, ui = 0;
  for (let i = 0; i < 12; i++) {
    if (pos.includes(i)) { ep[i] = 8 + si; si++; }
    else { ep[i] = ui; ui++; }
  }
  for (let m = 0; m < 18; m++) {
    const nep = new Array(12);
    for (let d = 0; d < 12; d++) nep[d] = ep[edgeSrc[m][d]];
    const npos = [];
    for (let i = 0; i < 12; i++) if (nep[i] >= 8) npos.push(i);
    sliceMove[c * 18 + m] = sliceRank(npos);
  }
}
// Phase-2 permutation move tables (corner perm 40320, UD-edge perm 40320, slice perm 24)
const cornerMove2 = new Uint16Array(40320 * 10);
const edgeMove2 = new Uint16Array(40320 * 10);
const slicePermMove2 = new Uint8Array(24 * 10);
for (let mi = 0; mi < 10; mi++) {
  const m = P2_MOVES[mi];
  for (let c = 0; c < 40320; c++) {
    const cp = unrankPerm(c, 8);
    const ncp = new Array(8);
    for (let d = 0; d < 8; d++) ncp[d] = cp[cornerSrc[m][d]];
    cornerMove2[c * 10 + mi] = rankPerm(ncp);
    const ep = unrankPerm(c, 8);
    const nep = new Array(8);
    for (let d = 0; d < 8; d++) nep[d] = ep[edgeSrc[m][d]];
    edgeMove2[c * 10 + mi] = rankPerm(nep);
  }
  for (let c = 0; c < 24; c++) {
    const sp = unrankPerm(c, 4);
    const nsp = new Array(4);
    for (let d = 0; d < 4; d++) nsp[d] = sp[edgeSrc[m][8 + d] - 8];
    slicePermMove2[c * 10 + mi] = rankPerm(nsp);
  }
}

// ---- Pruning tables (BFS distances, Uint8, 255 = unvisited) ----
function buildPrunTwistSlice() {
  const N = 2187 * 495; const dist = new Uint8Array(N); dist.fill(255);
  const q = new Int32Array(N); let head = 0, tail = 0;
  dist[0] = 0; q[tail++] = 0;
  while (head < tail) {
    const idx = q[head++]; const d = dist[idx];
    const tw = Math.floor(idx / 495), sl = idx % 495;
    for (let m = 0; m < 18; m++) {
      const ni = twistMove[tw * 18 + m] * 495 + sliceMove[sl * 18 + m];
      if (dist[ni] === 255) { dist[ni] = d + 1; q[tail++] = ni; }
    }
  }
  return dist;
}
function buildPrunFlipSlice() {
  const N = 2048 * 495; const dist = new Uint8Array(N); dist.fill(255);
  const q = new Int32Array(N); let head = 0, tail = 0;
  dist[0] = 0; q[tail++] = 0;
  while (head < tail) {
    const idx = q[head++]; const d = dist[idx];
    const fl = Math.floor(idx / 495), sl = idx % 495;
    for (let m = 0; m < 18; m++) {
      const ni = flipMove[fl * 18 + m] * 495 + sliceMove[sl * 18 + m];
      if (dist[ni] === 255) { dist[ni] = d + 1; q[tail++] = ni; }
    }
  }
  return dist;
}
function buildPrunCornerSlice() {
  const N = 40320 * 24; const dist = new Uint8Array(N); dist.fill(255);
  const q = new Int32Array(N); let head = 0, tail = 0;
  dist[0] = 0; q[tail++] = 0;
  while (head < tail) {
    const idx = q[head++]; const d = dist[idx];
    const cp = Math.floor(idx / 24), sp = idx % 24;
    for (let mi = 0; mi < 10; mi++) {
      const ni = cornerMove2[cp * 10 + mi] * 24 + slicePermMove2[sp * 10 + mi];
      if (dist[ni] === 255) { dist[ni] = d + 1; q[tail++] = ni; }
    }
  }
  return dist;
}
function buildPrunEdgeSlice() {
  const N = 40320 * 24; const dist = new Uint8Array(N); dist.fill(255);
  const q = new Int32Array(N); let head = 0, tail = 0;
  dist[0] = 0; q[tail++] = 0;
  while (head < tail) {
    const idx = q[head++]; const d = dist[idx];
    const ep = Math.floor(idx / 24), sp = idx % 24;
    for (let mi = 0; mi < 10; mi++) {
      const ni = edgeMove2[ep * 10 + mi] * 24 + slicePermMove2[sp * 10 + mi];
      if (dist[ni] === 255) { dist[ni] = d + 1; q[tail++] = ni; }
    }
  }
  return dist;
}
const prunTwistSlice = buildPrunTwistSlice();
const prunFlipSlice = buildPrunFlipSlice();
const prunCornerSlice = buildPrunCornerSlice();
const prunEdgeSlice = buildPrunEdgeSlice();

// ---- Facelet -> cubie parsing (Kociemba order U,R,F,D,L,B) ----
// (CORNER_FACELET / CORNER_COLORS are defined above the move-table build.)
const EDGE_FACELET = [[5,10],[7,19],[3,37],[1,46],[32,16],[28,25],[30,43],[34,52],[23,12],[21,41],[50,39],[48,14]];
const EDGE_COLORS = [["U","R"],["U","F"],["U","L"],["U","B"],["D","R"],["D","F"],["D","L"],["D","B"],["F","R"],["F","L"],["B","L"],["B","R"]];
const cornerMap = new Map(); const edgeMap = new Map();
for (let i = 0; i < 8; i++) cornerMap.set(CORNER_COLORS[i].slice().sort().join(""), i);
for (let i = 0; i < 12; i++) edgeMap.set(EDGE_COLORS[i].slice().sort().join(""), i);
function parseCube(str) {
  const s = str.replace(/\s+/g, "");
  const cp = new Array(8); const ep = new Array(12);
  const tw = new Array(8).fill(0); const fl = new Array(12).fill(0);
  for (let i = 0; i < 8; i++) {
    const f = CORNER_FACELET[i];
    const cols = [s[f[0]], s[f[1]], s[f[2]]];
    cp[i] = cornerMap.get(cols.slice().sort().join(""));
    for (let j = 0; j < 3; j++) {
      if (cols[j] === "U" || cols[j] === "D") { tw[i] = j; break; }
    }
  }
  for (let i = 0; i < 12; i++) {
    const f = EDGE_FACELET[i];
    const cols = [s[f[0]], s[f[1]]];
    ep[i] = edgeMap.get(cols.slice().sort().join(""));
    // Flip = 0 iff the piece's primary colour (U/D, else F/B) sits on the
    // position's primary facelet (EDGE_FACELET[i][0]: U/D for UD positions,
    // F/B for slice positions). The old code keyed the face off the piece
    // type, which is wrong for a UD piece in a slice slot and vice versa.
    let dist = null;
    for (const c of cols) if (c === "U" || c === "D") { dist = c; break; }
    if (dist === null) for (const c of cols) if (c === "F" || c === "B") { dist = c; break; }
    fl[i] = (cols[0] === dist) ? 0 : 1;
  }
  let twist = 0; for (let i = 0; i < 7; i++) twist += tw[i] * FACT3(i);
  let flip = 0; for (let i = 0; i < 11; i++) flip |= fl[i] << i;
  const spos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) spos.push(i);
  const slice = sliceRank(spos);
  return { cp, ep, tw, fl, twist, flip, slice };
}

// ---- Two-phase search (work-budgeted, deterministic: node caps, never the clock) ----
let p1Nodes = 0; let p1Aborted = false; let P1_CAP = 2000000;
let p2Nodes = 0; let p2Aborted = false; let P2_CAP = 1000000;

function dfs2(cp, ep, sp, depth, target, prevFace, path) {
  p2Nodes++;
  if (p2Nodes > P2_CAP) { p2Aborted = true; return false; }
  if (depth === target) return cp === 0 && ep === 0 && sp === 0;
  const h = Math.max(prunCornerSlice[cp * 24 + sp], prunEdgeSlice[ep * 24 + sp]);
  if (h > target - depth) return false;
  for (let mi = 0; mi < 10; mi++) {
    const m = P2_MOVES[mi];
    const face = Math.floor(m / 3);
    if (face === prevFace) continue;
    if (prevFace === 0 && face === 3) continue;
    if (prevFace === 1 && face === 4) continue;
    if (prevFace === 2 && face === 5) continue;
    path.push(m);
    if (dfs2(cornerMove2[cp * 10 + mi], edgeMove2[ep * 10 + mi], slicePermMove2[sp * 10 + mi], depth + 1, target, face, path)) return true;
    path.pop();
    if (p2Aborted) return false;
  }
  return false;
}
function solvePhase2(cp, ep, sp, maxDepth) {
  const h = Math.max(prunCornerSlice[cp * 24 + sp], prunEdgeSlice[ep * 24 + sp]);
  for (let d = h; d <= maxDepth; d++) {
    p2Nodes = 0; p2Aborted = false; P2_CAP = 1000000;
    const path = [];
    if (dfs2(cp, ep, sp, 0, d, -1, path)) return path.slice();
    if (p2Aborted) return null;
  }
  return null;
}
function dfs1(twist, flip, slice, depth, target, prevFace, path, sols, maxSols) {
  p1Nodes++;
  if (p1Nodes > P1_CAP) { p1Aborted = true; return; }
  if (sols.length >= maxSols) return;
  if (depth === target) {
    if (twist === 0 && flip === 0 && slice === 0) sols.push(path.slice());
    return;
  }
  if (twist === 0 && flip === 0 && slice === 0) return;
  const h = Math.max(prunTwistSlice[twist * 495 + slice], prunFlipSlice[flip * 495 + slice]);
  if (h > target - depth) return;
  for (let m = 0; m < 18; m++) {
    const face = Math.floor(m / 3);
    if (face === prevFace) continue;
    if (prevFace === 0 && face === 3) continue;
    if (prevFace === 1 && face === 4) continue;
    if (prevFace === 2 && face === 5) continue;
    path.push(m);
    dfs1(twistMove[twist * 18 + m], flipMove[flip * 18 + m], sliceMove[slice * 18 + m], depth + 1, target, face, path, sols, maxSols);
    path.pop();
    if (p1Aborted || sols.length >= maxSols) return;
  }
}
function phase2State(init, p1) {
  const cp = init.cp.slice(); const ep = init.ep.slice();
  for (const m of p1) {
    const ncp = new Array(8); const nep = new Array(12);
    for (let d = 0; d < 8; d++) ncp[d] = cp[cornerSrc[m][d]];
    for (let d = 0; d < 12; d++) nep[d] = ep[edgeSrc[m][d]];
    for (let i = 0; i < 8; i++) cp[i] = ncp[i];
    for (let i = 0; i < 12; i++) ep[i] = nep[i];
  }
  return [rankPerm(cp), rankPerm(ep.slice(0, 8)), rankPerm(ep.slice(8, 12).map((v) => v - 8))];
}
function verifyMoves(init, moves) {
  let cp = init.cp.slice(); let ep = init.ep.slice();
  let tw = init.tw.slice(); let fl = init.fl.slice();
  for (const m of moves) {
    const ncp = new Array(8); const nep = new Array(12);
    const ntw = new Array(8); const nfl = new Array(12);
    for (let d = 0; d < 8; d++) { const s = cornerSrc[m][d]; ncp[d] = cp[s]; ntw[d] = coTrans[m][s][tw[s]]; }
    for (let d = 0; d < 12; d++) { const s = edgeSrc[m][d]; nep[d] = ep[s]; nfl[d] = eoTrans[m][s][fl[s]]; }
    cp = ncp; ep = nep; tw = ntw; fl = nfl;
  }
  for (let i = 0; i < 8; i++) if (cp[i] !== i || tw[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (ep[i] !== i || fl[i] !== 0) return false;
  return true;
}
function solveCube(init) {
  let best = null; let bestLen = 100;
  const h1 = Math.max(prunTwistSlice[init.twist * 495 + init.slice], prunFlipSlice[init.flip * 495 + init.slice]);
  for (let d1 = h1; d1 <= 13; d1++) {
    p1Nodes = 0; p1Aborted = false; P1_CAP = 2000000;
    const sols = [];
    dfs1(init.twist, init.flip, init.slice, 0, d1, -1, [], sols, 100);
    if (sols.length === 0) { if (p1Aborted) break; continue; }
    // Try EVERY phase-1 solution at this depth and keep the shortest total:
    // returning on the first one found costs ~2-4 moves (the checker scores
    // 200 + 800*(par/moves)^2, so those moves are worth ~100+ points each).
    for (const sol of sols) {
      const st = phase2State(init, sol);
      const p2 = solvePhase2(st[0], st[1], st[2], 16);
      if (p2) {
        const total = sol.concat(p2);
        if (total.length < bestLen && verifyMoves(init, total)) { best = total; bestLen = total.length; }
      }
    }
    // Try phase-1 depths up to h1+4: the first depth with any solution often
    // needs a long phase 2, and a deeper phase 1 usually shortens the total
    // by more than it costs (the checker scores 200 + 800*(par/moves)^2).
    if (best && d1 >= h1 + 4) return best;
  }
  return best;
}

// ---- Entry point ----
function main() {
  const I = process.env.MAKEFUN_INPUT_DIR ?? "/input";
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  const ids = fs.readdirSync(I).filter((n) => /^i\d+$/.test(n)).sort();
  for (const id of ids) {
    let sol = null;
    try {
      const txt = fs.readFileSync(I + "/" + id + "/cube.txt", "utf8");
      const init = parseCube(txt);
      sol = solveCube(init);
    } catch (e) { sol = null; }
    const outDir = O + "/" + id;
    fs.mkdirSync(outDir, { recursive: true });
    const text = sol ? sol.map((m) => MOVE_NAMES[m]).join(" ") + "\n" : "U\n";
    fs.writeFileSync(outDir + "/solution.txt", text, "utf8");
  }
}
main();
