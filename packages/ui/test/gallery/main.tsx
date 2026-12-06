// 부품 모음을 브라우저에 그린다 (build.mjs 가 묶는다). 주소 끝 #drawer · #modal 이면 그 창을 연 채로.
import { createRoot } from 'react-dom/client';
import '@iris-box/ui/base.css';
import { Gallery, type GalleryOpen } from './Gallery.tsx';

const hash = window.location.hash.slice(1);
const open: GalleryOpen = hash === 'drawer' || hash === 'modal' ? hash : 'none';
createRoot(document.getElementById('root') as HTMLElement).render(
  <Gallery initialOpen={open} />
);
