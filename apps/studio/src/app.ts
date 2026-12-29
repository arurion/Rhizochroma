import { NOTDEF_KEY } from '@rhizochroma/format';
import { CanvasView } from './canvasView';
import type { StudioController } from './controller';
import { h } from './dom';
import { icon } from './icons';
import { createHelp } from './help';
import { createLeftPane, createRightPane } from './panels';
import { createProjects } from './projects';
import { createSettings } from './settings';
import { iconButton } from './widgets';

const COMPACT_QUERY = '(max-width: 1024px)';

export interface MountedApp {
  destroy(): void;
}

/** アプリ全体を 1 つのウィンドウとして組み立てる (上: ヘッダー、左: 文字、中央: キャンバス、右: 道具と画数)。 */
export function mountApp(root: HTMLElement, ctrl: StudioController): MountedApp {
  let drawer: 'left' | 'right' | null = null;
  const mq = typeof matchMedia === 'function' ? matchMedia(COMPACT_QUERY) : null;
  const isCompact = (): boolean => mq?.matches ?? false;

  // ---- トースト ----
  const toastEl = h('div', { class: 'toast glass is-active on-glass-text', role: 'status', 'aria-live': 'polite' });
  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  const toast = (message: string): void => {
    toastEl.textContent = message;
    toastEl.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2600);
  };

  const view = new CanvasView(ctrl);
  const helpers = {
    toast,
    confirm: (m: string) => window.confirm(m),
    openSettings: () => settings.open(),
    openProjects: () => projects.open(),
    toggleAnimation: () => {
      if (view.playing) view.stopAnimation();
      else if (!view.startAnimation()) toast('再生する画がありません');
      else if (isCompact()) setDrawer(null);
    },
    closeDrawer: () => {
      if (isCompact()) setDrawer(null);
    },
  };
  const left = createLeftPane(ctrl, helpers);
  const right = createRightPane(ctrl, helpers);
  // 操作ヘルプ: 詳細設定の見出しのボタンか、PC の ? キーで開く。開いている間は、背面のダイアログを触れなくする (inert)
  const help = createHelp({
    onToggle: (open) => {
      settings.el.toggleAttribute('inert', open);
      projects.el.toggleAttribute('inert', open);
    },
  });
  const settings = createSettings(ctrl, { toast, confirm: (m) => window.confirm(m), openHelp: () => help.open() });
  const projects = createProjects(ctrl, { toast, confirm: (m) => window.confirm(m) });
  view.onPlayingChange = (on) => right.setPlaying(on);

  // ---- ヘッダー ----
  const title = h('h1', { class: 'title on-glass-text' });
  const undoBtn = iconButton('undo', '元に戻す', () => ctrl.undo());
  const redoBtn = iconButton('redo', 'やり直す', () => ctrl.redo());
  const xrayBtn = iconButton('xray', 'X-Ray (輪郭と制御点)', () => ctrl.setPrefs({ xray: !ctrl.prefs.xray }));
  const leftBtn = h('button', { class: 'nav-btn', type: 'button', 'aria-label': '文字' }, icon('type'), h('span', { class: 'nav-label' }, '文字'));
  const rightBtn = h('button', { class: 'nav-btn', type: 'button', 'aria-label': '道具と画数' }, icon('brush'), h('span', { class: 'nav-label' }, '道具/画数'));
  leftBtn.addEventListener('click', () => (isCompact() ? setDrawer(drawer === 'left' ? null : 'left') : ctrl.setPrefs({ leftCollapsed: !ctrl.prefs.leftCollapsed })));
  rightBtn.addEventListener('click', () => (isCompact() ? setDrawer(drawer === 'right' ? null : 'right') : ctrl.setPrefs({ rightCollapsed: !ctrl.prefs.rightCollapsed })));
  const header = h('header', { class: 'header glass' }, leftBtn, title, undoBtn, redoBtn, xrayBtn, rightBtn);

  const scrim = h('div', { class: 'scrim drawer-scrim', hidden: true });
  scrim.addEventListener('click', () => setDrawer(null));
  const workspace = h('main', { class: 'workspace' }, left.el, view.el, right.el);
  const app = h('div', { class: 'app' }, header, workspace, scrim, settings.el, projects.el, help.el, toastEl);
  root.replaceChildren(app);

  function setDrawer(next: 'left' | 'right' | null): void {
    drawer = next;
    syncLayout();
  }

  function syncLayout(): void {
    const p = ctrl.prefs;
    app.dataset.compact = String(isCompact());
    app.dataset.drawer = drawer ?? 'none';
    app.dataset.leftCollapsed = String(!isCompact() && p.leftCollapsed);
    app.dataset.rightCollapsed = String(!isCompact() && p.rightCollapsed);
    document.documentElement.dataset.glass = p.glass ? 'on' : 'off';
    scrim.hidden = !(isCompact() && drawer !== null);
    left.el.toggleAttribute('inert', isCompact() ? drawer !== 'left' : p.leftCollapsed);
    right.el.toggleAttribute('inert', isCompact() ? drawer !== 'right' : p.rightCollapsed);
    leftBtn.setAttribute('aria-expanded', String(isCompact() ? drawer === 'left' : !p.leftCollapsed));
    rightBtn.setAttribute('aria-expanded', String(isCompact() ? drawer === 'right' : !p.rightCollapsed));
    xrayBtn.setAttribute('aria-pressed', String(p.xray));
  }

  function syncHeader(): void {
    const c = ctrl.currentCanvas;
    title.textContent = ctrl.currentKey === NOTDEF_KEY ? '.notdef (未定義)' : c.unicode === null ? `${c.label}  ${ctrl.currentKey.startsWith('vs:') ? '異体字' : '合字'}` : `${c.label}  ${ctrl.currentKey}`;
    undoBtn.disabled = !ctrl.canUndo;
    redoBtn.disabled = !ctrl.canRedo;
  }

  const unsub = ctrl.subscribe((reason) => {
    view.onController(reason);
    left.update(reason);
    right.update(reason);
    settings.update(reason);
    projects.update(reason);
    if (reason === 'prefs' || reason === 'project') {
      syncLayout();
      if (reason === 'prefs') view.layout();
    }
    if (reason === 'sketchFailed') {
      const why = ctrl.sketchFailureReason;
      toast(
        why === 'too-far'
          ? '描き直せませんでした: 元の線から離れすぎています。直したい線の近くから描き始め、近くで終えてください'
          : why === 'same-spot'
            ? '描き直せませんでした: 始点と終点が同じ場所です。直したい区間の両端を通るように描いてください'
            : '描き直せませんでした: 線が短すぎます。もう少し長く描いてください',
      );
    }
    syncHeader();
  });

  // ---- キーボード・ライフサイクル ----
  const onKey = (e: KeyboardEvent): void => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) ctrl.redo();
      else ctrl.undo();
    } else if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      ctrl.redo();
    } else if (e.key.startsWith('Arrow') && !mod && !e.altKey && ctrl.pathEditTargetId !== null && !projects.isOpen && !settings.isOpen && !help.isOpen) {
      // 形を整えるモード: 矢印キーで線全体を微調整 (Shift で 10 倍)。連続した微調整は 1 回の Undo にまとまる
      const step = e.shiftKey ? 10 : 1;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      e.preventDefault();
      ctrl.nudgeStroke(ctrl.pathEditTargetId, dx, dy);
    } else if (e.key === '?' && !mod && !e.altKey) {
      // ? (Shift + /): 操作ヘルプ。開いていれば閉じる
      e.preventDefault();
      if (help.isOpen) help.close();
      else help.open();
    } else if (e.key === 'Escape') {
      if (help.isOpen) help.close();
      else if (projects.isOpen) projects.close();
      else if (settings.isOpen) settings.close();
      else if (view.playing) view.stopAnimation();
      else if (ctrl.pathEditTargetId !== null) ctrl.togglePathEdit(ctrl.pathEditTargetId);
      else if (ctrl.sketchTargetId !== null) ctrl.toggleSketchEdit(ctrl.sketchTargetId);
      else if (drawer) setDrawer(null);
    }
  };
  const onHide = (): void => void ctrl.flush();
  const onMq = (): void => {
    drawer = null;
    syncLayout();
    view.layout();
  };
  document.addEventListener('keydown', onKey);
  window.addEventListener('pagehide', onHide);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && onHide());
  mq?.addEventListener?.('change', onMq);

  syncLayout();
  syncHeader();
  view.mount();

  return {
    destroy() {
      unsub();
      view.destroy();
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('pagehide', onHide);
      mq?.removeEventListener?.('change', onMq);
    },
  };
}
