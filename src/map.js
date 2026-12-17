/* 지도 탭: 07번 '건설안전 뼈대 지도'(마인드맵)를 앱 안으로 옮긴 것(2026-12-17 사용자 '만들어').
   배치(skel)는 문항 파일의 skel 칸 → Firestore bank/skel(store.js). 문항 카드 내용은 앱 문항 데이터에서 만든다.
   가운데 중심, 오른쪽 공사 흐름 7묶음 / 왼쪽 생애주기 4묶음(폭 600 미만은 한쪽으로). 누른 가지 아래 두 단계
   ('더 펼치기'는 세 단계)를 펼치고 다가가며 맞춘다. 경로 줄, 두 손가락·휠 확대, 찾기, 가리기(노란·검정 띠),
   문항 카드('이 문항 풀기'), 가지 풀기, 문항 가지의 회독 수와 마지막 고른 시간 색.
   카드 위 '지도'(G): 그 문항의 단계 가지에 맞추고 문항 가지를 강조. 정답을 연 뒤면 지도 카드까지 연다. */
import * as C from './core.js';
import {st} from './store.js';
import {S, ACT, CHG, app, bar, esc, showTabs, pref, toast, typeName, kindName, qsReady} from './ui.js';
import {startPick, openOne} from './card.js';

const $ = s => document.querySelector(s);
const GX = [0, 70, 56, 48, 44, 40, 36, 34, 32];
const KIND = {g: '묶음', c: '장', b: '가지', s: '단계', q: '문항', x: '기출'};
const SOLVE_T = ['g', 'c', 'b', 's']; // '이 가지 풀기'를 보이는 가지
const RM = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const norm = s => String(s || '').toLowerCase().replace(/\s+/g, '');
const M = {
  ver: null, N: null, IDX: [], loaded: false,
  els: new Map(), pos: new Map(), target: {}, cam: {x: 0, y: 0, k: 1}, anim: 0, ONE: false, ro: null, lastSize: [0, 0], live: false,
  focus: 'r', hide: false, more: false, shown: new Set(), cardId: null, revealed: false
};
const N = id => M.N?.[id];
const pinId = () => S.card ? 'q:' + S.card.key : null; // 지금 푸는 문항(카드 위 '지도'로 왔을 때 강조)
const sideOf = id => M.ONE ? (N(id).depth ? 1 : 0) : N(id).side;
const path = id => { const a = []; let n = N(id); while (n) { a.unshift(n.id); n = N(n.p); } return a; };
const onPath = id => path(M.focus).includes(id);
const stage = () => document.getElementById('mstage');
const cardEl = () => document.getElementById('mcard');

function save() { pref.set('map', {focus: M.focus, hide: M.hide, more: M.more, shown: [...M.shown].slice(-800), cardId: M.cardId}); }
function loadPref() {
  if (M.loaded) return; M.loaded = true;
  const s = pref.get('map', null);
  if (!s) return;
  M.focus = s.focus || 'r'; M.hide = !!s.hide; M.more = !!s.more; M.shown = new Set(s.shown || []); M.cardId = s.cardId || null;
}
/** 문항 파일이 바뀌었으면 나무와 찾기 목록을 다시 만든다. */
function build() {
  if (M.N && M.ver === st.bankVer) return;
  const {N: tree, list} = C.skelTree(st.skel);
  M.N = tree; M.ver = st.bankVer;
  M.IDX = list.filter(n => KIND[n.t]).map(n => {
    const q = n.key ? st.qmap[n.key] : null;
    return {id: n.id, a: norm([n.l, n.codes, n.no].join(' ')), b: norm([n.full, n.flow, q?.stem, q?.alt, q?.kword, q?.mnem, q?.src, q?.topic].join(' '))};
  });
  loadPref();
  if (!N(M.focus)) M.focus = 'r';
  if (M.cardId && !N(M.cardId)) M.cardId = null;
}

/* ---------- 보이는 가지와 가리기 ---------- */
function visibleSet() {
  const v = new Set(path(M.focus)), f = N(M.focus);
  if (f.p) for (const k of N(f.p).kids) v.add(k);
  const depth = M.more ? 3 : 2;
  const walk = (n, d) => { if (d > depth) return; for (const k of n.kids) { v.add(k); walk(N(k), d + 1); } };
  walk(f, 1);
  return v;
}
const masked = id => M.hide && !M.shown.has(id) && !onPath(id) && !['r', 'h'].includes(N(id).t);

