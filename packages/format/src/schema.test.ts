import { describe, expect, it } from 'vitest';
import { FORMAT_VERSION, createProject, validateProject, type Project, activeStrokes } from './schema';
import { ProjectStore } from './store';
import { rng, strokeInput } from './testUtil';

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

function sampleProject(): Project {
  const store = new ProjectStore(createProject({ now: '2026-12-05T00:00:00Z' }), { now: () => 1733300000000 });
  const key = store.ensureGlyph(0x20bb7);
  const rand = rng(41);
  store.addStroke(key, strokeInput(rand, 'Velvet'));
  store.addStroke(key, strokeInput(rand, 'Rococo'));
  store.addStroke(store.ensureGlyph(0x3042), strokeInput(rand, 'Meteor'));
  return store.project;
}

const errorsOf = (v: unknown): string[] => {
  const r = validateProject(v);
  return r.ok ? [] : r.errors;
};

describe('schema', () => {
  it('createProject は有効で、.notdef (unicode: null) を持つ', () => {
    const p = createProject();
    expect(p.formatVersion).toBe(FORMAT_VERSION);
    expect(p.canvases['.notdef']).toMatchObject({ unicode: null, deletedAt: null, activeVariantId: 1 });
    expect(p.canvases['.notdef']!.variants).toEqual([{ id: 1, name: '案1', deletedAt: null, strokes: [] }]);
    expect(p.nextVariantId).toBe(2);
    expect(validateProject(clone(p)).ok).toBe(true);
  });

  it('非 BMP (U+20BB7) を含むプロジェクトが JSON を経由しても検証を通り、同一になる', () => {
    const p = sampleProject();
    expect(Object.keys(p.canvases)).toEqual(['.notdef', 'U+20BB7', 'U+3042']);
    const r = validateProject(clone(p));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value).toEqual(p);
      expect(r.warnings).toEqual([]);
      expect(r.value.canvases['U+20BB7']!.unicode).toBe(0x20bb7);
      expect(r.value.canvases['U+20BB7']!.label).toBe('𠮷');
    }
  });

  it('キーと unicode の不整合・非正規キー・サロゲート・.notdef の unicode を拒否する', () => {
    const base = clone(sampleProject());
    const mismatch = clone(base);
    mismatch.canvases['U+20BB7']!.unicode = 0x3042;
    expect(errorsOf(mismatch).join('\n')).toMatch(/unicode: must be 134071/);

    for (const bad of ['u+3042', 'U+03042', 'U+D800', 'U+110000', 'あ']) {
      const p = clone(base);
      p.canvases[bad] = { ...p.canvases['U+3042']!, unicode: 0 };
      expect(errorsOf(p).join('\n')).toMatch(/key must be/);
    }

    const nd = clone(base);
    nd.canvases['.notdef']!.unicode = 0x41 as never;
    expect(errorsOf(nd).join('\n')).toMatch(/unicode: must be null/);
  });

  it('ストローク ID がプロジェクト内で重複していたら拒否する (キャンバスをまたいでも)', () => {
    const p = clone(sampleProject());
    activeStrokes(p.canvases['U+3042']!)[0]!.id = activeStrokes(p.canvases['U+20BB7']!)[0]!.id;
    expect(errorsOf(p).join('\n')).toMatch(/duplicate stroke id/);
  });

  it('.notdef が無ければ補い、nextStrokeId が不足していれば補正する (warning)', () => {
    const p = clone(sampleProject());
    delete (p.canvases as Record<string, unknown>)['.notdef'];
    p.nextStrokeId = 1;
    const r = validateProject(p);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.canvases['.notdef']).toBeDefined();
      expect(r.value.nextStrokeId).toBe(4);
      expect(r.warnings.join('\n')).toMatch(/\.notdef/);
      expect(r.warnings.join('\n')).toMatch(/nextStrokeId/);
    }
  });

  it('壊れた・閉じていない cachedOutline は捨てる (rawPoints から再構築できる)', () => {
    const p = clone(sampleProject());
    const s = activeStrokes(p.canvases['U+20BB7']!)[0]!;
    s.cachedOutline = s.cachedOutline!.slice(0, -1); // Z を落とす
    const r = validateProject(p);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(activeStrokes(r.value.canvases['U+20BB7']!)[0]!.cachedOutline).toBeUndefined();
      expect(r.warnings.join('\n')).toMatch(/cachedOutline/);
    }
  });

  it('rawPoints / options の誤りは具体的なパスつきで報告する', () => {
    const badPoint = clone(sampleProject());
    (activeStrokes(badPoint.canvases['U+3042']!)[0]!.rawPoints[2] as unknown as { x: unknown }).x = 'nope';
    expect(errorsOf(badPoint).join('\n')).toMatch(/strokes\[0\]\.rawPoints\[2\]/);

    const badModel = clone(sampleProject());
    (activeStrokes(badModel.canvases['U+3042']!)[0]!.options as unknown as { model: string }).model = 'Nope';
    expect(errorsOf(badModel).join('\n')).toMatch(/options\.model/);

    const noWidth = clone(sampleProject());
    delete (activeStrokes(noWidth.canvases['U+3042']!)[0]!.options as unknown as { baseWidth?: number }).baseWidth;
    expect(errorsOf(noWidth).join('\n')).toMatch(/baseWidth/);
  });

  it('options: mode はモデルに整合させ、dynamics の欠落・範囲外は既定値/クランプで補う', () => {
    const p = clone(sampleProject());
    const o = activeStrokes(p.canvases['U+3042']!)[0]!.options as unknown as Record<string, unknown>;
    o.mode = 'uniform'; // Meteor なのに食い違い
    o.dynamics = { speedRef: -5, gainMult: 'x' };
    const r = validateProject(p);
    expect(r.ok).toBe(true);
    if (r.ok) {
      const fixed = activeStrokes(r.value.canvases['U+3042']!)[0]!.options;
      expect(fixed.mode).toBe('pen');
      expect(fixed.dynamics.speedRef).toBe(200);
      expect(fixed.dynamics.gainMult).toBe(1.8);
    }
  });

  it('ルート・メタデータ・版・種別の誤りを拒否する', () => {
    expect(errorsOf(null)[0]).toMatch(/root/);
    expect(errorsOf({ ...clone(createProject()), formatVersion: '2.0.0' }).join()).toMatch(/formatVersion/);
    expect(errorsOf({ ...clone(createProject()), projectType: 'poster' }).join()).toMatch(/projectType/);
    expect(errorsOf({ ...clone(createProject()), metadata: {} }).join()).toMatch(/metadata/);
    expect(errorsOf({ ...clone(createProject()), canvases: [] }).join()).toMatch(/canvases/);
  });

  it('penPresets は正規化され、壊れた項目は warning つきで捨てる', () => {
    const p = clone(sampleProject()) as unknown as Record<string, unknown>;
    p.penPresets = [{ id: 1000, name: 'Mine', model: 'Cobalt', baseWidth: 4, smoothing: 2 }, { nope: true }];
    const r = validateProject(p);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.penPresets?.map((x) => x.name)).toEqual(['Mine']);
      expect(r.warnings.join()).toMatch(/penPresets/);
    }
  });
});
