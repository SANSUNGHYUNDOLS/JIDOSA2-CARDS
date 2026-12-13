/* 시각은 이 함수로만 얻는다(시험 때 window.CLAUDE_STUB_NOW로 시계를 앞당긴다). 개발 규격 6장. */
export const now = () => (typeof window !== 'undefined' && window.CLAUDE_STUB_NOW ? window.CLAUDE_STUB_NOW() : Date.now());
