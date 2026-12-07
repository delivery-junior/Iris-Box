// 화면 낭독기가 읽는 글: 글자는 그대로, 아이콘만 두는 상태(role="img")는 그 이름(aria-label)으로, 장식(aria-hidden)은 뺀다.
// 상태를 글자 대신 아이콘으로 바꾼 곳도 테스트가 "같은 뜻"을 읽게 한다 (textContent 는 아이콘의 이름을 읽지 못한다).
export function a11yText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
  if (!(node instanceof Element)) return '';
  if (node.getAttribute('aria-hidden') === 'true') return '';
  if (node.getAttribute('role') === 'img') {
    return node.getAttribute('aria-label') ?? '';
  }
  return Array.from(node.childNodes, a11yText).join('');
}