function nodeHTML(n) {
  if (masked(n.id)) return `<span class="qm">?</span>`;
  switch (n.t) {
    case 'r': return `<b>${esc(n.l)}</b><small>${esc(n.s)}</small>`;
    case 'h': return `<b>${esc(n.l)}</b><small>${esc(n.s)} · ${esc(n.n)}문항</small>`;
    case 'g': return `<b>${esc(n.l)}</b><small>${esc(n.s)}</small><small>${esc(n.chs)}개 장 · ${esc(n.n)}문항</small>`;
    case 'c': return `<b>${esc(n.l)}</b><small>${esc(n.n)}문항 · 핵심 ${esc(n.k || 0)}${n.st ? ` · <span class="st">★${esc(n.st)}</span>` : ''}${n.plus ? ' · 3부 보완' : ''}</small>`;
    case 'b': return `<b>${esc(n.l)}</b>`;
    case 's': return `<b>${esc(n.l)}</b>${n.n ? `<i>${esc(n.n)}</i>` : ''}`;
    case 'q': {
      const mk = C.mapMark(st.recs[n.key]);
      return `<small>${esc(n.codes)}${n.common ? ' · 공통' : ''}</small><b>${esc(n.l)}${n.star ? '<em> ★</em>' : ''}</b><span class="ct">${esc(n.cnt)}</span>${n.latest ? `<span class="lt">${esc(n.latest)}</span>` : ''}<span class="rd rd-${mk.b}" aria-hidden="true">${mk.nd}</span>`;
    }
    case 'x': return `<small>${esc(n.y)} 기출 · ${esc(n.codes)}</small>${esc(n.l)}`;
  }
  return esc(n.l);
}
function nodeClass(n) {
  let c = `n t-${n.t}`;
  if (n.core) c += ' core';
  if (n.id === M.focus) c += ' focus';
  if (n.id === M.cardId) c += ' sel';
  if (n.id === pinId()) c += ' pin';
  if (masked(n.id)) c += ' mask';
  return c;
}
function nodeLabel(n) {
  if (masked(n.id)) return '가려진 가지, 눌러서 보기';
  const base = (n.codes ? n.codes + ' ' : '') + n.l;
  if (n.t !== 'q') return base;
  const mk = C.mapMark(st.recs[n.key]);
  return base + (mk.nd ? ', ' + mk.nd + '회독' : ', 아직 안 봄') + (n.id === pinId() ? ', 지금 푸는 문항' : '');
}

