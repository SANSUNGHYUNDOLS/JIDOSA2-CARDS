/* 손글씨 판·타이핑 칸 바깥을 톡 누르면 떠올리기로(사용자 요청 2026-12-17 01:20·01:25, 제작 지시 01:34).
   위쪽 '떠올리기' 탭을 누른 것과 같다: 다음 문항도 떠올리기로 열리고, 쓴 글씨·친 글은 그 물음에 남아 탭을 다시 누르면 보인다.
   손가락·S펜으로 짧게 누른 것만 센다(PC 마우스는 그대로). 단추·입력 칸·위 머리·아래 막대·창, 판(24px)·입력 칸(12px) 둘레는 뺀다.
   넓은 화면에서 판·칸이 오른쪽 칸(.wpad)에 있으면 그 칸 전체가 안쪽(2026-12-20).
   손바닥 거르기: 펜으로 쓰거나 펜이 떠 있던 뒤 PEN_GAP ms 안의 손가락, 넓게 닿은 손, 두 손가락, 끌기(화면 넘기기)·길게 누르기. */
import {S, ACT, $, toast} from './ui.js';

const MOVE = 10, HOLD = 500, WIDE = 36, PEN_GAP = 1000;
/** 누르면 안 바뀌는 것(단추·입력·고르는 줄). */
const KEEP = '.ans.hon, .wpad, .ink, .write, .solve, .seg, button, a, input, textarea, select, label, summary, [data-act], [data-chg], [contenteditable], [role=button], [tabindex]';
let g = null, tap = null, lastPen = -1e9;
const downs = new Set(); // 지금 닿아 있는 손가락
const now = () => performance.now();
const wide = e => (e.width || 0) > WIDE || (e.height || 0) > WIDE;

/** 지금 열려 있는 손글씨 판이나 타이핑 칸과 그 둘레 여유(px). 판 가장자리 가까이는 글씨 끝·점일 수 있다. 없으면 null. */
function openBox() {
  if (S.view !== 'card' || !S.card || S.sheet) return null;
  const el = S.solve === 'hand' ? $('#inkpad') : S.solve === 'type' ? $('#ta') : null;
  return el ? {el, near: S.solve === 'hand' ? 24 : 12} : null;
}

document.addEventListener('pointerdown', e => {
  const pen = e.pointerType === 'pen', touch = e.pointerType === 'touch', t = now();
  if (touch) downs.add(e.pointerId);
  if (g && g.id !== e.pointerId) { g.bad = true; return; } // 두 번째 손가락·펜
  const near = t - lastPen < PEN_GAP; // 펜을 막 쓰거나 띄우고 있었음
  if (pen) lastPen = t;
  if (!pen && !touch) { g = null; return; }
  const sel = getSelection();
  g = {id: e.pointerId, type: e.pointerType, x: e.clientX, y: e.clientY, t,
    bad: !openBox() || (touch && (near || wide(e) || downs.size > 1)) || (!!sel && !sel.isCollapsed)}; // 글을 고른 채 누르면 고르기만 풂
}, true);
document.addEventListener('pointermove', e => {
  if (e.pointerType === 'pen') lastPen = now();
  if (!g || e.pointerId !== g.id) return;
  if (Math.hypot(e.clientX - g.x, e.clientY - g.y) > MOVE || (g.type === 'touch' && wide(e))) g.bad = true;
}, true);
document.addEventListener('pointerup', e => {
  if (e.pointerType === 'pen') lastPen = now();
  downs.delete(e.pointerId);
  if (!g || e.pointerId !== g.id) return;
  tap = !g.bad && now() - g.t < HOLD ? {type: g.type, x: e.clientX, y: e.clientY, t: now()} : null;
  g = null;
}, true);
document.addEventListener('pointercancel', e => { downs.delete(e.pointerId); if (g && e.pointerId === g.id) { g = null; tap = null; } }, true); // 화면을 넘기기 시작함

/* 바꾸기는 톡 뒤에 오는 click에서 한다(먼저 바꾸면 다시 그린 화면의 단추가 그 click을 받을 수 있음). */
document.addEventListener('click', e => {
  const tp = tap; tap = null;
  if (!tp || now() - tp.t > 800 || Math.hypot(e.clientX - tp.x, e.clientY - tp.y) > 16) return;
  const box = openBox(), el = e.target instanceof Element ? e.target : e.target?.parentElement;
  if (!box || !el || !el.closest('#app .card') || el.closest(KEEP)) return;
  const r = box.el.getBoundingClientRect(), n = box.near;
  if (e.clientX > r.left - n && e.clientX < r.right + n && e.clientY > r.top - n && e.clientY < r.bottom + n) return;
  ACT.solve({dataset: {v: 'recall'}});
  toast('떠올리기로 바꿨어요', 2000);
});
