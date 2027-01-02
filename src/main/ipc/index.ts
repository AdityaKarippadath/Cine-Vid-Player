import { registerFileIpc } from './fileIpc';
import { registerLibraryIpc } from './libraryIpc';
import { registerMediaIpc } from './mediaIpc';
import { registerPowerIpc } from './powerIpc';
import { registerStoreIpc } from './storeIpc';
import { registerUpdateIpc } from './updateIpc';
import { registerWindowIpc } from './windowIpc';

export function registerAllIpcHandlers(): void {
  registerWindowIpc();
  registerFileIpc();
  registerStoreIpc();
  registerLibraryIpc();
  registerMediaIpc();
  registerPowerIpc();
  registerUpdateIpc();
}
