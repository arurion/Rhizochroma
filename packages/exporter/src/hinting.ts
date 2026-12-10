/**
 * 簡易グリッドフィッティング (ヒンティング) (SPEC §3.3-C, 旧 Apple TrueType 特許 US5155805 ほか: 期間満了)。
 *
 * フォント座標 (y 上向き、ベースライン = 0) の輪郭 (M/L/Q/C/Z) を、仮想ピクセルグリッドへ寄せる純関数。
 *   1. 水平/垂直の直線辺 (連続する共線の L の鎖) を検出する。
 *   2. 同じ輪郭の中で向かい合う 2 辺 (間が塗り) を「ステム」(幅 <= maxStemEm) として対にする。
 *   3. 近い側の辺を格子へ丸め、もう一方は「丸めた位置 + 幅を格子の整数倍に丸めた値」へ置く。
 *      幅の変化が maxStemChange (既定 ±30%) を超えるとき (半格子に満たない細線、1 格子へ丸めると
 *      太りすぎる線など) は、無理に丸めず幅を保つ (位置だけ寄せる)。手書きの造形を守るための安全策。
 *   4. 辺に乗る点を一緒に動かし、辺に乗らない点・制御点は、輪郭に沿って隣り合う動いた点の
 *      移動量で補間する (TrueType の IUP 相当)。
 *   5. ベースライン付近の y 極小点は y = 0 へ。
 *
 * 点の数・コマンドの並びは変えない。座標は有限のまま。直線辺が無い (曲線ばかりの) 輪郭は
 * ベースラインの調整以外ほとんど変わらないので、効果が小さいのは想定内。
 */

export type HintCommand =
  | { type: 'M' | 'L'; x: number; y: number }
  | { type: 'Q'; x1: number; y1: number; x: number; y: number }
  | { type: 'C'; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
  | { type: 'Z' };

export interface HintOptions {
  /** 仮想グリッドの ppem (既定 32)。格子 = round(unitsPerEm / ppem) (整数) */
  ppem?: number;
  /** ステム幅の変化の上限 (元の幅に対する割合、既定 0.3 = ±30%)。超えるときは幅を丸めない */
  maxStemChange?: number;
  /** ステムとみなす最大の幅 [em] (既定 0.15) */
  maxStemEm?: number;
  /** 辺とみなす最小の長さ [em] (既定 0.05) */
  minEdgeEm?: number;
  /** 水平/垂直とみなす最大の傾き [度] (既定 2) */
  maxAngleDeg?: number;
  /** ベースライン付近の極値点を y = 0 へ寄せる (既定 true) */
  snapBaseline?: boolean;
}

export const DEFAULT_HINT_PPEM = 32;
/** UI で選べる ppem */
export const HINT_PPEM_CHOICES = [16, 24, 32, 48] as const;
export const HINT_PPEM_RANGE = { min: 6, max: 64 } as const;

const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi);

/** 格子の大きさ [フォント単位]。整数にそろえる (スナップした座標が書き出しの丸めでずれない)。 */
export function hintGrid(unitsPerEm: number, ppem: number = DEFAULT_HINT_PPEM): number {
  const p = Number.isFinite(ppem) ? clamp(ppem, HINT_PPEM_RANGE.min, HINT_PPEM_RANGE.max) : DEFAULT_HINT_PPEM;
  return Math.max(1, Math.round(unitsPerEm / p));
}

type Axis = 'x' | 'y';
interface Pt {
  x: number;
  y: number;
  on: boolean;
  /** この点で終わるセグメントの種類 (最初の点は 'M') */
  seg: 'M' | 'L' | 'Q' | 'C';
}
interface Contour {
  pts: Pt[];
  /** コマンドの添字 → その最初の点の添字 */
  refs: { cmd: number; start: number }[];
  /** 最後の点が最初の点と同じ (明示的に閉じている) とき、その添字。無ければ -1 */
  dup: number;
  /** 反時計回り (面積 > 0, y 上向き) なら 1、時計回りなら -1 */
  orient: 1 | -1;
}
interface Edge {
  contour: number;
  pts: number[];
  pos: number;
  lo: number;
  hi: number;
  inside: 1 | -1;
}

const other = (a: Axis): Axis => (a === 'x' ? 'y' : 'x');

