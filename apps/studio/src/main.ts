import { MemoryStorage, createIndexedDbBackend, type AutosaveBackend, type KeyValueStorage } from '@rhizochroma/format';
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
  let backend: AutosaveBackend | undefined;
  if (typeof indexedDB !== 'undefined') backend = createIndexedDbBackend('rhizochroma', 'autosave');
  const ctrl = new StudioController({ presetStorage: storage, prefsStorage: storage, ...(backend ? { backend } : {}) });
  if (backend) {
    try {
      const saved = await backend.load();
      if (saved) ctrl.restore(saved);
    } catch {
      /* 復元に失敗しても、新しいプロジェクトで起動する */
    }
  }
  mountApp(document.getElementById('app')!, ctrl);
}

void boot();
