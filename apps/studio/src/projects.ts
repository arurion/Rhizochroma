import type { StudioController } from './controller';
import { clear, h } from './dom';
import { icon } from './icons';
import { iconButton, textButton } from './widgets';

export interface ProjectsHelpers {
  toast(message: string): void;
  confirm(message: string): boolean;
}

export interface ProjectsDialog {
  el: HTMLElement;
  open(): void;
  close(): void;
  readonly isOpen: boolean;
  update(reason: string): void;
}

const fmt = (t: number): string =>
  t > 0 ? new Date(t).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';

/** プロジェクトの切り替え・新規作成・名前変更・複製・削除 (ファイルを経由しない。IndexedDB に複数保存)。 */
export function createProjects(ctrl: StudioController, helpers: ProjectsHelpers): ProjectsDialog {
  let renamingId: number | null = null;
  const list = h('div', { class: 'rows', role: 'list' });
  const newBtn = textButton('新しいプロジェクト', async () => {
    const m = await ctrl.createProject('');
    if (m) {
      helpers.toast(`「${m.name}」を作りました`);
      api.close();
    }
  }, { primary: true, icon: 'plus' });

  const render = (): void => {
    clear(list);
    for (const p of ctrl.projects) {
      const active = p.id === ctrl.activeProjectId;
      if (renamingId === p.id) {
        const input = h('input', { class: 'text-input', type: 'text', value: p.name, 'aria-label': 'プロジェクト名', maxlength: 80, autocomplete: 'off' });
        const commit = async (): Promise<void> => {
          const ok = await ctrl.renameProject(p.id, input.value);
          if (!ok) helpers.toast('名前を入力してください');
          renamingId = null;
          render();
        };
        input.addEventListener('keydown', (e) => {
          if ((e as KeyboardEvent).key === 'Enter') void commit();
          if ((e as KeyboardEvent).key === 'Escape') {
            e.stopPropagation();
            renamingId = null;
            render();
          }
        });
        list.append(
          h('div', { class: 'row has-actions project-item is-renaming', 'data-id': p.id, role: 'listitem' }, input, iconButton('check', '名前を決定', () => void commit()), iconButton('close', '名前の変更をやめる', () => {
            renamingId = null;
            render();
          })),
        );
        queueMicrotask(() => input.focus());
        continue;
      }
      const row = h(
        'div',
        { class: `row has-actions project-item${active ? ' is-selected' : ''}`, 'data-id': p.id, role: 'listitem', 'aria-current': active ? 'true' : null },
        h('button', { class: 'row-hit', type: 'button' }, h('span', { class: 'row-main' }, p.name), h('span', { class: 'row-sub' }, active ? '開いています' : fmt(p.updatedAt))),
        iconButton('edit', `${p.name} の名前を変える`, () => {
          renamingId = p.id;
          render();
        }),
        iconButton('copy', `${p.name} を複製`, async () => {
          const m = await ctrl.duplicateProject(p.id);
          if (m) helpers.toast(`「${m.name}」を作りました`);
        }),
        iconButton('trash', `${p.name} を削除`, async () => {
          const last = ctrl.projects.length === 1;
          const msg = `「${p.name}」を削除しますか?\nこのプロジェクトの内容はすべて失われ、元に戻せません。${last ? '\n(最後の 1 件なので、空の新しいプロジェクトに置き換わります)' : ''}`;
          if (!helpers.confirm(msg)) return;
          if (await ctrl.deleteProject(p.id)) helpers.toast('削除しました');
        }),
      );
      row.querySelectorAll('.icon-btn').forEach((b) => b.addEventListener('click', (e) => e.stopPropagation()));
      row.addEventListener('click', async () => {
        if (active) return api.close();
        if (await ctrl.switchProject(p.id)) {
          helpers.toast(`「${ctrl.activeProject?.name ?? ''}」を開きました`);
          api.close();
        }
      });
      list.append(row);
    }
  };

  const closeBtn = iconButton('close', '閉じる', () => api.close());
  const sheet = h(
    'section',
    { class: 'sheet glass is-active', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'projects-title' },
    h('div', { class: 'sheet-head' }, h('h2', { id: 'projects-title', class: 'pane-title on-glass-text' }, 'プロジェクト'), closeBtn),
    h('div', { class: 'sheet-body content' }, h('p', { class: 'summary' }, '作業内容はこの端末のブラウザに自動保存されます。ファイルを経由せずに切り替えられます。'), h('div', { class: 'btn-row' }, newBtn), list),
  );
  const scrim = h('div', { class: 'scrim' });
  scrim.addEventListener('click', () => api.close());
  const el = h('div', { class: 'modal', hidden: true }, scrim, sheet);
  el.addEventListener('keydown', (e) => {
    if ((e as KeyboardEvent).key === 'Escape') api.close();
  });
  let previouslyFocused: Element | null = null;
  const api: ProjectsDialog = {
    el,
    get isOpen() {
      return !el.hidden;
    },
    open() {
      previouslyFocused = document.activeElement;
      renamingId = null;
      render();
      el.hidden = false;
      closeBtn.focus();
    },
    close() {
      renamingId = null;
      el.hidden = true;
      (previouslyFocused as HTMLElement | null)?.focus?.();
    },
    update(reason) {
      if (!el.hidden && (reason === 'project' || reason === 'workspace')) render();
    },
  };
  void icon;
  return api;
}
