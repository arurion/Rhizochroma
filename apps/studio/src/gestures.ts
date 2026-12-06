export type NavAction =
  | { kind: 'pan'; dx: number; dy: number }
  | { kind: 'zoom'; factor: number; cx: number; cy: number }
  | { kind: 'undo' };

export interface NavOptions {
  /** 指 1 本のドラッグをパンにするか (スタイラス優先モードで true) */
  singlePan: () => boolean;
  /** 2 本指タップ Undo とみなす最大時間 [ms] */
  tapMaxMs?: number;
  /** 2 本指タップとみなす指の最大移動量 [px] */
  tapMaxMove?: number;
}

interface Ptr {
  x: number;
  y: number;
}

/**
 * タッチ操作 (指) のナビゲーション状態機械。DOM 非依存で単体テストできる。
 * - 2 本指: ピンチズーム + パン
 * - 指 1 本: singlePan() が true のときだけパン
 * - 2 本指タップ: 2 本目を置いてから tapMaxMs 以内・ほぼ動かさずに離すと undo (1 回だけ)
 */
export class TouchNavigator {
  readonly #ptrs = new Map<number, Ptr>();
  readonly #opts: Required<NavOptions>;
  #tapOk = false;
  #twoDownAt = 0;
  #moved = 0;

  constructor(opts: NavOptions) {
    this.#opts = { tapMaxMs: 300, tapMaxMove: 12, ...opts };
  }

  get active(): boolean {
    return this.#ptrs.size > 0;
  }
  get pointerCount(): number {
    return this.#ptrs.size;
  }

  down(id: number, x: number, y: number, t: number): void {
    this.#ptrs.set(id, { x, y });
    if (this.#ptrs.size === 2) {
      this.#tapOk = true;
      this.#twoDownAt = t;
      this.#moved = 0;
    } else if (this.#ptrs.size > 2) {
      this.#tapOk = false;
    }
  }

  #firstTwo(): [Ptr, Ptr] | null {
    const it = this.#ptrs.values();
    const a = it.next().value as Ptr | undefined;
    const b = it.next().value as Ptr | undefined;
    return a && b ? [a, b] : null;
  }

  move(id: number, x: number, y: number): NavAction[] {
    const p = this.#ptrs.get(id);
    if (!p) return [];
    const before = this.#firstTwo();
    const old = before ? [{ ...before[0] }, { ...before[1] }] : null;
    const dx = x - p.x;
    const dy = y - p.y;
    p.x = x;
    p.y = y;
    if (this.#ptrs.size >= 2 && old) {
      this.#moved += Math.hypot(dx, dy);
      if (this.#moved > this.#opts.tapMaxMove) this.#tapOk = false;
      const now = this.#firstTwo()!;
      const oldMid = { x: (old[0]!.x + old[1]!.x) / 2, y: (old[0]!.y + old[1]!.y) / 2 };
      const newMid = { x: (now[0].x + now[1].x) / 2, y: (now[0].y + now[1].y) / 2 };
      const oldDist = Math.hypot(old[0]!.x - old[1]!.x, old[0]!.y - old[1]!.y);
      const newDist = Math.hypot(now[0].x - now[1].x, now[0].y - now[1].y);
      const actions: NavAction[] = [];
      if (oldDist > 1e-6 && newDist > 1e-6 && newDist !== oldDist) {
        actions.push({ kind: 'zoom', factor: newDist / oldDist, cx: oldMid.x, cy: oldMid.y });
      }
      if (newMid.x !== oldMid.x || newMid.y !== oldMid.y) {
        actions.push({ kind: 'pan', dx: newMid.x - oldMid.x, dy: newMid.y - oldMid.y });
      }
      return actions;
    }
    if (this.#ptrs.size === 1 && this.#opts.singlePan() && (dx !== 0 || dy !== 0)) {
      return [{ kind: 'pan', dx, dy }];
    }
    return [];
  }

  up(id: number, t: number): NavAction[] {
    if (!this.#ptrs.has(id)) return [];
    const wasTwo = this.#ptrs.size === 2;
    this.#ptrs.delete(id);
    const actions: NavAction[] = [];
    if (wasTwo && this.#tapOk && t - this.#twoDownAt <= this.#opts.tapMaxMs) actions.push({ kind: 'undo' });
    this.#tapOk = false;
    return actions;
  }

  cancel(id: number): void {
    this.#ptrs.delete(id);
    this.#tapOk = false;
  }

  reset(): void {
    this.#ptrs.clear();
    this.#tapOk = false;
  }
}
