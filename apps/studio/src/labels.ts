import type { DynamicsParams, PenModel } from '@rhizochroma/core';

export const MODEL_LABEL: Record<PenModel, string> = {
  Velvet: '毛筆',
  Rococo: '払い筆',
  Meteor: 'ペン',
  Cobalt: '鉛筆',
};

export const PARAM_LABEL: Record<keyof DynamicsParams, string> = {
  speedRef: '速さの基準 (px/秒)',
  initialSpeed: '描き始めの速さ (px/秒)',
  minMult: '細さの下限 (倍率)',
  swingMult: '太さの振れ幅 (倍率)',
  exponent: '速さへの反応 (指数)',
  gainMult: '太さの増え方 (倍率)',
  floorRatio: '最低の太さ (比率)',
  taperRatio: '払いの長さ (全長比)',
  taperMaxPx: '払いの最大長 (px)',
  tipMinWidth: '払い先の太さ (px)',
  taperSpeedGate: '払いになる速さ (px/秒)',
};

export const PARAM_STEP: Record<keyof DynamicsParams, number> = {
  speedRef: 50,
  initialSpeed: 50,
  minMult: 0.01,
  swingMult: 0.01,
  exponent: 0.05,
  gainMult: 0.05,
  floorRatio: 0.01,
  taperRatio: 0.01,
  taperMaxPx: 1,
  tipMinWidth: 0.1,
  taperSpeedGate: 10,
};

export const SAVE_ERROR_LABEL: Record<string, string> = {
  'empty-name': '名前を入力してください',
  'name-too-long': '名前は 40 文字以内にしてください',
  'name-taken-builtin': '標準プリセットと同じ名前は使えません',
  'name-taken': '同じ名前のプリセットがあります',
  'builtin-protected': '標準プリセットは上書きできません',
  'not-found': 'プリセットが見つかりません',
  'invalid-draft': '設定が正しくありません',
};

export const formatNumber = (v: number): string => (Math.abs(v) >= 100 ? String(Math.round(v)) : String(Math.round(v * 100) / 100));
