import { buildStrokeOutline, type PathCommand } from '@rhizochroma/core';
import { activeStrokes, type Canvas, type Stroke } from '@rhizochroma/format';

/** 小数 `digits` 桁で丸め、末尾のゼロと -0 を除く。 */
export function formatNumber(v: number, digits = 3): string {
  const r = Number(v.toFixed(digits));
  return Object.is(r, -0) || r === 0 ? '0' : String(r);
}

/** PathCommand[] → SVG の path 属性 `d`。 */
export function pathToSvgD(cmds: readonly PathCommand[], digits = 3): string {
  const f = (v: number) => formatNumber(v, digits);
  const parts: string[] = [];
  for (const c of cmds) {
    switch (c.type) {
      case 'M':
        parts.push(`M${f(c.x)} ${f(c.y)}`);
        break;
      case 'L':
        parts.push(`L${f(c.x)} ${f(c.y)}`);
        break;
      case 'C':
        parts.push(`C${f(c.cp1x)} ${f(c.cp1y)} ${f(c.cp2x)} ${f(c.cp2y)} ${f(c.x)} ${f(c.y)}`);
        break;
      case 'Z':
        parts.push('Z');
        break;
    }
  }
  return parts.join('');
}

/** 確定輪郭。キャッシュが無ければ rawPoints + options から確定モードで再構築する。 */
export function strokeOutline(stroke: Stroke): PathCommand[] {
  return stroke.cachedOutline ?? buildStrokeOutline(stroke.rawPoints, stroke.options, { final: true, simplify: true });
}

const escapeAttr = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** CSS の色として安全なものだけを通す (属性への注入防止)。それ以外は黒。 */
export function safeColor(color: string): string {
  return /^#[0-9a-fA-F]{3,8}$/.test(color) || /^[a-zA-Z]{1,20}$/.test(color) ? color : '#000000';
}

export interface SvgOptions {
  /** 出力サイズ [px]。viewBox は常に EM スクエア `0 0 1000 1000` (既定 1000) */
  size?: number;
  /** 非表示ストロークも含める (既定 false) */
  includeHidden?: boolean;
  /** ストロークの色の代わりに単色で塗る (例: フォント用の黒一色) */
  color?: string;
  digits?: number;
}

/** 1 文字 (キャンバス) の**採用中の案**を EM スクエアの SVG として出力する。ストロークごとに 1 つの `<path>`。 */
export function canvasToSvg(canvas: Canvas, opts: SvgOptions = {}): string {
  const size = opts.size ?? 1000;
  const paths = activeStrokes(canvas)
    .filter((s) => opts.includeHidden || s.visible)
    .map((s) => {
      const d = pathToSvgD(strokeOutline(s), opts.digits ?? 3);
      return d === '' ? '' : `<path id="stroke-${s.id}" fill="${safeColor(opts.color ?? s.color)}" d="${d}"/>`;
    })
    .filter((p) => p !== '');
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" width="${size}" height="${size}"` +
    ` role="img" aria-label="${escapeAttr(canvas.label)}">${paths.join('')}</svg>`
  );
}
