import type { PathCommand, RawPoint, StrokeOptions } from '@rhizochroma/core';
import { parseOutlineCommands, parseStroke, parseStrokeOptions, parseStrokeRawPoints, type Project, type Stroke } from './schema';

/**
 * Undo/Redo 履歴の永続化 (IndexedDB の `history:<projectId>` レコード) のための、型・直列化・検証。
 *
 * 履歴はプロジェクト本文とは別のレコードに置く (履歴は削除・更新されたストロークの複製を含み、大きくなりうるため)。
 * 本文と履歴は別々の書き込みなので、どちらか一方だけが保存された状態 (保存の途中でタブが閉じた等) がありうる。
 * そこで履歴には「そのとき保存した本文のハッシュ」を添え、読み込み時に、いま読んだ本文と一致するときだけ使う。
 * 一致しない・壊れている・形が不正なときは、履歴を丸ごと捨てる (プロジェクト本文には影響しない。
 * 履歴が無いときは従来どおり、保存済みの画を後ろから 1 画ずつ取り消せるフォールバック Undo が働く)。
 */

/** やり直しのために、ストロークの再構築に必要な状態 (update の前後) */
export interface RebuildState {
  preset: string;
  options: StrokeOptions;
  /** 生入力点 (部分修正・平行移動・頂点移動で変わる) */
  rawPoints: RawPoint[];
  cachedOutline: PathCommand[];
}

export type HistoryAction =
  | { kind: 'add'; key: string; vid: number; index: number; stroke: Stroke }
  | { kind: 'delete'; key: string; vid: number; index: number; stroke: Stroke }
  | { kind: 'update'; key: string; vid: number; id: number; before: RebuildState; after: RebuildState }
  | { kind: 'move'; key: string; vid: number; id: number; from: number; to: number }
  | { kind: 'visible'; key: string; vid: number; id: number; before: boolean; after: boolean };

/** 1 つの (文字, 案) の履歴。`undo` / `redo` とも末尾が直近 (pop される側) */
export interface HistoryStacks {
  undo: HistoryAction[];
  redo: HistoryAction[];
}

/** `HistoryEntry[]` は「最後に触った順」(先頭が最も古く、末尾が最も新しい)。保存・復元でもこの順を保つ。 */
export interface HistoryEntry extends HistoryStacks {
  key: string;
  vid: number;
}

/** 保存レコードの版。形を変えたら上げる (古い版の履歴は捨てる) */
export const HISTORY_RECORD_VERSION = 1;

export interface HistoryLimits {
  /** 1 つの (文字, 案) あたり、保存する Undo / Redo それぞれの最大件数 (直近から数える) */
  perStack: number;
  /** 保存する JSON 文字列の最大長。超えるときは perStack を半分にして収める */
  maxChars: number;
}

export const DEFAULT_HISTORY_LIMITS: HistoryLimits = { perStack: 100, maxChars: 2_000_000 };

/**
 * 文字列の素早い指紋 (cyrb53 + 長さ)。暗号用ではなく、「保存した本文と同じか」を見分けるためだけの用途。
 * 同じ文字列には常に同じ値を返す。
 */
export function textHash(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, '0');
  return `${text.length.toString(36)}-${hex(h2)}${hex(h1)}`;
}

/**
 * 履歴を保存用の JSON 文字列にする。`projectText` は、同時に保存するプロジェクト本文 (ハッシュの元)。
 *
 * 量の上限 (`maxChars`) に収めるため、**最近触った (文字, 案) から順に、新しい操作から順に**詰める:
 * 1 つの (文字, 案) では Undo / Redo それぞれ直近 `perStack` 件までを、新しい側から交互に取り、
 * 入らなくなったらそのスタックはそこまで (途中を飛ばさず、必ず新しい側から連続した範囲だけを残す)。
 * 予算を使い切ったら、より古い (文字, 案) は保存しない。各操作の JSON 化は 1 回だけで、
 * 処理量は上限程度に収まる (大きなプロジェクトでも、すべてを何度も直列化しない)。
 * 保存できる履歴が 1 つも無いときは null。
 */
export function serializeHistory(entries: readonly HistoryEntry[], projectText: string, limits: HistoryLimits = DEFAULT_HISTORY_LIMITS): string | null {
  const head = `{"version":${HISTORY_RECORD_VERSION},"projectHash":${JSON.stringify(textHash(projectText))},"entries":[`;
  const tail = ']}';
  const cap = Math.max(1, Math.trunc(limits.perStack));
  let remaining = limits.maxChars - head.length - tail.length;
  const picked: string[] = []; // 新しい (文字, 案) から順。出力時に反転して「古い順」に戻す
  for (let i = entries.length - 1; i >= 0 && remaining > 0; i--) {
    const e = entries[i]!;
    const entryHead = `{"key":${JSON.stringify(e.key)},"vid":${e.vid},"undo":[`;
    const entryMid = '],"redo":[';
    const entryTail = ']}';
    const overhead = entryHead.length + entryMid.length + entryTail.length + 1; // +1 は entry 間のカンマ
    if (overhead >= remaining) break;
    let room = remaining - overhead;
    // [undo, redo] を、新しい側から交互に取る。入らなかったスタックは、そこで打ち切る (連続した範囲だけを残す)
    const stacks = [e.undo, e.redo] as const;
    const taken: [string[], string[]] = [[], []];
    const open = [true, true];
    for (let n = 0; n < cap && (open[0] || open[1]); n++) {
      for (let k = 0; k < 2; k++) {
        const stack = stacks[k]!;
        const idx = stack.length - 1 - n;
        if (!open[k] || idx < 0) {
          open[k] = false;
          continue;
        }
        const str = JSON.stringify(stack[idx]);
        const cost = str.length + 1; // +1 はカンマ
        if (cost > room) open[k] = false;
        else {
          taken[k]!.unshift(str); // 新しい側から取っているので、先頭へ入れて元の順 (古い→新しい) に戻す
          room -= cost;
        }
      }
    }
    if (taken[0].length === 0 && taken[1].length === 0) continue; // この (文字, 案) は 1 つも入らない。より古いものを試す
    picked.push(entryHead + taken[0].join(',') + entryMid + taken[1].join(',') + entryTail);
    remaining = room;
  }
  if (picked.length === 0) return null;
  return head + picked.reverse().join(',') + tail;
}

