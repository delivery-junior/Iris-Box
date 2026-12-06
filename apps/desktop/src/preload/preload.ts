// preload 진입 파일 (sandbox 안에서 돈다). 로직은 bridge.ts 에 있다.
import { contextBridge, ipcRenderer } from 'electron';
import { installBridge, type IpcLike, type PostWindowLike } from './bridge.ts';

installBridge(
  ipcRenderer as unknown as IpcLike,
  contextBridge,
  window as unknown as PostWindowLike
);