/* ---------- 배치(07번 지도와 같은 셈) ---------- */
function layout(vis) {
  for (const id of vis) { const e = M.els.get(id); N(id).w = e.offsetWidth; N(id).h = e.offsetHeight; }
  const kv = id => N(id).kids.filter(k => vis.has(k));
  const T = {};
  const shift = (ids, d) => { for (const k of ids) { T[k].y += d; shift(kv(k), d); } };
  const place = (id, y0) => {
    const n = N(id), ks = kv(id);
    if (!ks.length) { T[id] = {y: y0}; return n.h; }
    let y = y0;
    ks.forEach((k, i) => { if (i) y += (kv(k).length || kv(ks[i - 1]).length) ? 20 : 10; y += place(k, y); });
    const span = y - y0;
    const c1 = T[ks[0]].y + N(ks[0]).h / 2, c2 = T[ks[ks.length - 1]].y + N(ks[ks.length - 1]).h / 2;
    if (n.h > span) { shift(ks, (n.h - span) / 2); T[id] = {y: y0}; return n.h; }
    T[id] = {y: (c1 + c2) / 2 - n.h / 2};
    return span;
  };
  const r = N('r');
  T.r = {x: -r.w / 2, y: -r.h / 2};
  for (const side of [1, -1]) {
    const tops = kv('r').filter(k => sideOf(k) === side);
    if (!tops.length) continue;
    const colW = [];
    for (const id of vis) if (sideOf(id) === side) colW[N(id).depth] = Math.max(colW[N(id).depth] || 0, N(id).w);
    const colX = [];
    let x = r.w / 2 + GX[1];
    for (let d = 1; d < colW.length; d++) { colX[d] = x; x += (colW[d] || 0) + (GX[d + 1] || 32); }
    let y = 0;
    tops.forEach((t, i) => { if (i) y += 28; y += place(t, y); });
    const t0 = tops[0], t1 = tops[tops.length - 1];
    shift(tops, -((T[t0].y + N(t0).h / 2) + (T[t1].y + N(t1).h / 2)) / 2);
    for (const id of vis) if (sideOf(id) === side) T[id].x = side > 0 ? colX[N(id).depth] : -colX[N(id).depth] - N(id).w;
  }
  return T;
}
function anchor(id, out) {
  const n = N(id), p = M.pos.get(id);
  const side = sideOf(id) || (out || 1);
  const right = out ? side > 0 : side < 0;
  return {x: p.x + (right ? n.w : 0), y: p.y + n.h / 2};
}
function drawEdges() {
  let h = '';
  for (const [id] of M.pos) {
    const n = N(id);
    if (!n.p || !M.pos.has(n.p)) continue;
    const a = anchor(n.p, sideOf(id)), b = anchor(id, 0), dx = (b.x - a.x) / 2;
    const w = [0, 5, 4, 3, 2.4, 2, 1.8, 1.6][n.depth] || 1.6;
    const col = n.ci ? `var(--c${n.ci})` : 'var(--ink)';
    h += `<path d="M${a.x.toFixed(1)} ${a.y.toFixed(1)}C${(a.x + dx).toFixed(1)} ${a.y.toFixed(1)} ${(b.x - dx).toFixed(1)} ${b.y.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}" style="stroke:${col};stroke-width:${w}${n.t === 'x' ? ';stroke-dasharray:4 5' : ''}${n.depth <= 1 ? ';opacity:.55' : ''}"/>`;
  }
  const e = document.getElementById('medges'); if (e) e.innerHTML = h;
}
const applyCam = () => { const w = document.getElementById('mworld'); if (w) w.style.transform = `translate(${M.cam.x}px,${M.cam.y}px) scale(${M.cam.k})`; };
const wideCard = () => matchMedia('(min-width: 900px)').matches;
function inset() {
  const el = cardEl(), open = el && !el.hidden;
  return {r: open && wideCard() ? el.offsetWidth : 0, b: open && !wideCard() ? el.offsetHeight : 0};
}
function bbox(ids, T) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const id of ids) { const p = T[id]; if (!p) continue; const n = N(id); x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x + n.w); y1 = Math.max(y1, p.y + n.h); }
  return {x: x0, y: y0, w: x1 - x0, h: y1 - y0};
}
function fitCam(ids, T, kMin) {
  const sg = stage(), ins = inset(), pad = 20;
  const aw = sg.clientWidth - ins.r - pad * 2, ah = sg.clientHeight - ins.b - pad * 2 - 30;
  const b = bbox(ids, T), side = sideOf(M.focus) || 0;
  const kRead = kMin ?? (M.ONE ? 0.82 : side ? 0.62 : 0.5);
  let k = Math.min(1.1, aw / b.w, ah / b.h);
  if (k < kRead) k = kRead;
  const rc = T.r ? T.r.x + N('r').w / 2 : 0;
  const x = b.w * k <= aw ? pad + (aw - b.w * k) / 2 - b.x * k : side < 0 ? pad + aw - (b.x + b.w) * k : side > 0 || M.ONE ? pad - b.x * k : pad + aw / 2 - rc * k;
  const y = b.h * k <= ah ? pad + (ah - b.h * k) / 2 - b.y * k : pad - b.y * k;
  return {x, y, k};
}
function focusIds(vis) {
  const f = N(M.focus), ids = [M.focus];
  const walk = (n, d) => { for (const k of n.kids) if (vis.has(k)) { ids.push(k); if (d < (M.ONE ? 1 : 3)) walk(N(k), d + 1); } };
  walk(f, 1);
  if (f.p && !M.ONE) ids.push(f.p);
  return ids;
}
function showNode(id, T, c) {
  const p = T[id]; if (!p) return c;
  const n = N(id), sg = stage(), ins = inset(), pad = 16;
  const vw = sg.clientWidth - ins.r, vh = sg.clientHeight - ins.b;
  let {x, y, k} = c;
  const sx = p.x * k + x, sy = p.y * k + y, sw = n.w * k, sh = n.h * k;
  if (sx < pad) x += pad - sx; else if (sx + sw > vw - pad) x -= Math.min(sx + sw - (vw - pad), sx - pad);
  if (sy < pad) y += pad - sy; else if (sy + sh > vh - pad) y -= sy + sh - (vh - pad);
  return {x, y, k};
}
function animate(T, camT, instant) {
  const from = new Map();
  for (const id of Object.keys(T)) {
    if (M.pos.has(id)) from.set(id, M.pos.get(id));
    else { const pp = N(id).p && (M.pos.get(N(id).p) || T[N(id).p]); from.set(id, pp && !instant ? {x: pp.x, y: pp.y} : T[id]); }
  }
  const c0 = {...M.cam}, t0 = performance.now(), D = instant || RM() ? 0 : 380;
  cancelAnimationFrame(M.anim);
  const step = now => {
    const u = D ? Math.min(1, (now - t0) / D) : 1, e = 1 - (1 - u) ** 3;
    for (const id of Object.keys(T)) {
      const a = from.get(id), b = T[id], p = {x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e};
      M.pos.set(id, p);
      const el = M.els.get(id); if (el) el.style.transform = `translate(${p.x}px,${p.y}px)`;
    }
    M.cam = {x: c0.x + (camT.x - c0.x) * e, y: c0.y + (camT.y - c0.y) * e, k: c0.k + (camT.k - c0.k) * e};
    applyCam(); drawEdges();
    if (u < 1) M.anim = requestAnimationFrame(step);
  };
  if (D) M.anim = requestAnimationFrame(step); else step(t0);
}

