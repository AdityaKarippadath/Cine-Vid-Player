import { registerFileIpc } from './fileIpc';
import { registerLibraryIpc } from './libraryIpc';
import { registerPowerIpc } from './powerIpc';
import { registerStoreIpc } from './storeIpc';
import { registerUpdateIpc } from './updateIpc';
import { registerWindowIpc } from './windowIpc';

export function registerAllIpcHandlers(): void {
  registerWindowIpc();
  registerFileIpc();
  registerStoreIpc();
  registerLibraryIpc();
  registerPowerIpc();
  registerUpdateIpc();
}
