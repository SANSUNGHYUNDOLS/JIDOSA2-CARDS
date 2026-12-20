/* 손글씨 판(사용자 요청 2026-12-16 23:39, 제작 지시 2026-12-17 00:06·00:13 '손글씨도 같이').
   S펜(PC는 마우스)으로만 쓰고, 손가락으로는 화면을 넘긴다(넓게 닿거나 펜을 쓰는 중이면 손바닥으로 보고 무시). 손가락 쓰기·손글씨 AI 채점은 넣지 않음.
   물음마다 따로, 정답을 열면 빨간 펜. 지우개는 획 단위, 되돌리기, 모두 지우기. S펜 옆 단추(또는 지우개 끝)를 누른 채 그으면 지우개.
   점은 판 너비 기준(너비 = U)으로 두어 화면을 돌리거나 폴드를 펴도 같은 자리에 다시 그린다. 그 문항을 푸는 동안만 S.card.ink에 남는다.
   넓은 화면(960 이상)에서는 오른쪽 칸(.wpad)에 놓여 그 칸 아래 끝까지 차고, 늘어나면 그 칸만 넘어간다(2026-12-20). */
import {S, ACT, $} from './ui.js';

const U = 10000, LINE = 0.055, HMAX = 4, ER = 14; // 너비 단위, 줄 간격(너비 기준), 최대 높이(너비 기준), 지우개 반지름(px)
let pad = null; // 지금 화면에 붙은 판 {c, si, el, cv, W, H, dpr, col, onChange, ro, box(오른쪽 칸 또는 null)}
let undo = {k: '', st: []}; // 되돌리기(지금 물음만, 저장하지 않음): 바꾸기 전 획 목록
let cur = null, scr = null, fling = 0, lastPen = 0, penOn = false;

/** 물음 si의 손글씨 {s: 획 목록, h: 높이(너비 기준, 0 = 아직)}. 획 {c: 'k' 검정 | 'r' 빨강, p: [[x, y, 압력%], …]}. */
export const inkOf = (c, si = c.si) => { const o = (c.ink ||= {}); return (o[si] ||= {s: [], h: 0}); };
export const inkHas = (c, si = c.si) => !!c?.ink?.[si]?.s?.length;
/** 다시 풀기: 그 물음의 손글씨를 지운다. */
export function inkDrop(c, si) { if (c.ink) delete c.ink[si]; if (undo.k === c.key + ':' + si) undo = {k: '', st: []}; }

/** wide: 넓은 화면 오른쪽 칸에 놓임(손가락은 판 칸만 넘김). */
export function inkHtml(c, wide) {
  const red = !!c.revealed, er = S.inkTool === 'erase', has = inkHas(c);
  return `<section class="ink${red ? ' red' : ''}" aria-label="손글씨"><div class="inkbar" role="toolbar" aria-label="손글씨 도구">
    <button type="button" data-act="inkPen" class="${er ? '' : 'on'}" aria-pressed="${!er}"><i class="dot"></i>${red ? '빨간 펜' : '펜'}</button><button type="button" data-act="inkErase" class="${er ? 'on' : ''}" aria-pressed="${er}">지우개</button><button type="button" data-act="inkUndo" aria-label="되돌리기">↶ 되돌리기</button><button type="button" data-act="inkClear"${has ? '' : ' disabled'}>모두 지우기</button><button type="button" data-act="inkMemo" class="mm"${has ? '' : ' disabled'}>메모에 붙이기</button></div>
    <div class="inkpad" id="inkpad"><canvas id="inkcv" aria-label="손글씨 판"></canvas><i class="ink-k"></i><i class="ink-r"></i><i class="ink-l"></i></div>
    <p class="inkn"${has ? ' hidden' : ''}>${red ? '빨간 펜으로 틀린 곳을 긋거나 고쳐 쓰세요.' : wide ? 'S펜으로 쓰세요. 손가락으로는 판이 넘어가요.' : 'S펜으로 쓰세요. 손가락으로는 화면이 넘어가요.'}</p></section>`;
}