/* ---------- 그리기 ---------- */
function draw(opt = {}) {
  const sg = stage(); if (!M.live || !sg) return;
  M.ONE = sg.clientWidth < 600;
  const vis = visibleSet(), box = document.getElementById('mnodes');
  for (const [id, el] of M.els) if (!vis.has(id)) { el.remove(); M.els.delete(id); M.pos.delete(id); }
  for (const id of vis) {
    const n = N(id), html = nodeHTML(n);
    let el = M.els.get(id);
    if (!el) {
      el = document.createElement('div');
      el.dataset.id = id; el.tabIndex = 0; el.setAttribute('role', 'button');
      if (n.ci) el.style.setProperty('--c', `var(--c${n.ci})`);
      box.appendChild(el); M.els.set(id, el);
      el.className = nodeClass(n) + (M.pos.size && !opt.instant ? ' new' : '');
      el.innerHTML = html; el._h = html;
    } else {
      el.className = nodeClass(n);
      if (el._h !== html) { el.innerHTML = html; el._h = html; }
    }
    el.setAttribute('aria-label', nodeLabel(n));
  }
  M.target = layout(vis);
  let camT = M.cam;
  if (opt.fit !== false) camT = fitCam(focusIds(vis), M.target);
  if (opt.show) camT = showNode(opt.show, M.target, camT);
  animate(M.target, camT, opt.instant);
  crumbs(); info(); save();
}
function crumbs() {
  const el = document.getElementById('mcrumbs'); if (!el) return;
  const h = path(M.focus).map((id, i) => `${i ? '<span aria-hidden="true">›</span>' : ''}<button data-act="mapFocus" data-id="${esc(id)}">${esc(id === 'r' ? '전체' : N(id).l)}</button>`).join('');
  if (el._h === h) return; // 기록만 바뀌어 다시 그릴 때는 그대로(누르던 단추가 바뀌지 않게)
  el.innerHTML = h; el._h = h; el.scrollLeft = el.scrollWidth;
}
/** 가지 풀기 묶음 이름: 단계·띠는 장 이름을 앞에 붙인다. */
function branchTitle(id) {
  const n = N(id);
  if (n.t === 's' || n.t === 'b') { const ch = path(id).map(N).find(x => x.t === 'c'); return (ch ? ch.l + ' · ' : '') + n.l; }
  return n.l;
}
function info() {
  const el = document.getElementById('minfo'); if (!el) return;
  const f = N(M.focus);
  let h = '';
  if (M.hide) h += `<span><b>가리기</b> 노란 띠를 떠올린 뒤 눌러 확인</span><button class="hb" data-act="mapShowAll">이 화면 다 보기</button><button class="hb" data-act="mapReset">다시 가리기</button>`;
  else if (f.t === 'r') h += `<span>오른쪽은 <b>공사 흐름</b>(규칙·지침), 왼쪽은 <b>생애주기</b>(법령·고시). 가지를 누르면 다가가며 펼쳐져요.</span>`;
  else if (f.t === 'c') h += `<span><b>흐름</b> ${esc(f.flow)}</span><span><b>조문 동네</b> ${esc(f.hood)}</span>`;
  else if (f.t === 'g') h += `<span>${esc(f.s)}</span>`;
  if (SOLVE_T.includes(f.t)) { const n = C.branchKeys(M.N, f.id).filter(k => st.qmap[k]).length; if (n) h += `<button class="hb pri" data-act="mapSolveB">이 가지 풀기 ${n}문항</button>`; }
  if (el._h !== h) { el.innerHTML = h; el._h = h; }
}
function setFocus(id, opt = {}) {
  if (!N(id)) return;
  M.focus = id;
  if (M.cardId && !visibleSet().has(M.cardId)) closeCard(false);
  draw(opt);
}
function tap(id) {
  const n = N(id); if (!n) return;
  if (masked(id)) { M.shown.add(id); draw({fit: false}); return; }
  if (n.t === 'q' || n.t === 'x') { openCard(id); return; }
  if (id === M.focus) { draw(); return; }
  setFocus(id);
}

