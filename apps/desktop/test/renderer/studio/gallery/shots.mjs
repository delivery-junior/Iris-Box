// 화면 비교에서 찍을 Studio 화면 (docs/WORK-BREAKDOWN.md WP-13: 기능 목록, 기능 편집(동작 구획), 샌드박스, "직접 수정됨" 카드, 로그, 방 화면, Iris-EX 로그,
// 그리고 봇 프로젝트가 없을 때의 빈 화면과 새 봇 만들기 창).
// 각 화면은 main.tsx 가 그리고 필요한 클릭을 마친 뒤 body 에 data-gallery-ready 를 단다.
export const STUDIO_SHOTS = [
  { name: 'studio-features', hash: '#features' },
  { name: 'studio-editor', hash: '#editor' },
  { name: 'studio-sandbox', hash: '#sandbox' },
  { name: 'studio-hand-edited', hash: '#hand-edited' },
  { name: 'studio-logs', hash: '#logs' },
  // Iris-EX 0.3.0 에 연결된 방 화면(전체 방 목록 · 멤버 역할 · 닉네임 변경 알림), 로그 화면의 Iris-EX 로그
  { name: 'studio-rooms', hash: '#rooms' },
  { name: 'studio-iris-logs', hash: '#iris-logs' },
  // 봇 프로젝트가 없을 때 (새 봇 만들기 · 기존 폴더 열기), 새 봇 만들기 창
  { name: 'studio-projects-empty', hash: '#projects-empty' },
  { name: 'studio-project-create', hash: '#project-create' },
];
