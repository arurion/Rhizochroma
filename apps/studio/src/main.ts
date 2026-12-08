import { MemoryStorage, createIndexedDbWorkspaceBackend, type KeyValueStorage } from '@rhizochroma/format';
import { mountApp } from './app';
import { StudioController } from './controller';
import './styles.css';

/** localStorage が使えない (プライベートモード等) 場合はメモリに退避する。 */
function pickStorage(): KeyValueStorage {
  try {
    const probe = '__rhizochroma_probe__';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    return window.localStorage;
  } catch {
    return new MemoryStorage();
  }
}

async function boot(): Promise<void> {
  const storage = pickStorage();
  const workspace = typeof indexedDB !== 'undefined' ? createIndexedDbWorkspaceBackend() : undefined;
  const ctrl = new StudioController({ presetStorage: storage, prefsStorage: storage, ...(workspace ? { workspace } : {}) });
  // 複数プロジェクトの索引を読み、アクティブなプロジェクトを復元する (旧版の自動保存があれば最初のプロジェクトへ移行)
  await ctrl.init();
  mountApp(document.getElementById('app')!, ctrl);
}

void boot();