/* ---------- 문항 카드(앱 문항 데이터) ---------- */
const items = (a, tj) => `<ol>${(a || []).map(it => `<li>${esc(it.t)}${it.r ? `<small>${esc(it.r)}</small>` : ''}${tj && it.tj ? `<div class="tj">지침 문구: ${esc(it.tj)}</div>` : ''}</li>`).join('')}</ol>`;
function subHTML(s, i, many) {
  let h = '';
  if (many) h += `<h3>${esc(s.label || '물음 ' + (i + 1))}</h3>`;
  if (s.q) h += `<p class="sq">${esc(s.q)}</p>`;
  if (s.alt_q && s.alt_q !== s.q) h += `<p class="alt">지침형: ${esc(s.alt_q)}</p>`;
  if (s.common) {
    h += `<h4>공통</h4>` + items(s.common, true);
    h += s.kyu?.length ? `<h4>[규] 규칙에만</h4>` + items(s.kyu) : s.kyu_none ? `<p class="note">[규] ${esc(s.kyu_none)}</p>` : '';
    h += s.ji?.length ? `<h4>[지] 지침에만</h4>` + items(s.ji) : s.ji_none ? `<p class="note">[지] ${esc(s.ji_none)}</p>` : '';
  } else if (s.answer) h += items(s.answer);
  if (s.extra?.length) h += `<h4>다른 정답</h4>` + items(s.extra);
  if (s.note) h += `<p class="note">${esc(s.note)}</p>`;
  if (s.basis) h += `<p class="note">근거 ${esc(s.basis)}</p>`;
  return h;
}
/** 내가 고친 두문자(힌트 고치기, 물음·형마다). */
function myMnem(q) {
  const H = st.notes[q.key]?.hints || {}, many = q.subs.length > 1, out = [];
  for (const [k, v] of Object.entries(H)) {
    if (!v?.m) continue;
    const [si, mode] = k.split(':');
    out.push((many ? '물음 ' + (+si + 1) + (mode ? ' ' + mode : '') : mode || '') + ': ' + v.m);
  }
  return out;
}
function cardHTML(n) {
  const close = `<button class="mx" data-act="mapClose" aria-label="카드 닫기">×</button>`;
  if (n.t === 'x') return `<div class="mch"><div class="chips"><span class="chip">2024~26 기출</span></div>${close}</div><div class="mbody"><h2>${esc(n.l)}</h2><p class="meta">${esc(n.codes)} · ${esc(n.y)} 기출${n.cnt ? ' · ' + esc(n.cnt) : ''}</p><p>최근 3년 안에 출제된 조문이라 문항을 만들지 않고, 지도에 빈자리가 없게 흐린 가지로 두었어요.</p></div>`;
  const q = st.qmap[n.key];
  if (!q) return `<div class="mch"><div class="chips"></div>${close}</div><div class="mbody"><h2>${esc(n.l)}</h2><p>이 문항이 지금 문항 파일에 없어요.</p></div>`;
  const hid = M.hide && !M.revealed, mk = C.mapMark(st.recs[q.key]);
  let h = `<div class="mch"><div class="chips"><span class="chip g">${esc(q.grade)}</span><span class="chip core">${q.core === '핵심' ? '핵심' : '심화'}</span><span class="chip">${esc(kindName(q.kind))}</span><span class="chip">${esc(typeName(q))}</span>${q.star_g?.length ? `<span class="chip st">★ 기술사 ${esc(q.star_g.join(', '))}</span>` : ''}${q.latest ? `<span class="chip lt">${esc(q.latest)}</span>` : ''}<span class="chip rd-${mk.b}">${mk.nd ? mk.nd + '회독' : '아직 안 봄'}</span></div><button class="pri sm" data-act="mapSolveQ" data-k="${esc(q.key)}">이 문항 풀기</button>${close}</div>`;
  h += `<div class="mbody"><h2>${esc(q.topic || n.l)}</h2><p class="meta">${esc(n.codes)} · ${esc(n.cnt)} · ${esc(q.no)}</p><p class="meta">${esc(q.src)}</p>`;
  h += `<div class="stem">${esc(q.stem)}</div>`;
  if (q.alt) h += `<p class="alt">지침형 질문: ${esc(q.alt)}</p>`;
  if (Array.isArray(q.passage) && q.passage.length) h += `<ul class="psg">${q.passage.map(l => `<li>${esc(l)}</li>`).join('')}</ul>`;
  if (q.formula?.length) h += `<p class="note">${q.formula.map(f => esc(f[0] + ': ' + f[1])).join(' · ')}</p>`;
  if (hid) h += `<button class="reveal" data-act="mapReveal"><span>정답 보기</span></button>`;
  else {
    const many = q.subs.length > 1;
    h += q.subs.map((s, i) => subHTML(s, i, many)).join('');
    const mine = myMnem(q);
    if (q.mnem || mine.length) h += `<div class="blk mn"><b>두문자</b>${mine.length ? mine.map(t => `<p>${esc(t)} <i class="mine">고침</i></p>`).join('') + (q.mnem ? `<small>원래: ${esc(q.mnem)}</small>` : '') : esc(q.mnem)}</div>`;
    if (q.kword) h += `<div class="blk"><b>한 줄 정답</b>${esc(q.kword)}</div>`;
    if (q.tip) h += `<div class="blk"><b>외우는 법</b>${esc(q.tip)}</div>`;
    if (q.trap) h += `<div class="blk"><b>함정</b>${esc(q.trap)}</div>`;
    if (q.diff?.length) h += `<div class="blk"><b>규칙·지침 차이</b><div class="scroll"><table><tr><th>항목</th><th>규칙</th><th>지침</th><th></th></tr>${q.diff.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table></div></div>`;
  }
  h += `<details><summary>출제·개정 이력</summary>${q.past ? `<p class="note">${esc(q.past)}</p>` : ''}${q.rev ? `<p class="note">${esc(q.rev)}</p>` : ''}</details>`;
  if (q.original?.length) h += `<details><summary>원문 보기</summary><div class="o">${q.original.map(o => `<p><b>${esc(o[0])}</b> ${esc(o[1])}</p>`).join('')}</div></details>`;
  return h + '</div>';
}
function openCard(id, keep, fit) {
  const n = N(id), el = cardEl(); if (!n || !el) return;
  if (!keep) M.revealed = false;
  M.cardId = id;
  el.style.setProperty('--c', n.ci ? `var(--c${n.ci})` : 'var(--ink)');
  el.innerHTML = cardHTML(n); el.hidden = false;
  if (!keep) el.scrollTop = 0;
  draw({fit: !!fit, show: id});
}
function closeCard(re = true) {
  M.cardId = null; const el = cardEl(); if (el) { el.hidden = true; el.innerHTML = ''; }
  if (re) draw({fit: false});
}