function parse(cmds: readonly HintCommand[]): Contour[] {
  const out: Contour[] = [];
  let cur: Contour | null = null;
  const finish = (closed: boolean): void => {
    if (cur && closed && cur.pts.length >= 3) {
      const first = cur.pts[0]!;
      const last = cur.pts[cur.pts.length - 1]!;
      if (last.on && Math.abs(last.x - first.x) < 1e-9 && Math.abs(last.y - first.y) < 1e-9) cur.dup = cur.pts.length - 1;
      let area = 0;
      for (let i = 0; i < cur.pts.length; i++) {
        const p = cur.pts[i]!;
        const q = cur.pts[(i + 1) % cur.pts.length]!;
        area += p.x * q.y - q.x * p.y;
      }
      if (Math.abs(area) > 1e-9) {
        cur.orient = area > 0 ? 1 : -1;
        out.push(cur);
      }
    }
    cur = null;
  };
  cmds.forEach((c, i) => {
    switch (c.type) {
      case 'M':
        finish(false); // Z の無い輪郭は触らない
        cur = { pts: [{ x: c.x, y: c.y, on: true, seg: 'M' }], refs: [{ cmd: i, start: 0 }], dup: -1, orient: 1 };
        break;
      case 'L':
        if (cur) {
          cur.refs.push({ cmd: i, start: cur.pts.length });
          cur.pts.push({ x: c.x, y: c.y, on: true, seg: 'L' });
        }
        break;
      case 'Q':
        if (cur) {
          cur.refs.push({ cmd: i, start: cur.pts.length });
          cur.pts.push({ x: c.x1, y: c.y1, on: false, seg: 'Q' }, { x: c.x, y: c.y, on: true, seg: 'Q' });
        }
        break;
      case 'C':
        if (cur) {
          cur.refs.push({ cmd: i, start: cur.pts.length });
          cur.pts.push({ x: c.x1, y: c.y1, on: false, seg: 'C' }, { x: c.x2, y: c.y2, on: false, seg: 'C' }, { x: c.x, y: c.y, on: true, seg: 'C' });
        }
        break;
      case 'Z':
        finish(true);
        break;
    }
  });
  finish(false);
  return out;
}

/** 水平 (axis='y') または垂直 (axis='x') の辺: 連続する共線の L の鎖を 1 本にまとめる。 */
function detectEdges(ci: number, c: Contour, axis: Axis, minEdge: number, tan: number): Edge[] {
  const perp = other(axis);
  const n = c.pts.length;
  // L セグメント (from → to)。明示的に閉じていなければ、最後 → 最初 の閉じ線も含める
  const segs: { from: number; to: number }[] = [];
  for (let i = 1; i < n; i++) if (c.pts[i]!.on && c.pts[i]!.seg === 'L') segs.push({ from: i - 1, to: i });
  const lastOn = c.dup >= 0 ? c.dup : n - 1;
  if (c.dup < 0 && c.pts[lastOn]!.on) {
    const a = c.pts[lastOn]!;
    const b = c.pts[0]!;
    if (Math.hypot(a.x - b.x, a.y - b.y) > 1e-9) segs.push({ from: lastOn, to: 0 });
  }
  const m = segs.length;
  if (m === 0) return [];
  const canon = (i: number): number => (i === c.dup ? 0 : i);
  const aligned = segs.map((s) => {
    const p = c.pts[s.from]!;
    const q = c.pts[s.to]!;
    const da = Math.abs(q[axis] - p[axis]);
    const dp = Math.abs(q[perp] - p[perp]);
    return dp > 0 && da <= dp * tan + 1e-9;
  });
  const adjacent = (k: number): boolean => canon(segs[(k + m - 1) % m]!.to) === canon(segs[k]!.from);
  let start = 0;
  for (let k = 0; k < m; k++) {
    if (aligned[k] && !(aligned[(k + m - 1) % m] && adjacent(k))) {
      start = k;
      break;
    }
  }
  const edges: Edge[] = [];
  let k = 0;
  while (k < m) {
    const idx = (start + k) % m;
    if (!aligned[idx]) {
      k++;
      continue;
    }
    const chain: number[] = [canon(segs[idx]!.from), canon(segs[idx]!.to)];
    let amin = Math.min(c.pts[chain[0]!]![axis], c.pts[chain[1]!]![axis]);
    let amax = Math.max(c.pts[chain[0]!]![axis], c.pts[chain[1]!]![axis]);
    let pmin = Math.min(c.pts[chain[0]!]![perp], c.pts[chain[1]!]![perp]);
    let pmax = Math.max(c.pts[chain[0]!]![perp], c.pts[chain[1]!]![perp]);
    k++;
    while (k < m) {
      const j = (start + k) % m;
      if (!aligned[j] || !adjacent(j)) break;
      const q = c.pts[canon(segs[j]!.to)]!;
      const nmin = Math.min(amin, q[axis]);
      const nmax = Math.max(amax, q[axis]);
      const pn = Math.min(pmin, q[perp]);
      const px = Math.max(pmax, q[perp]);
      if (nmax - nmin > (px - pn) * tan + 1e-9) break; // 蓄積した傾きが許容を超える → ここで鎖を切る
      amin = nmin;
      amax = nmax;
      pmin = pn;
      pmax = px;
      chain.push(canon(segs[j]!.to));
      k++;
    }
    if (pmax - pmin < minEdge) continue;
    const uniq = Array.from(new Set(chain));
    const first = c.pts[chain[0]!]!;
    const last = c.pts[chain[chain.length - 1]!]!;
    const net = last[perp] - first[perp];
    if (net === 0) continue;
    // 進行方向の左側 (反時計回りなら塗りの側)。水平辺は左法線の y 成分 = dx、垂直辺は x 成分 = -dy
    const left = axis === 'y' ? Math.sign(net) : -Math.sign(net);
    edges.push({
      contour: ci,
      pts: uniq,
      pos: uniq.reduce((s, i) => s + c.pts[i]![axis], 0) / uniq.length,
      lo: pmin,
      hi: pmax,
      inside: (left * c.orient) as 1 | -1,
    });
  }
  return edges;
}