/** renderCard 뒤에 부른다: 판 크기를 맞추고 그려 둔 획을 다시 그린다. onChange는 획이 바뀔 때(세션 저장). */
export function mountInk(c, onChange) {
  inkUnmount();
  const el = $('#inkpad'), cv = $('#inkcv'); if (!el || !cv) return;
  const k = c.key + ':' + c.si; if (undo.k !== k) undo = {k, st: []};
  pad = {c, si: c.si, el, cv, W: 0, H: 0, dpr: 1, col: null, onChange, ro: null, box: el.closest('.wpad')};
  size(); sync();
  // 너비가 바뀌거나(회전·폴드) 오른쪽 칸이 판보다 커지면(아래 막대가 바뀜) 다시 맞춘다
  pad.ro = new ResizeObserver(() => { if (pad && pad.el === el && el.isConnected && (Math.abs(el.clientWidth - pad.W) >= 1 || fillMin() > pad.H + 1)) size(); });
  pad.ro.observe(el); if (pad.box) pad.ro.observe(pad.box);
  cv.addEventListener('pointerdown', down);
  cv.addEventListener('pointermove', move);
  cv.addEventListener('pointerup', up);
  cv.addEventListener('pointercancel', up);
  cv.addEventListener('contextmenu', e => e.preventDefault()); // S펜 옆 단추·길게 누르기 메뉴 막기
}
export function inkUnmount() { pad?.ro?.disconnect(); pad = null; cur = null; scr = null; stopFling(); }

/** 오른쪽 칸(넓은 화면)이면 판이 그 칸 아래 끝까지 차는 높이(px), 아니면 0. */
function fillMin() {
  const b = pad?.box; if (!b) return 0;
  const br = b.getBoundingClientRect(), cr = pad.cv.getBoundingClientRect();
  return Math.max(0, Math.floor(b.clientHeight - (cr.top - br.top + b.scrollTop) - 2));
}
function size() {
  const {el, cv, c, si} = pad, ink = inkOf(c, si), W = el.clientWidth || 300;
  if (!ink.h) ink.h = Math.max(0.5, 260 / W);
  const fm = fillMin(); if (fm > ink.h * W + 1) ink.h = Math.min(HMAX, fm / W); // 오른쪽 칸: 아래 막대 위까지 채움
  const H = Math.round(ink.h * W), dpr = Math.min(3, window.devicePixelRatio || 1);
  Object.assign(pad, {W, H, dpr});
  cv.style.height = H + 'px'; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  redraw();
}
const probe = sel => getComputedStyle(pad.el.querySelector(sel)).color;
function redraw() {
  const {cv, W, H, dpr} = pad, g = cv.getContext('2d'), ink = inkOf(pad.c, pad.si);
  pad.col = {k: probe('.ink-k'), r: probe('.ink-r'), l: probe('.ink-l')};
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  g.strokeStyle = pad.col.l; g.lineWidth = 1; g.beginPath();
  for (let y = LINE * W; y < H - 1; y += LINE * W) { const yy = Math.round(y) + 0.5; g.moveTo(0, yy); g.lineTo(W, yy); }
  g.stroke();
  for (const s of ink.s) paint(g, s, 0, W, 0, 0, pad.col);
}
/** 굵기: 판 너비에 맞추고 압력으로 조금 바꾼다. */
const lw = (W, pr) => Math.max(1.4, Math.min(3.4, W * 0.0032)) * (0.55 + (pr ?? 50) * 0.009);
/** 획 s를 from번째 점부터 그린다(점 하나뿐이면 동그라미). W = 그릴 너비, (ox, oy) = 잘라 낸 시작(단위). */
function paint(g, s, from, W, ox, oy, col, wf = lw) {
  const k = W / U, P = s.p, X = i => (P[i][0] - ox) * k, Y = i => (P[i][1] - oy) * k;
  g.strokeStyle = g.fillStyle = s.c === 'r' ? col.r : col.k; g.lineCap = g.lineJoin = 'round';
  if (P.length === 1) { if (from === 0) { g.beginPath(); g.arc(X(0), Y(0), wf(W, P[0][2]) / 2 + 0.4, 0, Math.PI * 2); g.fill(); } return; }
  for (let i = Math.max(1, from); i < P.length; i++) { g.lineWidth = wf(W, P[i][2]); g.beginPath(); g.moveTo(X(i - 1), Y(i - 1)); g.lineTo(X(i), Y(i)); g.stroke(); }
}