/* ---------- 찾기 ---------- */
function search(qs) {
  const k = norm(qs), box = document.getElementById('mresults'); if (!box) return;
  if (!k) { box.hidden = true; return; }
  const hit = [];
  for (const e of M.IDX) { if (e.a.includes(k)) hit.push([0, e]); else if (e.b.includes(k)) hit.push([1, e]); if (hit.length > 200) break; }
  hit.sort((a, b) => a[0] - b[0]);
  const top = hit.slice(0, 40);
  box.innerHTML = top.length ? top.map(([, e]) => {
    const n = N(e.id), ch = path(e.id).map(N).find(x => x.t === 'c');
    return `<button data-act="mapGoto" data-id="${esc(e.id)}" style="--c:${n.ci ? `var(--c${n.ci})` : 'var(--line)'}"><span class="k">${KIND[n.t]}</span>${esc((n.codes ? n.codes + ' ' : '') + n.l)}<small>${esc(ch && ch.id !== n.id ? ch.l : (N(n.p)?.l || ''))}</small></button>`;
  }).join('') : '<p>찾은 가지가 없어요.</p>';
  box.hidden = false;
}
function goto(id) {
  const n = N(id); if (!n) return;
  const box = document.getElementById('mresults'), qi = document.getElementById('mq');
  if (box) box.hidden = true; if (qi) qi.value = '';
  if (M.hide) path(id).forEach(i => M.shown.add(i));
  if (n.t === 'q' || n.t === 'x') { M.focus = n.p; openCard(id, false, true); }
  else { if (M.cardId) closeCard(false); setFocus(id); }
}

