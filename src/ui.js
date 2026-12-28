/* 화면이 함께 쓰는 상태와 도구. 데이터는 esc()를 거쳐 넣는다. */
import {normSettings} from './core.js';
import {st} from './store.js';

export const $ = s => document.querySelector(s);
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
export const chName = n => n + '장'; // 장 번호는 아라비아 숫자(2026-12-16, 전에는 로마숫자)
export const pref = {
  get(k, d) { try { const v = localStorage.getItem('jd.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('jd.' + k, JSON.stringify(v)); } catch (e) {} }
};
export const sess = {
  get(k, d) { try { const v = sessionStorage.getItem('jd.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { if (v == null) sessionStorage.removeItem('jd.' + k); else sessionStorage.setItem('jd.' + k, JSON.stringify(v)); } catch (e) {} }
};

export const S = {
  view: '', sess: null, card: null, sheet: null, toastT: 0,
  set: normSettings(null), solve: pref.get('solve', 'recall'),
  pick: {preset: '', f: {ch: [], grade: [], core: [], qtype: [], kind: [], gong: '', star: false, latest: false}, text: '', off: {}}
};
export const app = () => document.getElementById('app');
export const bar = () => document.getElementById('bar');

/* 눌렀을 때 할 일: data-act="이름" → ACT[이름](요소, 사건) */
export const ACT = {};
export const CHG = {};

export const typeName = q => (q.qtype === '논술형' ? '논술' : q.qtype.includes('빈칸') ? '빈칸' : '단답') + (q.kind === '공통' ? '·공통' : '');
export const kindName = k => /규칙/.test(k) ? '규칙' : /지침/.test(k) ? '지침' : k === '공통' ? '공통' : /고시/.test(k) ? '고시' : '법령';

/** 내 키워드를 칠한 안전한 HTML. */
export function hl(text, kws) {
  const t = String(text ?? ''), ks = (kws || []).filter(k => k && k.length).sort((a, b) => b.length - a.length);
  if (!ks.length) return esc(t);
  let out = '', i = 0, plain = '';
  while (i < t.length) {
    const k = ks.find(x => t.startsWith(x, i));
    if (k) { out += esc(plain) + '<mark>' + esc(k) + '</mark>'; plain = ''; i += k.length; }
    else { plain += t[i]; i++; }
  }
  return out + esc(plain);
}

/* 아래에서 올라오는 창. alert·confirm 대신 쓴다. */
export function openSheet(name, html, opt = {}) {
  const el = document.getElementById('sheet');
  S.sheet = name;
  const sh = '<div class="sh' + (opt.cls ? ' ' + opt.cls : '') + '" role="dialog" aria-modal="true">' + html + '</div>';
  el.innerHTML = opt.col ? '<div class="shcol wrap wide2">' + sh + '</div>' : sh; // col: 넓은 화면에서도 아래에서, 아래 막대 단추와 같은 왼쪽 칸에
  el.hidden = false;
  setTimeout(() => el.querySelector('[autofocus]')?.focus(), 30);
}
export function closeSheet() {
  const el = document.getElementById('sheet');
  el.hidden = true; el.innerHTML = ''; S.sheet = null;
}
let askCb = null;
/** 화면 안 확인 창: 확인을 누르면 fn을 부른다. */
export function ask(title, body, okText, fn, danger) {
  askCb = fn;
  openSheet('ask', `<h2>${esc(title)}</h2>${body}<div class="row" style="margin-top:16px"><button class="sec wide" data-act="sheetClose" style="flex:1">취소</button><button class="pri" data-act="askOk" style="flex:1${danger ? ';background:var(--x)' : ''}">${esc(okText)}</button></div>`);
}
ACT.askOk = () => { const f = askCb; askCb = null; closeSheet(); f && f(); };
/** 창 바깥(어두운 곳)을 누름. 메모는 보기 화면일 때만 닫는다(고치는 중이면 그대로, 2026-12-17). */
ACT.sheetBg = () => { if (S.sheet !== 'memo') closeSheet(); else if (S.memoMode === 'view') ACT.memoClose?.(); };

/** 아래쪽 짧은 안내. act = {act, label}이면 그 동작 단추를 붙인다(패스 '되돌리기', 2026-12-29). */
export function toast(msg, ms = 3500, act) {
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.textContent = msg; el.classList.toggle('act', !!act);
  if (act) { const b = document.createElement('button'); b.type = 'button'; b.className = 'tact'; b.dataset.act = act.act; b.textContent = act.label; el.append(b); }
  el.hidden = false;
  clearTimeout(S.toastT); S.toastT = setTimeout(() => { el.hidden = true; }, ms);
}
export function toastHide() { clearTimeout(S.toastT); const el = document.getElementById('toast'); if (el) el.hidden = true; }

export function tabsHtml(on) {
  const t = (id, label, sub) => `<button data-act="go" data-to="${id}" class="${on === id ? 'on' : ''}"${on === id ? ' aria-current="page"' : ''}>${label}${sub ? '<small>' + esc(sub) + '</small>' : ''}</button>`;
  const cur = S.sess && S.card ? '이어서' : '';
  return `<div class="wrap">${t('today', '오늘')}${t('card', '카드', cur)}${t('pick', '골라 보기')}${t('map', '지도')}</div>`; // 지도 탭(2026-12-17)
}
export function showTabs(on) {
  const el = document.getElementById('tabs');
  document.body.classList.remove('wpad-on'); // 오른쪽 판 칸 배치는 카드에서만(renderCard가 다시 켬)
  if (on === null) { el.hidden = true; document.body.classList.add('notabs'); return; }
  el.innerHTML = tabsHtml(on); el.hidden = false; document.body.classList.remove('notabs');
}
export const qsReady = () => st.bankState === 'ready' && st.qs;