function at(e) {
  const r = cur.rect, x = e.clientX - r.left, y = e.clientY - r.top;
  return [Math.round(x / pad.W * U), Math.round(y / pad.W * U), Math.round((e.pressure > 0 ? e.pressure : 0.5) * 100)];
}
/** 펜 끝이 닿아 있나: 끝(1)·지우개 끝(32), 옆 단추(2)만 잡혀도 누르는 힘이 있으면 닿은 것. */
const touching = e => (e.buttons & 33) !== 0 || ((e.buttons & 2) !== 0 && e.pressure > 0);
/** 지우개로 쓸 입력: S펜 옆 단추(2) 또는 지우개 끝(32·5). */
const sideBtn = e => (e.buttons & 34) !== 0 || e.button === 2 || e.button === 5;
function down(e) {
  if (!pad) return;
  if (e.pointerType === 'touch') { touchDown(e); return; }
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (e.pointerType === 'pen') { lastPen = performance.now(); if (!touching(e)) return; } // 떠 있는 채 옆 단추만 누름
  start(e);
}
/** side: pointerdown 없이 눌린 채로 들어온 펜 = 옆 단추를 누른 것 → 지우개. */
function start(e, side) {
  const pen = e.pointerType === 'pen';
  if (pen) { penOn = true; scr = null; }
  e.preventDefault(); stopFling();
  try { pad.cv.setPointerCapture(e.pointerId); } catch (err) { /* 이미 뗌 */ }
  const ink = inkOf(pad.c, pad.si), erase = S.inkTool === 'erase' || !!side || sideBtn(e);
  cur = {id: e.pointerId, pen, rect: pad.cv.getBoundingClientRect(), erase, prev: ink.s.slice(), hit: false, s: erase ? null : {c: pad.c.revealed ? 'r' : 'k', p: []}};
  add(e);
}
function move(e) {
  if (!pad) return;
  if (e.pointerType === 'touch') { touchMove(e); return; }
  if (e.pointerType === 'pen') {
    lastPen = performance.now(); // 펜이 떠 있어도(손바닥 거르기)
    // 옆 단추를 누른 채 닿거나 떼면 pointerdown·pointerup 대신 pointermove만 온다(단추 겹침). 그렇게 시작한 획은 지우개.
    // 갤럭시 탭 크롬(2026-12-17 사용자 캡처): 옆 단추를 누르면 down 없이 buttons 1·압력 0으로만 와서 닿았는지 떠 있는지 모른다
    // → 단추를 누른 채 지나가는 곳은 떠 있어도 지운다(선은 긋지 않음).
    if (!cur && touching(e)) { start(e, true); return; }
    if (cur && cur.id === e.pointerId) {
      if (!touching(e)) { finish(); return; }
      if (!cur.erase && sideBtn(e)) { finish(); start(e); return; } // 쓰다가 옆 단추를 누르면 그때부터 지우개
    }
  }
  if (!cur || cur.id !== e.pointerId) return;
  e.preventDefault();
  for (const ev of (e.getCoalescedEvents?.() || []).length ? e.getCoalescedEvents() : [e]) add(ev);
}
function add(e) {
  const p = at(e);
  if (cur.erase) { erase(p); return; }
  const P = cur.s.p, l = P[P.length - 1];
  if (l && Math.abs(l[0] - p[0]) + Math.abs(l[1] - p[1]) < 4) return; // 거의 같은 자리
  P.push(p);
  if (P.length > 1) paint(pad.cv.getContext('2d'), cur.s, P.length - 1, pad.W, 0, 0, pad.col);
}
/** 지우개: 지우개 둘레(ER px)에 닿는 획을 통째로 지운다. */
function erase(p) {
  const ink = inkOf(pad.c, pad.si), r = ER / pad.W * U, d2 = (ax, ay, bx, by) => {
    const vx = bx - ax, vy = by - ay, L = vx * vx + vy * vy, t = L ? Math.max(0, Math.min(1, ((p[0] - ax) * vx + (p[1] - ay) * vy) / L)) : 0;
    const dx = ax + t * vx - p[0], dy = ay + t * vy - p[1]; return dx * dx + dy * dy;
  };
  const keep = ink.s.filter(s => !s.p.some((q, i) => d2(q[0], q[1], (s.p[i + 1] || q)[0], (s.p[i + 1] || q)[1]) <= r * r));
  if (keep.length === ink.s.length) return;
  ink.s = keep; cur.hit = true; redraw();
}
function up(e) {
  if (!pad) return;
  if (e.pointerType === 'touch') { touchUp(e); return; }
  if (e.pointerType === 'pen') { lastPen = performance.now(); penOn = false; }
  if (!cur || cur.id !== e.pointerId) return;
  finish();
}
/** 지금 획(또는 지우개 긋기)을 끝내고 되돌리기에 넣는다. */
function finish() {
  const c0 = cur, ink = inkOf(pad.c, pad.si); cur = null;
  if (c0.pen) { lastPen = performance.now(); penOn = false; }
  if (c0.erase) { if (c0.hit) push(c0.prev); }
  else if (c0.s.p.length) {
    ink.s.push(c0.s); push(c0.prev);
    if (c0.s.p.length === 1) paint(pad.cv.getContext('2d'), c0.s, 0, pad.W, 0, 0, pad.col);
    const maxY = Math.max(...c0.s.p.map(q => q[1])) / U; // 아래쪽 가까이 쓰면 판을 늘린다
    if (maxY > ink.h - 0.08 && ink.h < HMAX) { ink.h = Math.min(HMAX, Math.max(ink.h + 0.25, maxY + 0.15)); size(); }
  }
  changed();
}
function push(prev) { undo.st.push(prev); if (undo.st.length > 100) undo.st.shift(); }
function changed() { sync(); pad?.onChange?.(); }
/** 도구 단추 상태(펜·지우개, 되돌리기·지우기·메모 가능 여부)와 안내 줄. */
function sync() {
  if (!pad) return;
  const has = inkHas(pad.c, pad.si), er = S.inkTool === 'erase', box = pad.el.closest('.ink'), q = s => box?.querySelector(s);
  const b = (s, on, dis) => { const x = q(s); if (!x) return; if (on != null) { x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); } if (dis != null) x.disabled = dis; };
  b('[data-act=inkPen]', !er); b('[data-act=inkErase]', er); b('[data-act=inkUndo]', null, !undo.st.length); b('[data-act=inkClear]', null, !has); b('[data-act=inkMemo]', null, !has);
  const n = q('.inkn'); if (n) n.hidden = has;
}