/** 輪郭ごとに、向かい合う (間が塗りの) 2 辺を対にする。 */
function pairStems(edges: Edge[], maxStem: number): { lower: Edge; upper: Edge }[] {
  const stems: { lower: Edge; upper: Edge }[] = [];
  const used = new Set<Edge>();
  const lowers = edges.filter((e) => e.inside === 1).sort((a, b) => a.pos - b.pos);
  for (const lo of lowers) {
    let best: Edge | null = null;
    for (const up of edges) {
      if (up.inside !== -1 || up.contour !== lo.contour || used.has(up)) continue;
      const w = up.pos - lo.pos;
      if (w <= 0 || w > maxStem) continue;
      const overlap = Math.min(lo.hi, up.hi) - Math.max(lo.lo, up.lo);
      if (overlap < 0.5 * Math.min(lo.hi - lo.lo, up.hi - up.lo)) continue;
      if (best === null || w < best.pos - lo.pos) best = up;
    }
    if (best) {
      used.add(best);
      used.add(lo);
      stems.push({ lower: lo, upper: best });
    }
  }
  return stems;
}

/** ステムの新しい位置 (lower', upper')。近い側の格子線を採り、幅は格子の整数倍へ (変化が上限を超えるときは幅を保つ)。 */
function snapStem(p: number, q: number, g: number, maxChange: number): [number, number] {
  const w = q - p;
  const n = Math.round(w / g);
  const w2 = n >= 1 && Math.abs(n * g - w) <= maxChange * w ? n * g : w;
  const a1 = Math.round(p / g) * g;
  const b1 = a1 + w2;
  const b2 = Math.round(q / g) * g;
  const a2 = b2 - w2;
  const d1 = Math.max(Math.abs(a1 - p), Math.abs(b1 - q));
  const d2 = Math.max(Math.abs(a2 - p), Math.abs(b2 - q));
  return d1 <= d2 ? [a1, b1] : [a2, b2];
}