/* ---------- 확대·끌기 ---------- */
function zoomAt(cx, cy, f) {
  const r = stage().getBoundingClientRect();
  const k = Math.min(2.5, Math.max(0.15, M.cam.k * f));
  const wx = (cx - r.left - M.cam.x) / M.cam.k, wy = (cy - r.top - M.cam.y) / M.cam.k;
  M.cam = {k, x: cx - r.left - wx * k, y: cy - r.top - wy * k};
  cancelAnimationFrame(M.anim); applyCam();
}
const center = () => { const r = stage().getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
function wireStage(sg) {
  const ptr = new Map();
  let drag = null, pinch = null;
  sg.addEventListener('pointerdown', e => {
    if (e.button > 0) return;
    ptr.set(e.pointerId, {x: e.clientX, y: e.clientY});
    try { sg.setPointerCapture(e.pointerId); } catch (er) {}
    if (ptr.size === 1) drag = {x: e.clientX, y: e.clientY, cx: M.cam.x, cy: M.cam.y, moved: false, el: e.target.closest('.n')};
    if (ptr.size === 2) {
      const [a, b] = [...ptr.values()];
      pinch = {d: Math.hypot(a.x - b.x, a.y - b.y) || 1, k: M.cam.k, x: M.cam.x, y: M.cam.y, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2};
      if (drag) drag.moved = true;
    }
  });
  sg.addEventListener('pointermove', e => {
    if (!ptr.has(e.pointerId)) return;
    ptr.set(e.pointerId, {x: e.clientX, y: e.clientY});
    if (pinch && ptr.size >= 2) {
      const [a, b] = [...ptr.values()], r = sg.getBoundingClientRect();
      const k = Math.min(2.5, Math.max(0.15, pinch.k * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d));
      const wx = (pinch.mx - r.left - pinch.x) / pinch.k, wy = (pinch.my - r.top - pinch.y) / pinch.k;
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      M.cam = {k, x: mx - r.left - wx * k, y: my - r.top - wy * k};
      cancelAnimationFrame(M.anim); applyCam();
    } else if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) > 7) { drag.moved = true; sg.classList.add('grab'); }
      if (drag.moved) { M.cam.x = drag.cx + dx; M.cam.y = drag.cy + dy; cancelAnimationFrame(M.anim); applyCam(); }
    }
  });
  const up = e => {
    if (!ptr.has(e.pointerId)) return;
    ptr.delete(e.pointerId);
    if (ptr.size < 2) pinch = null;
    if (ptr.size === 0) {
      if (drag && !drag.moved && drag.el && e.type === 'pointerup') tap(drag.el.dataset.id);
      drag = null; sg.classList.remove('grab');
    } else if (ptr.size === 1) { const [a] = [...ptr.values()]; drag = {x: a.x, y: a.y, cx: M.cam.x, cy: M.cam.y, moved: true, el: null}; }
  };
  sg.addEventListener('pointerup', up);
  sg.addEventListener('pointercancel', up);
  sg.addEventListener('wheel', e => { e.preventDefault(); zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016))); }, {passive: false});
  document.getElementById('mnodes').addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset.id) { e.preventDefault(); tap(e.target.dataset.id); } });
  M.ro?.disconnect();
  M.lastSize = [sg.clientWidth, sg.clientHeight];
  M.ro = new ResizeObserver(() => {
    if (S.view !== 'map' || !sg.isConnected) return;
    const w = sg.clientWidth, h = sg.clientHeight;
    if (w !== M.lastSize[0] || Math.abs(h - M.lastSize[1]) > 120) draw();
    M.lastSize = [w, h];
  });
  M.ro.observe(sg);
}

/* ---------- 화면 ---------- */
const head = tools => `<header class="band mhead"><div class="mtop"><h1>지도</h1>${tools || ''}</div></header>`;
function msgView(t, sub, settings) {
  app().innerHTML = `<div class="mapv">${head()}<main class="wrap mmsg"><div class="box"><p>${esc(t)}</p>${sub ? `<p class="note">${esc(sub)}</p>` : ''}${settings ? '<p><button class="pri" data-act="go" data-to="settings">설정 → 문항</button></p>' : ''}</div></main></div>`;
}
export function renderMap() {
  S.view = 'map'; showTabs('map'); bar().hidden = true;
  cancelAnimationFrame(M.anim); M.ro?.disconnect(); M.ro = null; M.els = new Map(); M.pos = new Map(); M.live = false;
  if (!qsReady()) {
    if (st.bankState === 'none') return msgView('아직 문항 파일을 불러오지 않았어요.', '설정 → 문항에서 문항 파일을 불러오면 지도도 함께 들어와요.', true);
    return msgView(st.bankState === 'error' || st.bankState === 'offline' ? '문항을 받지 못했어요.' : '문항을 받는 중이에요…', st.bankErr || '');
  }
  if (!st.skel) return msgView('이 문항 파일에는 지도가 없어요.', '설정 → 문항에서 새 문항 파일(지도가 들어 있는 basic_….txt)을 한 번 다시 불러와 주세요. 기록·메모는 그대로 남아요.', true);
  build();
  app().innerHTML = `<div class="mapv">${head(`<div class="mtools"><button class="mtb" data-act="mapHide" aria-pressed="${M.hide}" title="가지 이름을 가리고 떠올려 확인">가리기</button><button class="mtb" data-act="mapMore" aria-pressed="${M.more}" title="한 단계 더 펼치기">더 펼치기</button><button class="mtb" data-act="mapHome" title="처음 화면">처음</button></div>`).replace('</header>', `<input id="mq" type="search" data-chg="mapq" placeholder="찾기: 안전난간, 지콘5, 위험성평가…" autocomplete="off" aria-label="조문·주제 찾기"></header>`)}
    <nav id="mcrumbs" aria-label="지금 위치"></nav><div id="minfo"></div>
    <div id="mwrap"><div id="mstage" role="application" aria-label="뼈대 마인드맵"><div id="mworld"><svg id="medges" width="1" height="1" aria-hidden="true"></svg><div id="mnodes"></div></div></div>
      <p id="mlegend">굵은 글씨 핵심 · <span class="st">★</span> 기술사 같은 조문 · 점선 2024~26 기출(문항 없음) · 문항 오른쪽 위 숫자 = 회독, 색 = 마지막 고른 시간(<span class="lg rd-later">2일+</span><span class="lg rd-tmr">1일</span><span class="lg rd-now">하루 안</span>)</p>
      <div id="mzoom"><button data-act="mapZout" aria-label="축소">−</button><button data-act="mapZin" aria-label="확대">+</button><button class="fit" data-act="mapZfit">맞춤</button></div>
      <div id="mresults" hidden></div><aside id="mcard" hidden aria-label="문항 카드"></aside></div></div>`;
  const qi = document.getElementById('mq');
  qi.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.target.value = ''; search(''); }
    if (e.key === 'Enter') { const b = document.querySelector('#mresults button'); if (b) goto(b.dataset.id); }
  });
  wireStage(stage());
  M.live = true;
  if (M.cardId && N(M.cardId) && visibleSet().has(M.cardId)) { M.pos = new Map(); openCardInstant(M.cardId); }
  else { M.cardId = null; draw({instant: true}); }
}
function openCardInstant(id) {
  const n = N(id), el = cardEl();
  el.style.setProperty('--c', n.ci ? `var(--c${n.ci})` : 'var(--ink)');
  el.innerHTML = cardHTML(n); el.hidden = false;
  draw({instant: true, show: id});
}
/** 지도에 있는 동안 기록이 바뀌면 가지의 회독 표시만 다시 그린다(보던 자리 그대로). */
export function mapData() { if (M.live && S.view === 'map' && stage()) draw({fit: false}); }
export function mapKey(e) {
  if (e.target.closest?.('input,textarea,select')) return;
  if (e.key === 'Escape') {
    const box = document.getElementById('mresults');
    if (box && !box.hidden) box.hidden = true;
    else if (M.cardId) closeCard();
    else if (N(M.focus)?.p) setFocus(N(M.focus).p);
  } else if (e.key === '/' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); document.getElementById('mq')?.focus(); }
}
document.addEventListener('pointerdown', e => { if (S.view !== 'map') return; const box = document.getElementById('mresults'); if (box && !box.hidden && !e.target.closest('#mresults,#mq')) box.hidden = true; });

