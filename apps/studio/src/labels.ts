import type { DynamicsParams, PenModel } from '@rhizochroma/core';

export const MODEL_LABEL: Record<PenModel, string> = {
  Velvet: '毛筆',
  Rococo: '払い筆',
  Meteor: 'ペン',
  Cobalt: '鉛筆',
};

export const PARAM_LABEL: Record<keyof DynamicsParams, string> = {
  speedRef: '太さが変わる速さの基準 (px/秒)',
  initialSpeed: '描き始めの速さ (px/秒)',
  minMult: '細さの下限 (倍率)',
  swingMult: '太さの振れ幅 (倍率)',
  exponent: '速さへの反応 (指数)',
  gainMult: '太さの増え方 (倍率)',
  floorRatio: '最低の太さ (比率)',
  taperRatio: '払いの長さ (全長比)',
  taperMaxPx: '払いの最大長 (px)',
  tipMinWidth: '払い先の太さ (px)',
  velWeight: '払い判定: 速さの重み',
  accelWeight: '払い判定: 加速の重み',
  jerkWeight: '払い判定: 弾きの重み',
  velRef: '払い判定: 速さの基準 (px/秒)',
  accelRef: '払い判定: 加速度の基準 (px/秒²)',
  jerkRef: '払い判定: 躍度の基準 (px/秒³)',
  liveRatio: '描画中に先行して細らせる割合',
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
  velWeight: 0.01,
  accelWeight: 0.01,
  jerkWeight: 0.01,
  velRef: 10,
  accelRef: 100,
  jerkRef: 1000,
  liveRatio: 0.01,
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
