/* 앱 시작, 화면 이동(#today #card #pick #map #settings), 공통 사건, 오프라인 띠, 새 판 띠. */
import * as C from './core.js';
import * as store from './store.js';
import {st} from './store.js';
import {S, ACT, CHG, app, bar, esc, closeSheet, showTabs, pref, sess, toast} from './ui.js';
import {renderToday} from './today.js';
import {renderCard, renderEnd, saveSess, cardKey} from './card.js';
import * as cardM from './card.js';
import {renderPick} from './pick.js';
import {renderSettings, VER} from './settings.js';
import './tapout.js'; // 손글씨 판·타이핑 칸 바깥 톡 → 떠올리기
import {renderMap, mapData, mapKey} from './map.js'; // 지도 탭(2026-12-17)

document.documentElement.dataset.fs = pref.get('fs', 0);
{ const th = pref.get('theme', 'auto'); if (th !== 'auto') document.documentElement.dataset.theme = th; }

/* ---------- 화면 ---------- */
const hero = (title, sub, body) => `<section class="hero band"><div class="wrap"><p class="sub">산업안전지도사 2차 · 건설안전</p><div class="dd"><b>${title}</b><small>${sub}</small></div></div></section><main class="login">${body || ''}</main>`;
function renderLogin(msg) {
  S.view = 'login'; showTabs(null); bar().hidden = true;
  app().innerHTML = hero('로그인', '기기마다 처음 한 번만 해요', `<form id="lform"><label for="lem">이메일</label><input type="email" id="lem" autocomplete="username" required>
    <label for="lpw">비밀번호</label><input type="password" id="lpw" autocomplete="current-password" required><p class="msg" id="lmsg" role="alert">${esc(msg || '')}</p>
    <button class="pri" type="submit">로그인</button></form><p class="note" style="margin-top:16px">계정은 Firebase 콘솔에서 만든 것만 쓸 수 있어요(앱에서 가입은 막혀 있어요).</p>`);
}
export function render() {
  if (!st.configured) { S.view = 'nocfg'; showTabs(null); app().innerHTML = hero('설정 전', 'Firebase 설정(config.js)이 아직 없어요'); return; }
  if (st.user === undefined) { S.view = 'boot'; showTabs(null); app().innerHTML = hero('여는 중', ''); return; }
  if (!st.user) return renderLogin();
  if (S.sheet && !document.getElementById('sheet').hidden) {} // 창은 그대로 둔다
  const h = (location.hash || '#today').slice(1);
  document.body.classList.toggle('mapon', h === 'map'); // 지도는 화면 가득(페이지는 안 넘김)
  if (h === 'card') { if (S.card) renderCard(); else if (S.sess) renderEnd(); else renderCard(); }
  else if (h === 'pick') renderPick();
  else if (h === 'map') renderMap();
  else if (h === 'settings') renderSettings();
  else renderToday();
}
ACT._rerender = () => render();

/* 데이터가 바뀌면: 카드를 푸는 중에는 화면을 다시 그리지 않는다(체크·쓰던 답안 보호). */
function onData(kind) {
  if (kind === 'auth') {
    if (st.user) restoreSess();
    S.set = C.normSettings(st.settingsRaw);
    return render();
  }
  if (kind === 'ready' || kind === 'app') S.set = C.normSettings(st.settingsRaw);
  netStrip();
  if (['net', 'pend', 'error'].includes(kind)) { if (kind === 'error') errToast(); return; }
  if (S.sheet) return;
  if (S.view === 'card' && S.card) return;
  if (S.view === 'pick' && kind !== 'bank' && kind !== 'ready') return; // 고르는 중에는 목록을 흔들지 않는다
  if (S.view === 'map' && kind !== 'bank' && kind !== 'ready') return mapData(); // 지도는 보던 자리 그대로, 가지 회독 표시만
  if (S.view === 'settings' && (document.activeElement?.matches('input,textarea,select') || !['bank', 'ready', 'app'].includes(kind))) return;
  if (['today', 'end', 'settings', 'pick', 'card', 'map', 'boot', 'login'].includes(S.view) || kind === 'bank' || kind === 'ready') render();
}
/* 저장·받기 실패는 화면에 알린다(같은 글은 15초에 한 번). */
let lastErrMsg = '', lastErrAt = 0;
function errToast() {
  const e = st.lastErr || ''; if (!e) return;
  console.warn(e);
  const msg = /permission-denied/.test(e) ? '저장이 거절됐어요(' + e + '). 다른 기기에서 더 나중에 고친 기록이 있으면 그쪽이 남아요.'
    : '기록을 저장하거나 받지 못했어요(' + e + '). 인터넷 연결을 확인해 주세요.';
  if (msg === lastErrMsg && Date.now() - lastErrAt < 15000) return;
  lastErrMsg = msg; lastErrAt = Date.now(); toast(msg, 6000);
}
function restoreSess() {
  const o = sess.get('s', null);
  if (o?.sess) { S.sess = o.sess; S.card = o.card || null; }
  if (S.card) { for (const si of Object.keys(S.card.texts || {})) { const d = sess.get('draft:' + S.card.key + ':' + si, null); if (d != null) S.card.texts[si] = d; } }
}

