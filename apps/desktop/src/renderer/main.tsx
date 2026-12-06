// 화면 진입 파일.
import '@iris-box/ui/base.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import type { BridgedWindow } from './rpc/connect.ts';
import { Root } from './shell/Root.tsx';

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <Root target={window as unknown as BridgedWindow} />
  </StrictMode>
);