// ---- 読み込み (検証つき) ----

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown, min: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min;

function parseState(v: unknown, path: string, errors: string[]): RebuildState | null {
  if (!isObj(v)) {
    errors.push(`${path}: must be an object`);
    return null;
  }
  const options = parseStrokeOptions(v.options, `${path}.options`, errors);
  const rawPoints = parseStrokeRawPoints(v.rawPoints, `${path}.rawPoints`, errors);
  const cachedOutline = parseOutlineCommands(v.cachedOutline);
  if (typeof v.preset !== 'string') errors.push(`${path}.preset: must be a string`);
  if (!cachedOutline) errors.push(`${path}.cachedOutline: must be a valid outline`);
  if (!options || !rawPoints || !cachedOutline || typeof v.preset !== 'string') return null;
  return { preset: v.preset, options, rawPoints, cachedOutline };
}

function parseAction(a: unknown, key: string, vid: number, path: string, errors: string[]): HistoryAction | null {
  if (!isObj(a)) {
    errors.push(`${path}: must be an object`);
    return null;
  }
  if (a.key !== key || a.vid !== vid) {
    errors.push(`${path}: key/vid must match its entry`);
    return null;
  }
  switch (a.kind) {
    case 'add':
    case 'delete': {
      if (!isInt(a.index, 0)) {
        errors.push(`${path}.index: must be a non-negative integer`);
        return null;
      }
      const stroke = parseStroke(a.stroke, `${path}.stroke`, errors, []);
      return stroke ? { kind: a.kind, key, vid, index: a.index, stroke } : null;
    }
    case 'update': {
      if (!isInt(a.id, 1)) {
        errors.push(`${path}.id: must be a positive integer`);
        return null;
      }
      const before = parseState(a.before, `${path}.before`, errors);
      const after = parseState(a.after, `${path}.after`, errors);
      return before && after ? { kind: 'update', key, vid, id: a.id, before, after } : null;
    }
    case 'move':
      if (!isInt(a.id, 1) || !isInt(a.from, 0) || !isInt(a.to, 0)) {
        errors.push(`${path}: id (>= 1), from and to (>= 0) must be integers`);
        return null;
      }
      return { kind: 'move', key, vid, id: a.id, from: a.from, to: a.to };
    case 'visible':
      if (!isInt(a.id, 1) || typeof a.before !== 'boolean' || typeof a.after !== 'boolean') {
        errors.push(`${path}: id (>= 1), before and after (boolean) are required`);
        return null;
      }
      return { kind: 'visible', key, vid, id: a.id, before: a.before, after: a.after };
    default:
      errors.push(`${path}.kind: unknown`);
      return null;
  }
}

/**
 * 保存された履歴の本文を読む。次のどれかなら null (履歴は使わない):
 * JSON でない・版が違う・保存時の本文のハッシュが `projectText` と違う・形が不正・
 * `project` に無い文字 / 案を指している。
 * 1 つでも不正があれば丸ごと捨てる (一部だけ使うと、書き順の整合が崩れうるため)。
 */
export function parseHistory(text: string, projectText: string, project: Project): HistoryEntry[] | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(data) || data.version !== HISTORY_RECORD_VERSION || data.projectHash !== textHash(projectText) || !Array.isArray(data.entries)) return null;
  const errors: string[] = [];
  const out: HistoryEntry[] = [];
  const seen = new Set<string>();
  (data.entries as unknown[]).forEach((e, i) => {
    const path = `entries[${i}]`;
    if (!isObj(e) || typeof e.key !== 'string' || !isInt(e.vid, 1) || !Array.isArray(e.undo) || !Array.isArray(e.redo)) {
      errors.push(`${path}: key (string), vid (integer), undo / redo (arrays) are required`);
      return;
    }
    const { key, vid } = e;
    const canvas = project.canvases[key];
    if (!canvas || !canvas.variants.some((v) => v.id === vid)) {
      errors.push(`${path}: unknown canvas or variant`);
      return;
    }
    if (seen.has(`${key}#${vid}`)) {
      errors.push(`${path}: duplicate entry`);
      return;
    }
    seen.add(`${key}#${vid}`);
    const undo: HistoryAction[] = [];
    const redo: HistoryAction[] = [];
    (e.undo as unknown[]).forEach((a, j) => {
      const p = parseAction(a, key, vid, `${path}.undo[${j}]`, errors);
      if (p) undo.push(p);
    });
    (e.redo as unknown[]).forEach((a, j) => {
      const p = parseAction(a, key, vid, `${path}.redo[${j}]`, errors);
      if (p) redo.push(p);
    });
    out.push({ key, vid, undo, redo });
  });
  return errors.length === 0 ? out : null;
}