/* ---------- 오프라인 · 올릴 것 띠 ---------- */
function netStrip() {
  const el = document.getElementById('net'), n = store.pending();
  if (!st.user || (st.online && !n)) { el.hidden = true; return; }
  el.textContent = (st.online ? '올리는 중' : '오프라인') + (n ? ' · 올릴 것 ' + n + '개' : ' · 기기에 먼저 저장해요');
  el.hidden = false;
}

/* ---------- 사건 ---------- */
const isSheetBg = t => t?.id === 'sheet' || !!t?.classList?.contains('shcol');
let bgDown = false; // 창 바깥에서 누르기 시작했나
document.addEventListener('pointerdown', e => { bgDown = isSheetBg(e.target); }, true);
document.addEventListener('click', e => {
  if (isSheetBg(e.target)) { if (bgDown) ACT.sheetBg(document.getElementById('sheet'), e); return; }
  const b = e.target.closest('[data-act]'); if (!b || b.disabled) return;
  const f = ACT[b.dataset.act]; if (f) f(b, e);
});
document.addEventListener('change', e => { const el = e.target.closest('[data-chg]'); if (el && el.type !== 'search' && el.tagName !== 'TEXTAREA') CHG[el.dataset.chg]?.(el, e); });
document.addEventListener('input', e => { const el = e.target.closest('[data-chg]'); if (el && (el.type === 'search' || el.tagName === 'TEXTAREA')) CHG[el.dataset.chg]?.(el, e); });
document.addEventListener('submit', async e => {
  if (e.target.id !== 'lform') return;
  e.preventDefault();
  const b = e.target.querySelector('button'), m = document.getElementById('lmsg');
  b.disabled = true; m.textContent = '';
  const err = await store.login(document.getElementById('lem').value, document.getElementById('lpw').value);
  b.disabled = false; if (err) m.textContent = err;
});
document.addEventListener('keydown', e => {
  if (S.sheet) { if (e.key === 'Escape') { if (S.sheet === 'memo') ACT.memoClose(); else closeSheet(); } return; }
  if (S.view === 'map') return mapKey(e);
  cardKey(e);
});
ACT.sheetClose = () => closeSheet();
ACT.go = b => { const to = '#' + b.dataset.to; if (location.hash === to) render(); else location.hash = to; };
ACT.reload = () => location.reload();
addEventListener('hashchange', () => { closeSheet(); render(); window.scrollTo(0, 0); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && ['today', 'end'].includes(S.view) && !S.sheet) render(); });
setInterval(() => { if (!document.hidden && S.view === 'today' && !S.sheet) render(); }, 60000);
addEventListener('pagehide', saveSess);

/* ---------- 새 판(서비스 워커) ----------
   새 판을 다 받으면: 앱을 막 열었거나 다시 띄운 지 20초 안이고 카드를 풀던 중이 아니면 바로 바꾼다(보던 화면은 세션으로 되살림).
   그 밖에는 위쪽 '새 판이 있어요' 띠를 보여 주고, 누르면 바꾼다. 바꾼 뒤에는 '새 판으로 바꿨어요' 안내.
   (예전에는 띠를 눌러야만 바뀌어서, 띠를 못 보면 옛 판이 계속 남았다.) */
let askedUpdate = false, swReg = null, freshAt = Date.now();
function applyUpd() {
  if (askedUpdate) return; askedUpdate = true; saveSess();
  try { sessionStorage.setItem('jd.updTo', '1'); } catch (e) {}
  if (swReg?.waiting) swReg.waiting.postMessage('skip'); else location.reload();
}
function showUpd() {
  const el = document.getElementById('upd');
  el.textContent = '새 판이 있어요 · 새로 고침'; el.hidden = false;
  el.onclick = () => { el.disabled = true; applyUpd(); };
}
function newReady() { if (Date.now() - freshAt < 20000 && S.view !== 'card') applyUpd(); else showUpd(); }
const installed = w => new Promise(ok => {
  if (!w || w.state !== 'installing') { ok(); return; }
  w.addEventListener('statechange', () => { if (w.state !== 'installing') ok(); });
});
ACT.checkUpd = async () => {
  if (!swReg) { toast('이 화면에서는 새 판 확인을 할 수 없어요.'); return; }
  try { await swReg.update(); } catch (e) {}
  if (swReg.installing) { toast('새 판을 받는 중이에요.', 3000); await installed(swReg.installing); }
  if (swReg.waiting) applyUpd(); else toast('지금 판이 가장 새 판이에요(' + VER + ').');
};
if ('serviceWorker' in navigator && !/[?&]nosw/.test(location.search)) {
  try { if (sessionStorage.getItem('jd.updTo')) { sessionStorage.removeItem('jd.updTo'); setTimeout(() => toast('새 판으로 바꿨어요(' + VER + ').', 3000), 800); } } catch (e) {}
  navigator.serviceWorker.register('./sw.js').then(reg => {
    swReg = reg;
    if (reg.waiting && navigator.serviceWorker.controller) newReady();
    reg.addEventListener('updatefound', () => { const w = reg.installing; w && w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) newReady(); }); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { freshAt = Date.now(); reg.update().catch(() => {}); } });
  }).catch(e => console.warn('sw', e));
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (askedUpdate) location.reload(); });
}

store.on(onData);
render();
store.start();
/* 자동 시험용 손잡이(에뮬레이터에 붙는 localhost에서만) */
if (store.EMU) window.__jd = {S, st, C, render, card: cardM, store};