/* ---------- 단추 ---------- */
ACT.mapFocus = b => setFocus(b.dataset.id);
ACT.mapGoto = b => goto(b.dataset.id);
ACT.mapHome = () => { if (M.cardId) closeCard(false); setFocus('r'); };
ACT.mapMore = b => { M.more = !M.more; b.setAttribute('aria-pressed', M.more); draw(); };
ACT.mapHide = b => { M.hide = !M.hide; M.shown.clear(); M.revealed = false; b.setAttribute('aria-pressed', M.hide); if (M.cardId) cardEl().innerHTML = cardHTML(N(M.cardId)); draw({fit: false}); };
ACT.mapShowAll = () => { for (const id of M.els.keys()) M.shown.add(id); draw({fit: false}); };
ACT.mapReset = () => { M.shown.clear(); M.revealed = false; if (M.cardId) cardEl().innerHTML = cardHTML(N(M.cardId)); draw({fit: false}); };
ACT.mapClose = () => closeCard();
ACT.mapReveal = () => { M.revealed = true; const el = cardEl(), top = el.scrollTop; el.innerHTML = cardHTML(N(M.cardId)); el.scrollTop = top; };
ACT.mapZin = () => zoomAt(...center(), 1.25);
ACT.mapZout = () => zoomAt(...center(), 0.8);
ACT.mapZfit = () => animate(M.target, fitCam([...M.els.keys()], M.target, 0.15));
CHG.mapq = el => search(el.value);
/** 지도 카드 '이 문항 풀기': 그 문항 하나로 푸는 묶음(골라 보기에서 한 문항 고른 것과 같음). */
ACT.mapSolveQ = b => { const k = b.dataset.k; if (st.qmap[k]) openOne(k); };
/** '이 가지 풀기': 가지 아래 문항을 지도 순서대로(기출 가지 빼고). 오늘 이미 본 것은 맨 뒤(골라 보기와 같음). */
ACT.mapSolveB = () => { const keys = C.branchKeys(M.N, M.focus).filter(k => st.qmap[k]); if (keys.length) startPick(keys, branchTitle(M.focus)); };
/** 카드 위 '지도'(G): 그 문항의 단계 가지에 맞추고 문항 가지를 강조. 정답을 연 뒤면 지도 카드까지(정답 보인 채로). */
ACT.mapGo = () => {
  const c = S.card;
  if (c && st.skel && qsReady()) {
    build();
    const id = 'q:' + c.key, n = N(id);
    if (n) {
      M.focus = n.p;
      if (c.revealed) { M.cardId = id; M.revealed = true; } else M.cardId = null;
      save();
    } else toast('이 문항은 지도에 없어요.');
  }
  if (location.hash === '#map') renderMap(); else location.hash = '#map';
};