/* 손가락: 판 위에서도 화면을 넘긴다(판은 touch-action:none이라 직접 넘김, 놓으면 조금 더 미끄러짐). 오른쪽 칸이면 그 칸만 넘긴다. */
function touchDown(e) {
  if (penOn || performance.now() - lastPen < 700) return; // 펜을 쓰는 중이거나 막 뗌: 손바닥
  if ((e.width || 0) > 36 || (e.height || 0) > 36) return; // 넓게 닿음: 손바닥
  if (scr) return; // 두 번째 손가락
  stopFling();
  scr = {id: e.pointerId, el: pad.box, y0: e.clientY, s0: pad.box ? pad.box.scrollTop : window.scrollY, ly: e.clientY, lt: e.timeStamp, v: 0};
  try { pad.cv.setPointerCapture(e.pointerId); } catch (err) { /* 이미 뗌 */ }
}
function touchMove(e) {
  if (!scr || e.pointerId !== scr.id) return;
  if (penOn) { scr = null; return; }
  const y = scr.s0 - (e.clientY - scr.y0); if (scr.el) scr.el.scrollTop = y; else window.scrollTo(0, y);
  const dt = e.timeStamp - scr.lt;
  if (dt > 0) { scr.v = 0.8 * ((e.clientY - scr.ly) / dt) + 0.2 * scr.v; scr.ly = e.clientY; scr.lt = e.timeStamp; }
}
function touchUp(e) {
  if (!scr || e.pointerId !== scr.id) return;
  let v = -scr.v, t = performance.now(); const el = scr.el; scr = null;
  if (Math.abs(v) < 0.1) return;
  const step = now => { const dt = Math.min(32, now - t); t = now; if (el) el.scrollTop += v * dt; else window.scrollBy(0, v * dt); v *= Math.pow(0.95, dt / 16); if (Math.abs(v) > 0.03) fling = requestAnimationFrame(step); else fling = 0; };
  fling = requestAnimationFrame(step);
}
function stopFling() { if (fling) cancelAnimationFrame(fling); fling = 0; }

/* 도구 단추 */
ACT.inkPen = () => { S.inkTool = 'pen'; sync(); };
ACT.inkErase = () => { S.inkTool = S.inkTool === 'erase' ? 'pen' : 'erase'; sync(); };
ACT.inkUndo = () => { if (!pad || !undo.st.length) return; inkOf(pad.c, pad.si).s = undo.st.pop(); redraw(); changed(); };
ACT.inkClear = () => { if (!pad) return; const ink = inkOf(pad.c, pad.si); if (!ink.s.length) return; push(ink.s.slice()); ink.s = []; redraw(); changed(); };

/** 물음 si의 손글씨를 흰 바탕 그림(PNG)으로: 쓴 곳만 잘라 판 너비 1400px 크기로. 없으면 null. */
export function inkBlob(c, si = c.si) {
  const ink = c.ink?.[si]; if (!ink?.s?.length) return Promise.resolve(null);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of ink.s) for (const p of s.p) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
  const m = 0.03 * U, EW = 1400, k = EW / U;
  x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m); x1 = Math.min(U, x1 + m); y1 += m;
  const cv = document.createElement('canvas'); cv.width = Math.max(40, Math.round((x1 - x0) * k)); cv.height = Math.max(40, Math.round((y1 - y0) * k));
  const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
  for (const s of ink.s) paint(g, s, 0, EW, x0, y0, {k: '#111518', r: '#c62828'}, (W, pr) => W * 0.0032 * (0.55 + (pr ?? 50) * 0.009));
  return new Promise(res => cv.toBlob(b => { cv.width = cv.height = 0; res(b); }, 'image/png'));
}