/** 動かした点 (touched) の移動量で、他の点を輪郭に沿って補間する (TrueType の IUP 相当)。 */
function interpolate(c: Contour, axis: Axis, touched: Map<number, number>): void {
  const ids: number[] = [];
  for (let i = 0; i < c.pts.length; i++) if (i !== c.dup) ids.push(i);
  const orig = new Map<number, number>(ids.map((i) => [i, c.pts[i]![axis]]));
  const t = ids.filter((i) => touched.has(i));
  if (t.length === 0) return;
  const next = new Map<number, number>();
  for (const i of t) next.set(i, touched.get(i)!);
  if (t.length === 1) {
    const d = touched.get(t[0]!)! - orig.get(t[0]!)!;
    for (const i of ids) next.set(i, orig.get(i)! + d);
  } else {
    for (let k = 0; k < t.length; k++) {
      const a = t[k]!;
      const b = t[(k + 1) % t.length]!;
      const oa = orig.get(a)!;
      const ob = orig.get(b)!;
      const na = touched.get(a)!;
      const nb = touched.get(b)!;
      const lo = oa <= ob ? { o: oa, n: na } : { o: ob, n: nb };
      const hi = oa <= ob ? { o: ob, n: nb } : { o: oa, n: na };
      // a の次から b の手前まで (輪郭は閉じているので、末尾から先頭へ回り込む)
      const ia = ids.indexOf(a);
      for (let s = 1; s < ids.length; s++) {
        const i = ids[(ia + s) % ids.length]!;
        if (i === b) break;
        const o = orig.get(i)!;
        let v: number;
        if (o <= lo.o) v = o + (lo.n - lo.o);
        else if (o >= hi.o) v = o + (hi.n - hi.o);
        else v = lo.n + ((o - lo.o) * (hi.n - lo.n)) / (hi.o - lo.o);
        next.set(i, v);
      }
    }
  }
  for (const [i, v] of next) c.pts[i]![axis] = v;
  if (c.dup >= 0) c.pts[c.dup]![axis] = c.pts[0]![axis];
}

/**
 * 輪郭をグリッドへ寄せる。入力は変更せず、同じ並びのコマンドを新しく返す。
 * @param unitsPerEm フォントの unitsPerEm
 */
export function hintCommands(cmds: readonly HintCommand[], unitsPerEm: number, opts: HintOptions = {}): HintCommand[] {
  const out: HintCommand[] = cmds.map((c) => ({ ...c }));
  if (!(unitsPerEm > 0) || cmds.length === 0) return out;
  const g = hintGrid(unitsPerEm, opts.ppem);
  const maxStem = (opts.maxStemEm ?? 0.15) * unitsPerEm;
  const minEdge = (opts.minEdgeEm ?? 0.05) * unitsPerEm;
  const maxChange = Number.isFinite(opts.maxStemChange) ? Math.max(0, opts.maxStemChange!) : 0.3;
  const tan = Math.tan(((opts.maxAngleDeg ?? 2) * Math.PI) / 180);
  const contours = parse(cmds);

  for (const axis of ['y', 'x'] as const) {
    const edges = contours.flatMap((c, ci) => detectEdges(ci, c, axis, minEdge, tan));
    const touched = contours.map(() => new Map<number, number>());
    for (const { lower, upper } of pairStems(edges, maxStem)) {
      const [a, b] = snapStem(lower.pos, upper.pos, g, maxChange);
      for (const i of lower.pts) if (!touched[lower.contour]!.has(i)) touched[lower.contour]!.set(i, a);
      for (const i of upper.pts) if (!touched[upper.contour]!.has(i)) touched[upper.contour]!.set(i, b);
    }
    if (axis === 'y' && opts.snapBaseline !== false) {
      const tol = 0.5 * g;
      contours.forEach((c, ci) => {
        const n = c.pts.length;
        for (let i = 0; i < n; i++) {
          const p = c.pts[i]!;
          if (!p.on || i === c.dup || touched[ci]!.has(i) || Math.abs(p.y) > tol) continue;
          const prev = c.pts[(i + n - 1) % n]!;
          const nxt = c.pts[(i + 1) % n]!;
          if (p.y <= prev.y && p.y <= nxt.y) touched[ci]!.set(i, 0); // y 極小 (非厳密) → ベースライン
        }
      });
    }
    contours.forEach((c, ci) => interpolate(c, axis, touched[ci]!));
  }

  // 書き戻し (コマンドの並びは変えない)
  for (const c of contours) {
    for (const { cmd, start } of c.refs) {
      const o = out[cmd]!;
      const P = c.pts;
      if (o.type === 'M' || o.type === 'L') {
        o.x = P[start]!.x;
        o.y = P[start]!.y;
      } else if (o.type === 'Q') {
        o.x1 = P[start]!.x;
        o.y1 = P[start]!.y;
        o.x = P[start + 1]!.x;
        o.y = P[start + 1]!.y;
      } else if (o.type === 'C') {
        o.x1 = P[start]!.x;
        o.y1 = P[start]!.y;
        o.x2 = P[start + 1]!.x;
        o.y2 = P[start + 1]!.y;
        o.x = P[start + 2]!.x;
        o.y = P[start + 2]!.y;
      }
    }
  }
  return out;
}
