import { clamp, round3 } from './math';
import type { PathCommand, Point } from './types';

/** 四分円を三次ベジェで近似する定数 4(√2−1)/3。 */
const KAPPA = 0.5522847498307936;
const MIN_WIDTH_EPS = 1e-3;
const COINCIDENT_EPS = 1e-6;

const M = (x: number, y: number): PathCommand => ({ type: 'M', x: round3(x), y: round3(y) });
const L = (x: number, y: number): PathCommand => ({ type: 'L', x: round3(x), y: round3(y) });
const C = (a: number, b: number, c: number, d: number, x: number, y: number): PathCommand => ({
  type: 'C',
  cp1x: round3(a),
  cp1y: round3(b),
  cp2x: round3(c),
  cp2y: round3(d),
  x: round3(x),
  y: round3(y),
});
const Z: PathCommand = { type: 'Z' };

/** 単一点 (タップ) の輪郭: 4 本の三次ベジェによる円。M C C C C Z。 */
export function circleOutline(cx: number, cy: number, r: number): PathCommand[] {
  const k = KAPPA * r;
  return [
    M(cx + r, cy),
    C(cx + r, cy + k, cx + k, cy + r, cx, cy + r),
    C(cx - k, cy + r, cx - r, cy + k, cx - r, cy),
    C(cx - r, cy - k, cx - k, cy - r, cx, cy - r),
    C(cx + k, cy - r, cx + r, cy - k, cx + r, cy),
    Z,
  ];
}

function dedupe(points: readonly Point[], widths: readonly number[]): { p: Point[]; w: number[] } {
  const p: Point[] = [];
  const w: number[] = [];
  points.forEach((pt, i) => {
    const wi = Math.max(widths[i] ?? 0, MIN_WIDTH_EPS);
    const last = p[p.length - 1];
    if (last !== undefined && Math.hypot(pt.x - last.x, pt.y - last.y) < COINCIDENT_EPS) {
      w[w.length - 1] = Math.max(w[w.length - 1]!, wi);
    } else {
      p.push({ x: pt.x, y: pt.y });
      w.push(wi);
    }
  });
  return { p, w };
}

/**
 * 中心線 (points) と幅 (widths) から、必ず閉じたベクター輪郭 (M … Z) を作る (SPEC §2.3)。
 *
 *   M L0 → L1 … L(k-1) → 終点キャップ → R(k-1) … R0 → 始点キャップ → Z
 *
 * 入力が 1 点以上である限り、先頭は M、末尾は Z (Lean 定理1 samplesToCommands_closed)。
 * 0 点のときだけ空配列を返す。
 *
 * 自己交差緩和: 急なカーブの内側では、法線オフセットが隣接点を追い越して輪郭が裏返る。
 * 内側のオフセット量だけを「隣接区間の長さと曲がり角から決まる上限」に抑える。外側は幅を保つ。
 */
export function buildOutline(points: readonly Point[], widths: readonly number[]): PathCommand[] {
  const { p, w } = dedupe(points, widths);
  const k = p.length;
  if (k === 0) return [];
  if (k === 1) return circleOutline(p[0]!.x, p[0]!.y, w[0]! / 2);

  // 区間ごとの単位方向と長さ
  const dir: Point[] = [];
  const len: number[] = [];
  for (let i = 0; i < k - 1; i++) {
    const dx = p[i + 1]!.x - p[i]!.x;
    const dy = p[i + 1]!.y - p[i]!.y;
    const l = Math.hypot(dx, dy);
    len.push(l);
    dir.push({ x: dx / l, y: dy / l });
  }

  const Ls: Point[] = [];
  const Rs: Point[] = [];
  for (let i = 0; i < k; i++) {
    const u1 = dir[Math.max(i - 1, 0)]!;
    const u2 = dir[Math.min(i, k - 2)]!;
    let tx = u1.x + u2.x;
    let ty = u1.y + u2.y;
    const tl = Math.hypot(tx, ty);
    if (tl < 1e-9) {
      tx = u2.x;
      ty = u2.y;
    } else {
      tx /= tl;
      ty /= tl;
    }
    const nx = -ty;
    const ny = tx;
    const half = w[i]! / 2;
    let offL = half;
    let offR = half;
    if (i > 0 && i < k - 1) {
      const phi = Math.acos(clamp(u1.x * u2.x + u1.y * u2.y, -1, 1));
      if (phi > 1e-6) {
        const d = Math.min(len[i - 1]!, len[i]!);
        const limit = phi >= Math.PI - 1e-6 ? 0 : (0.5 * d) / Math.tan(phi / 2);
        if (limit < half) {
          // 左 (+n) へ曲がる (外積 > 0) なら左が内側
          if (u1.x * u2.y - u1.y * u2.x > 0) offL = limit;
          else offR = limit;
        }
      }
    }
    Ls.push({ x: p[i]!.x + nx * offL, y: p[i]!.y + ny * offL });
    Rs.push({ x: p[i]!.x - nx * offR, y: p[i]!.y - ny * offR });
  }

  const cmds: PathCommand[] = [M(Ls[0]!.x, Ls[0]!.y)];
  for (let i = 1; i < k; i++) cmds.push(L(Ls[i]!.x, Ls[i]!.y));

  // 終点キャップ: L → 先端 → R (進行方向へ半円)
  {
    const c = p[k - 1]!;
    const r = w[k - 1]! / 2;
    const t = dir[k - 2]!;
    const nx = -t.y;
    const ny = t.x;
    const kr = KAPPA * r;
    const tipX = c.x + r * t.x;
    const tipY = c.y + r * t.y;
    const Lp = Ls[k - 1]!;
    const Rp = Rs[k - 1]!;
    cmds.push(C(Lp.x + kr * t.x, Lp.y + kr * t.y, tipX + kr * nx, tipY + kr * ny, tipX, tipY));
    cmds.push(C(tipX - kr * nx, tipY - kr * ny, Rp.x + kr * t.x, Rp.y + kr * t.y, Rp.x, Rp.y));
  }

  for (let i = k - 2; i >= 0; i--) cmds.push(L(Rs[i]!.x, Rs[i]!.y));

  // 始点キャップ: R → 後端 → L (進行方向の逆へ半円)
  {
    const c = p[0]!;
    const r = w[0]! / 2;
    const t = dir[0]!;
    const nx = -t.y;
    const ny = t.x;
    const kr = KAPPA * r;
    const tailX = c.x - r * t.x;
    const tailY = c.y - r * t.y;
    const Lp = Ls[0]!;
    const Rp = Rs[0]!;
    cmds.push(C(Rp.x - kr * t.x, Rp.y - kr * t.y, tailX - kr * nx, tailY - kr * ny, tailX, tailY));
    cmds.push(C(tailX + kr * nx, tailY + kr * ny, Lp.x - kr * t.x, Lp.y - kr * t.y, Lp.x, Lp.y));
  }

  cmds.push(Z);
  return cmds;
}
