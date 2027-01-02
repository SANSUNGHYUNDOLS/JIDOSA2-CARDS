/* 카드 화면: 풀기, 항목 체크(선택), 다시 볼 시간 고르기, 다른 간격, 문항 일정(잠시 쉬기), 내 메모, 타이핑 답안 색 표시, AI 채점. */
import * as C from './core.js';
import {st, putDoc, delDoc, putApp, delApp, allReady, putPic, delPic, picNewId} from './store.js';
import {S, ACT, CHG, $, esc, chName, hl, openSheet, closeSheet, toast, toastHide, showTabs, app, bar, sess, pref, typeName} from './ui.js';
import {now} from './clock.js';
import {buildPrompt, gradeAiAuto, aiErrText} from './ai.js';
import {shrink, fillPics, openViewer, PICS_PER_NOTE} from './pic.js';
import {inkHtml, mountInk, inkUnmount, inkDrop, inkBlob} from './ink.js';

/** 넓은 화면(태블릿 가로·PC, 두 칸). 손글씨 판·타이핑 칸을 오른쪽 칸에 둔다(renderCard). */
const WIDE = matchMedia('(min-width:960px)');
/** 아래 막대 높이를 CSS --barh로(오른쪽 판 칸이 막대 위에서 끝나게). 막대를 다시 그릴 때와 크기가 바뀔 때. */
const setBarH = () => { const b = bar(); document.documentElement.style.setProperty('--barh', (b && !b.hidden ? Math.ceil(b.getBoundingClientRect().height) : 0) + 'px'); };
if (bar() && 'ResizeObserver' in window) new ResizeObserver(setBarH).observe(bar());

const today = () => C.dayOf(now(), S.set.dayStart);
/** 풀이 방식(기기마다 기억): 떠올리기 · 손글씨(S펜, 2026-12-17) · 타이핑. */
export const SOLVES = [['recall', '떠올리기'], ['hand', '손글씨'], ['type', '타이핑']];
const qOf = key => st.qmap[key];
/** 정답 아래 시간 단추(키보드 1~7). 2026-12-13 사용자 결정: ○△× 판정 대신 다시 볼 시간을 고르는 것이 곧 평가. */
const PICKS = [{min: 10}, {min: 30}, {min: 60}, {min: 240}, {day: 1}, {day: 3}, {day: 5}];
const pmin = p => p.min || p.day * 1440;
const md = s => (s || '').slice(5).replace('-', '.');
/** 오늘 반복 묶음을 도는 중이면 그 묶음(d)과 마지막이 아닌 회차인지(inner). */
function drillNow() { const d = S.sess?.kind === 'drill' ? C.drillOf(st.drill, today()) : null; return {d, inner: !!d && d.round < d.rounds}; }
export const saveSess = () => sess.set('s', S.sess ? {sess: S.sess, card: S.card ? Object.assign({}, S.card, {aiBusy: false}) : null} : null);

/* ---------- 묶음 시작 ---------- */
export function startToday() { S.sess = {kind: 'today', done: [], at: now()}; nextCard(); }
export function startPick(keys, title) {
  const o = C.resumeOrder(keys, st.recs, today(), S.set.dayStart); // 오늘 이미 본 문항은 맨 뒤로(본 순서대로): 나갔다 다시 풀면 이어서. 오늘 패스한 문항은 그 앞
  S.sess = {kind: 'pick', keys: o.keys, qi: 0, done: [], title: title || '골라 보기'};
  const mv = [o.moved ? '오늘 이미 본 ' + o.moved + '문항' : '', o.passed ? (o.moved ? '' : '오늘 ') + '패스한 ' + o.passed + '문항' : ''].filter(Boolean);
  if (mv.length && o.moved + o.passed < o.keys.length) toast(mv.join('과 ') + '은 맨 뒤로 보냈어요.');
  nextCard();
}
export function startDrill() { S.sess = {kind: 'drill', done: []}; nextCard(); }
export function openOne(key) { S.sess = {kind: 'one', keys: [key], qi: 0, done: []}; nextCard(); }

export function nextCard(o) {
  const s = S.sess, passKey = typeof o?.pass === 'string' ? o.pass : null; // 방금 패스한 문항(ACT.pass)
  if (!s || !st.qs) { location.hash = '#today'; return; }
  let key = null;
  if (s.kind === 'today') {
    const t = C.buildToday(st.qs, st.recs, S.set, now(), st.drill);
    key = C.pickNext(t)?.key || null;
    s.left = t.stepDue.length + t.dayDue.length + t.news.length + t.passed.length;
  } else if (s.kind === 'drill') {
    const d = C.drillOf(st.drill, today());
    if (d && now() >= (d.nextAt || 0)) key = C.drillNextKey(d);
  } else {
    while (s.qi < s.keys.length && !qOf(s.keys[s.qi])) s.qi++;
    key = s.keys[s.qi] || null;
  }
  if (passKey && key === passKey) key = null; // 패스한 문항만 남음: 끝 화면 '패스한 문항 보기'로
  if (!key) { S.card = null; saveSess(); return renderEnd(); }
  openCard(key);
}
function openCard(key) {
  const q = qOf(key), rec = st.recs[key];
  // 공통 문항: 처음에는 문제 글의 형(stem_src)으로, 그다음부터는 지난번과 다른 형으로 번갈아 낸다
  // 빈칸 문항: 설정 '빈칸 문항'(기본 자동: 빈칸을 다 맞힌 날 다음 회독부터 문장으로, 2026-12-17)
  const mode = C.isCommon(q) ? (rec?.mode === '규칙형' ? '지침형' : rec?.mode === '지침형' ? '규칙형' : q.stem_src === '지침형' ? '지침형' : '규칙형')
    : C.isBlank(q) && C.senAuto(S.set.blankMode, rec, today()) ? C.SEN : null;
  S.card = {key, mode, si: 0, revealed: false, hint: 0, hintUsed: false, writing: S.solve === 'type', texts: {}, marks: {}, keep: {}, segsOk: {},
    checks: {}, ck: {}, ai: {}, aiMsg: '', aiWrong: [], aiBusy: false, aiUsed: false, peek: {}, upeek: {}, subDone: [], openedAt: now(), focusTa: true};
  saveSess();
  if (location.hash !== '#card') location.hash = '#card'; else renderCard();
  window.scrollTo(0, 0);
}

/* ---------- 그리기 ---------- */
function metaChips(q, rec) {
  const n = C.roundNow(rec, today()); // 몇 회독째(공부한 날로 하루 한 번만 셈, 2026-12-17 사용자 결정)
  const c = [`<span class="chip rnd" title="이 문항을 공부한 날로 센 회독(같은 날은 한 번)">${n}회독</span>`, `<span class="chip ${q.grade === 'S' ? 'g' : 'ga'}">${esc(q.grade)}등급</span>`];
  if (q.star_g?.length) c.push('<span class="chip star">★ 기술사</span>');
  if (q.core) c.push(`<span class="chip">${esc(q.core)}</span>`);
  if (q.latest) c.push('<span class="chip new">최신 시행</span>');
  c.push(`<span class="chip">${typeName(q)} ${esc(q.points)}점</span>`);
  if (rec?.fp && rec.fp !== C.fpOf(q)) c.push('<span class="chip rev" title="정답 항목이 바뀌었어요. 내 메모를 다시 보세요">개정됨</span>');
  if (C.isNewRec(rec)) c.push('<span class="chip st">새 문항</span>');
  else if (C.stepOf(rec) >= 0) c.push('<span class="chip st">오늘 다시</span>');
  if (rec?.pause) c.push('<span class="chip">쉬는 중</span>');
  return c.join('');
}
function passageHtml(c, q) {
  // 문장 메모(2026-12-18): 정답을 연 뒤 그 문장 바로 아래 · 내 빈칸(2026-12-20): 고른 문구를 ①② 칸으로(누를 때마다 답·빈칸), 정답 뒤엔 밑줄
  // 줄은 조각으로 그림: 그냥 글은 <span data-o>(채운 줄 글 안 자리, 내 빈칸 고르기에 씀), 원래 빈칸은 data-bl, 내 빈칸은 data-ub
  const n = st.notes[c.key], items = n?.items, LI = c.revealed && items ? C.lineItems(q) : [], L = C.senLines(q), P = C.ubPlace(q, n?.ub);
  const skL = C.skipLetters(q, C.skipOf(n)); // '안 외움' 빈칸은 정답을 열기 전에도 회색 빈칸으로
  return '<div class="psg">' + q.passage.map((line, k) => {
    const lm = LI[k] ? C.itemMemo(items, LI[k]) : '', pre = (/^\s*○\s*/.exec(line) || [''])[0];
    let j = 0; // 원래 빈칸은 자리마다(줄.몇째) 따로 열고 닫음: 같은 글자가 다른 자리에 또 있어도 같이 열리지 않게(사용자 2026-12-27 '제작진행해')
    const body = C.ubSegs(L[k], P.lines[k]).map(g => {
      if (g.L) {
        const id = k + '.' + j++, open = c.revealed || c.peek[id], sk = skL.has(g.L);
        return `<button class="bl${open ? ' open' : ''}${sk ? ' sk' : ''}" data-act="peek" data-bl="${g.L}" data-bp="${id}"${sk ? ` aria-label="빈칸 ${g.L} 안 외움"` : ''}>${open ? '<i>' + g.L + '</i>' + esc(g.t) : '( ' + g.L + (sk ? ' <small>안 외움</small>' : '') + ' )'}</button>`;
      }
      if (g.u != null) {
        if (c.revealed) return `<u class="ubf" data-ub="${g.u}">${esc(g.t)}</u>`;
        const open = c.upeek?.[g.u], no = C.ubNum(g.no);
        return `<button class="bl ub${open ? ' open' : ''}" data-act="upeek" data-ub="${g.u}" aria-label="내 빈칸 ${no}">${open ? '<i>' + no + '</i>' + esc(g.t) : '( ' + no + ' )'}</button>`;
      }
      return `<span data-o="${g.o}">${esc(g.t)}</span>`;
    }).join('');
    return `<p data-k="${k}">` + esc(pre) + body + (lm ? '<em class="lm">메모: ' + esc(lm) + '</em>' : '') + '</p>';
  }).join('') + '</div>';
}
function stepHtml(c, q, m) {
  const done = c.subDone.map((d, i) => d.ck ? `<span class="sd ${d.got >= d.req ? 'o' : d.got * 2 >= d.req ? 't' : 'x'}">${esc(q.subs[i].label || '물음' + (i + 1))} ${d.got}/${d.req}</span>` : `<span class="sd">${esc(q.subs[i].label || '물음' + (i + 1))}</span>`).join('');
  return `<div class="step">${done ? '<div class="sds">' + done + '</div>' : ''}<p class="sl">${esc(m.label || '물음 ' + (c.si + 1))}<small>${c.si + 1} / ${q.subs.length}</small></p><p class="sq">${esc(m.q)}</p></div>`;
}
/** 첫 글자 힌트: 써야 할 항목마다 앞 두 글자(ㄱ: 꼴 항목은 머리글자 + 한 글자). */
const firstOf = m => {
  const out = []; let k = 0;
  for (const it of m.all || m.rel) { // '안 외움' 항목은 그 자리에 괄호로(셈 밖)
    if (m.req && k >= m.req) break;
    const b = /^([ㄱ-ㅎ]):\s*(.*)$/.exec(it.t), s = b ? b[1] + ' ' + b[2].slice(0, 1) + '…' : it.t.slice(0, 2) + '…';
    if (it.sk) out.push('(' + s + ')'); else { out.push(s); k++; }
  }
  return out.join(' · ');
};
/** 이 문항의 '안 외움' 표시(note.skip)와 그것을 넣은 정답 모델. 묻기·힌트 고치기·메모 항목은 표시 없이 원래 모델을 쓴다. */
const skOf = c => C.skipOf(st.notes[c.key]);
const smod = (c, q) => C.subModel(q, c.si, c.mode, skOf(c));
/** '안 외울 항목 고르기' 중인가(정답을 연 그 물음에서만). */
const skPick = c => !!c?.revealed && c.skPick === c.si;
/** 형광펜을 켠 물음인지(정답을 연 뒤, 빈칸 문항 말고). */
const hlPick = c => !!c?.revealed && c.hlPick === c.si && !C.isBlank(qOf(c.key));
/** 원래 힌트(문항 파일): 지금 물음(공통 문항은 지금 형) 몫만. */
const origHint = (c, q, m) => ({m: C.mnemOf(q, c.si, c.mode), k: C.kwordOf(q, c.si, c.mode), f: firstOf(m)});
/** 힌트 고치기가 쓰는 형: 문장 풀기여도 빈칸 문항 그대로(두문자·핵심어·첫 글자는 빈칸 항목에 붙는다). 빈칸 문항의 항목 메모는 문장마다(memoItemsOf). */
const hmode = (c, q) => C.isSen(q, c.mode) ? null : c.mode;
/** 문장 풀기 힌트: 1 내 키워드·두문자, 2 줄마다 첫머리, 3 빈칸이던 말. */
function senHintHtml(c, q) {
  const L = [], kw = C.noteSub(st.notes[c.key], c.si).kw, h = myHint(c, q), om = C.mnemOf(q, c.si, null), sh = C.senHints(q);
  if (c.hint >= 1) { if (kw.length) L.push(['내 키워드', esc(kw.join(' · '))]); L.push(['두문자', esc(h.m || om || '이 문항은 두문자가 없어요'), h.m]); }
  const sk = skOf(c), LI = sk ? C.lineItems(q, c.si) : []; // '안 외움' 줄은 괄호로
  if (c.hint >= 2) L.push(['줄 첫머리', '<ol class="shd">' + sh.heads.map((x, i) => '<li>' + esc(LI[i] && sk[C.imKey(LI[i])] ? '(' + x + ')' : x) + '</li>').join('') + '</ol>', false, true]);
  if (c.hint >= 3) L.push(['빈칸이던 말', '<span class="shx">' + esc(sh.words.join(' · ') || '없음') + '</span>', false, true]);
  return '<div class="hint">' + L.map(([a, b, mine, blk]) => blk ? `<div class="shw"><b>${a}</b>${b}</div>` : `<p><b>${a}${mine ? '<i class="mine">고침</i>' : ''}</b>${b}</p>`).join('') + '<p class="hed"><button class="lnk" data-act="hintEdit">힌트 고치기</button></p></div>';
}
/** 내가 고친 힌트 {m 두문자, k 핵심어, f 첫 글자}. 고친 칸만 있다. */
const myHint = (c, q) => st.notes[c.key]?.hints?.[C.hintKey(q, c.si, c.mode)] || {};
function hintHtml(c, q, m) {
  if (C.isSen(q, c.mode)) return senHintHtml(c, q);
  const L = [], kw = C.noteSub(st.notes[c.key], c.si).kw, h = myHint(c, q), o = origHint(c, q, m);
  if (c.hint >= 1) { if (kw.length) L.push(['내 키워드', kw.join(' · ')]); L.push(['두문자', h.m || o.m || (q.mnem ? '이 물음은 두문자가 없어요' : '이 문항은 두문자가 없어요'), h.m]); }
  if (c.hint >= 2) L.push(['핵심어', h.k || o.k || '없음', h.k]);
  if (c.hint >= 3) L.push(['첫 글자', h.f || o.f, h.f]);
  return '<div class="hint">' + L.map(([a, b, mine]) => `<p><b>${a}${mine ? '<i class="mine">고침</i>' : ''}</b>${esc(b)}</p>`).join('') + '<p class="hed"><button class="lnk" data-act="hintEdit">힌트 고치기</button></p></div>';
}
function writeHtml(c) {
  const t = c.texts[c.si] || '';
  return `<div class="write"><label for="ta">답을 써 보세요</label>
  <textarea id="ta" rows="5" data-chg="ta" placeholder="키보드로 쓰거나 키보드의 마이크로 말해 보세요. Ctrl+Enter = 정답 보기">${esc(t)}</textarea>
  <div class="row" style="margin-top:8px">${S.set.aiKey ? `<button class="pri sm" data-act="aig"${c.aiBusy ? ' disabled' : ''}>${c.aiBusy ? '채점 중…' : 'AI 채점'}</button>` : '<small>AI 채점은 설정에 Gemini API 키를 넣으면 켜져요</small>'}</div>
  ${c.aiMsg && !c.revealed ? `<p class="aimsg">${esc(c.aiMsg)}</p>` : ''}</div>`;
}
export const ansTexts = (q, si, mode) => C.subModel(q, si, mode).groups.filter(g => !g.dim).flatMap(g => g.items.map(it => it.t));
function wordsHtml(text, marks, live) {
  let out = '', pos = 0;
  for (const {s, e, w} of C.splitWords(text)) {
    out += esc(text.slice(pos, s));
    const m = C.markAt(marks, s);
    out += live ? `<button class="mk ${m}" data-act="mk" data-s="${s}" data-e="${e}" aria-label="${esc(w)} ${m === 'x' ? '틀림' : m === 'q' ? '헷갈림' : m === 'o' ? '맞음' : '표시 없음'}">${esc(w)}</button>` : `<span class="mk ${m}">${esc(w)}</span>`;
    pos = e;
  }
  return out + esc(text.slice(pos));
}
function myAnsHtml(c) {
  const t = c.texts[c.si];
  if (!t || !t.trim()) return '';
  return `<section class="my"><h3>내 답안${c.segsOk[c.si] ? ' · AI 표시' : ''}</h3><div class="mytx">${wordsHtml(t, c.marks[c.si], true)}</div>
  <p class="legend"><span class="mk o">초록 맞음</span><span class="mk x">빨강 틀림</span><span class="mk q">주황 헷갈림</span> · 낱말을 누르면 바뀌어요</p></section>`;
}
function pastHtml(c) {
  const last = C.lastAnswers(st.ans[c.key])[c.si];
  if (!last || last.at >= c.openedAt) return '';
  const d = last.d ? last.d.slice(5).replace('-', '.') : '';
  return `<details class="past"${(last.marks || []).some(m => m[2] === 'x') ? ' open' : ''}><summary>지난 내 답안 ${esc(d)} ${esc(C.pickLabel(C.pOf(last)))}</summary><div class="mytx">${wordsHtml(last.text, last.marks, false)}</div></details>`;
}
/** 정답 항목 하나. '안 외움'(it.sk)은 회색 + 꼬리표로 그 자리에, 눌러도 체크되지 않는다. pk = 안 외울 항목 고르기 중(누르면 표시를 켜고 끔). */
/** 정답 글: 형광펜으로 칠한 자리는 진한 노란색, 나머지는 내 키워드만 연하게. */
function hpHtml(it, note) {
  const P = C.hlPlace(it.t, note?.hl?.[C.imKey(it)]);
  let o = 0, h = '';
  for (const p of P) { h += hl(it.t.slice(o, p.s), note?.kw) + '<mark class="hp' + (p.c ? ' g' : '') + '">' + esc(it.t.slice(p.s, p.e)) + '</mark>'; o = p.e; }
  return h + hl(it.t.slice(o), note?.kw);
}
function itemHtml(c, it, inert, note, pk) {
  const a = c.ai[it.id];
  const aiTxt = a ? (a.s === 'hit' ? 'AI: 썼음' : a.s === 'part' ? 'AI: 일부' : 'AI: 빠짐') + (a.why ? ' · ' + a.why : '') : '';
  const im = !it.old && C.isBlank(qOf(c.key)) ? '' : C.itemMemo(note?.items, it); // 빈칸 문항은 빈칸 항목('ㄱ: 답') 말고 문장(줄)에 메모
  const ln = it.parts && note?.ub?.length ? /-l-(\d+)$/.exec(it.id) : null, ubl = ln ? C.ubPlace(qOf(c.key), note.ub).lines[+ln[1]] : null; // 문장으로 풀기 정답 줄: 내 빈칸 문구 밑줄
  const tx = ubl?.length ? C.ubSegs({t: it.t, parts: it.parts}, ubl).map(g => g.L ? '<b class="fl">' + hl(g.t, note?.kw) + '</b>' : g.u != null ? '<u class="ubf">' + hl(g.t, note?.kw) + '</u>' : hl(g.t, note?.kw)).join('')
    : it.parts ? it.parts.map(([t, f]) => f ? '<b class="fl">' + hl(t, note?.kw) + '</b>' : hl(t, note?.kw)).join('') : hpHtml(it, note);
  const hm = !inert && hlPick(c);
  const body = `<span class="ck" aria-hidden="true"></span><span class="tx">${hm ? '<span class="hx">' + tx + '</span>' : tx}${it.sk ? ' <b class="skt">안 외움</b>' : ''}${it.numd ? ' <b class="numd">수치 다름</b>' : ''}${it.r ? ' <small>' + esc(it.r) + '</small>' : ''}${it.o ? '<em class="oth"><b>' + esc(it.ol) + '</b>' + esc(it.o) + '</em>' : ''}${it.n ? '<em>' + esc(it.n) + '</em>' : ''}${a ? `<em class="ai ${a.s}">${esc(aiTxt)}</em>` : ''}${im ? '<em class="im">메모: ' + esc(im) + '</em>' : ''}</span>`;
  const sk = it.sk ? ' sk' : '', on = !it.sk && c.checks[it.id] ? ' on' : '';
  if (hm) return `<div class="it hm${on}${sk}" data-id="${esc(it.id)}">${body}</div>`;
  if (pk && !inert) return `<button class="it pk${sk}" data-act="skipT" data-id="${esc(it.id)}" aria-pressed="${!!it.sk}">${body}</button>`;
  return inert || it.sk ? `<div class="it${on}${sk}">${body}</div>` : `<button class="it${on}" data-act="item" data-id="${esc(it.id)}" aria-pressed="${!!c.checks[it.id]}">${body}</button>`;
}
const ansHead = (c, m) => { const h = Math.min(C.hitsOf(c.checks, m), m.req); return (m.n ? `${m.n}가지만 쓰면 됨 · ` : '') + `기억함 ${h}/${m.req}` + (m.nsk ? ` · 안 외움 ${m.nsk}` : ''); };
function ansHtml(c, q, m, note) {
  let h = `<section class="ans${hlPick(c) ? ' hon' + (hlColor() ? ' g' : '') : ''}" id="ans"><div class="ah"><b>정답</b><span id="cnt">${ansHead(c, m)}</span></div>`;
  if (q.formula && c.mode) { const f = q.formula.find(x => x[0] === c.mode); if (f) h += `<p class="fm">${esc(c.mode)} 답안 = ${esc(f[1])}</p>`; }
  if (c.aiUsed && (c.aiMsg || c.aiWrong.length)) h += `<div class="aib">${c.aiFell ? '<p class="aifell">기본 모델 한도를 넘어 ' + esc(c.aiFell) + '로 채점했어요.</p>' : ''}${c.aiMsg ? '<p><b>AI 총평</b> ' + esc(c.aiMsg) + '</p>' : ''}${c.aiWrong.length ? '<p><b>틀렸거나 정답에 없는 내용</b></p><ul>' + c.aiWrong.map(w => '<li>' + esc(w) + '</li>').join('') + '</ul>' : ''}</div>`;
  const pk = skPick(c), unit = m.sen ? '줄' : C.isBlank(q) ? '빈칸' : '항목';
  h += hlPick(c) ? '<p class="tap skp" role="status"><b>톡 누르거나 옆으로 문질러 칠하세요.</b> 같은 색으로 누르면 지우기, 다른 색이면 바꾸기, 끝을 문지르면 줄이기.<span class="hlc">'
      + [['', '노랑'], ['g', '초록']].map(([v, n]) => `<button type="button" data-act="hlColor" data-c="${v}" aria-pressed="${hlColor() === v}"><i class="${v}" aria-hidden="true"></i>${n}</button>`).join('') + '<button class="lnk" data-act="hlDone">다 칠했어요</button></span></p>'
    : pk ? `<p class="tap skp" role="status"><b>안 외울 ${unit}을 누르세요.</b> 다시 누르면 풀려요. 기억함 셈과 놓친 ${unit}에서 빠져요. <button class="lnk" data-act="skipDone">다 골랐어요</button></p>`
    : '<p class="tap">' + (m.sen ? '굵은 글씨가 빈칸이던 말이에요. 기억한 줄을 누르면 놓친 줄이 쌓여요.' : '기억한 항목을 누르면 놓친 항목이 쌓여요.') + ` 안 눌러도 돼요. <button class="lnk" data-act="skipPick">안 외울 ${unit} 고르기</button>${C.isBlank(q) ? '' : '<span class="sep" aria-hidden="true">·</span><button class="lnk" data-act="hlPick">형광펜</button>'}</p>`;
  for (const g of m.groups) {
    if (!g.items.length && !g.none) continue;
    const list = g.items.map(it => itemHtml(c, it, g.dim, note, pk)).join('') + (g.none ? '<p class="none">' + esc(g.none) + '</p>' : '');
    if (g.dim || g.fold) h += `<details class="grp ${g.tag}${g.dim ? ' dim' : ''}"><summary>${esc(g.dim ? g.note : g.title)} ${g.items.length}개</summary>${list}</details>`;
    else h += `<div class="grp ${g.tag}">${C.isCommon(q) ? '<p class="gt">' + esc(g.title) + ' ' + g.items.length + '</p>' : ''}${list}</div>`;
  }
  h += '<p class="askg"><button class="lnk" data-act="askGem">제미나이에게 묻기</button><span class="sep" aria-hidden="true">·</span><button class="lnk" data-act="askBoth">그림까지 한 번에</button>'
    + '<small>문제·모범답안(쓴 답이 있으면 내 답도)을 복사하고 제미나이를 열어요(화면을 나눠 쓰면 복사만 해요). 묻기만 했어도 같은 대화에 \'그림\'이라고 보내면 그려 주고, 그림만 왔으면 \'설명\'이라고 보내면 글로 설명해 줘요. 그림은 저장해서 메모의 \'그림 넣기\'로 붙일 수 있어요.</small></p>';
  return h + '</section>';
}
/** 외우는 법 팁: 이 물음 몫, 물음이 여럿이면 아래에 접은 '문항 전체 팁 보기'. */
function tipHtml(q, si) {
  const tp = C.tipOf(q, si), all = (q.subs || []).length > 1 && q.tip && tp !== q.tip;
  return (tp ? '<p>' + esc(tp) + '</p>' : '') + (all ? `<details class="tipall"><summary>문항 전체 팁 보기</summary><p>${esc(q.tip)}</p></details>` : '');
}
function moreHtml(c, q) {
  const sec = [], h = myHint(c, q), om = C.mnemOf(q, c.si, c.mode), mm = h.m || om;
  const jd = s => /다름/.test(s) ? 'd' : /같음/.test(s) ? 's' : /표현/.test(s) ? 'e' : '';
  sec.push(['외우는 법', (mm ? `<p><b>두문자${h.m ? '<i class="mine">고침</i>' : ''}</b> ${esc(mm)}${h.m ? `<br><small class="orig">원래: ${esc(om || '없음')}</small>` : ''}</p>` : `<p class="none">${q.mnem ? '이 물음은' : '이 문항은'} 두문자가 없어요.</p>`) + tipHtml(q, c.si) + '<p><button class="lnk" data-act="hintEdit">힌트 고치기</button></p>', true]);
  if (q.diff?.length) sec.push(['규칙·지침 차이 ' + q.diff.length, q.diff.map(d => `<div class="df"><p class="dh"><b>${esc(d[0])}</b><span class="jd ${jd(d[3])}">${esc(d[3])}</span></p><p><i class="kyu">규</i>${esc(d[1])}</p><p><i class="ji">지</i>${esc(d[2])}</p></div>`).join(''), true]);
  if (q.trap) sec.push(['함정', '<p>' + esc(q.trap) + '</p>']);
  if (q.link?.length) sec.push(['함께 볼 조문', '<ul class="lnks">' + q.link.map((l, i) => '<li>' + esc(l) + lkoHtml(C.lkoOf(st.lko, q.no, i)) + '</li>').join('') + '</ul>']);
  if (q.original?.length) sec.push(['근거 원문', q.original.map(o => `<p class="org"><b>${esc(o[0])}</b> ${esc(o[1])}</p>`).join('')]);
  sec.push(['개정·기출', `${q.rev ? '<p>' + esc(q.rev) + '</p>' : ''}${q.past ? '<p>' + esc(q.past) + '</p>' : ''}${q.star_g?.length ? '<p>기술사 같은 조문: ' + esc(q.star_g.join(', ')) + '</p>' : ''}${q.latest ? '<p>최신 시행: ' + esc(q.latest) + '</p>' : ''}`]);
  return '<section class="more">' + sec.map(([t, b, open]) => `<details${open ? ' open' : ''}><summary>${esc(t)}</summary><div class="db">${b}</div></details>`).join('') + '</section>';
}
/** '함께 볼 조문' 원문(2026-12-27): 설명 줄 아래 접힌 '원문 · 제목', 긴 별표는 호마다 한 번 더 접음. 수준(lv)만큼 들여 씀. */
const lkoLines = b => (b || []).map(([lv, t]) => `<p class="lv${Math.min(Math.max(+lv || 0, 0), 4)}">${esc(t)}</p>`).join('');
const lkoHtml = list => list.map(o => `<details class="lko"><summary><span class="lkt">원문</span><span class="lkh">${esc(o.h)}</span></summary><div class="lkb">${o.n ? '<p class="lkn">' + esc(o.n) + '</p>' : ''}${lkoLines(o.b)}${(o.g || []).map(g => `<details class="lkg"><summary>${esc(g.h)}</summary>${lkoLines(g.b)}</details>`).join('')}</div></details>`).join('');
/** 지금 물음에 내 메모(키워드·글·그림)나 이 물음 항목의 항목 메모가 있나. 물음 1은 예전 메모 칸 그대로. */
const hasSubNote = (c, q) => { const n = st.notes[c.key]; return !!n && (C.subHasNote(C.noteSub(n, c.si)) || memoItemsOf(c, q).some(it => C.itemMemo(n.items, it))); };
const memoTitle = (q, si) => (q.subs || []).length > 1 ? '물음 ' + (si + 1) + ' 메모' : '내 메모';
/** 메모 글: 줄바꿈 그대로, '- '로 시작한 줄은 글머리표. */
const memoTextHtml = t => C.memoBlocks(t).map(b => b.ul ? '<ul>' + b.ul.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>' : '<p>' + esc(b.p) + '</p>').join('');
const picAr = p => Number(p?.w) > 0 && Number(p?.h) > 0 ? ` style="aspect-ratio:${Number(p.w)}/${Number(p.h)}"` : '';
/** 그림 칸. mode: 'sm'(카드 메모 칸) · 'big'(보기 화면, 화면 폭 그대로) · 'edit'(빼기 단추). 누르면 크게 보기. */
const picsHtml = (pics, mode) => (pics || []).length ? `<div class="pics ${mode}"${mode === 'edit' ? ' id="mpics"' : ''}>` + pics.map(p => `<span class="pic"><button type="button" class="pv" data-act="picView" data-id="${esc(p.id)}" aria-label="그림 크게 보기"><img data-pic="${esc(p.id)}" alt="내 그림"${mode === 'big' ? picAr(p) : ''}></button>${mode === 'edit' ? `<button type="button" class="del" data-act="picDel" data-id="${esc(p.id)}" aria-label="그림 빼기">✕</button>` : ''}</span>`).join('') + '</div>' : (mode === 'edit' ? '<div class="pics edit" id="mpics"></div>' : '');
function memoBox(c, q) {
  if (!hasSubNote(c, q)) return '';
  const s = C.noteSub(st.notes[c.key], c.si);
  if (!(c.revealed || s.side === 'q')) return '';
  return `<section class="memo"><h3><button type="button" data-act="memo">${memoTitle(q, c.si)}${s.side === 'q' ? ' · 문제와 함께' : ''}</button></h3>${s.kw.length && c.revealed ? '<div class="kws">' + s.kw.map(k => '<span>' + esc(k) + '</span>').join('') + '</div>' : ''}${s.memo.trim() ? '<div class="mtx">' + memoTextHtml(s.memo) + '</div>' : ''}${picsHtml(s.pics, 'sm')}</section>`;
}
function progress() {
  const s = S.sess, n = s.done.length;
  if (s.kind === 'today') { const tot = n + (s.left || 0) || 1; return {pct: Math.round(n / tot * 100), txt: n + '개 풂 · 남은 ' + (s.left || 0)}; }
  if (s.kind === 'drill') { const d = C.drillOf(st.drill, today()); if (!d) return {pct: 100, txt: '반복 묶음'}; return {pct: Math.round((d.done || []).length / d.keys.length * 100), txt: d.round + '/' + d.rounds + '회차 · ' + ((d.done || []).length + 1) + '/' + d.keys.length}; }
  return {pct: Math.round(s.qi / s.keys.length * 100), txt: (s.qi + 1) + ' / ' + s.keys.length};
}

export function renderCard() {
  const c = S.card, q = c && qOf(c.key);
  if (!c || !q || !S.sess) { renderNoCard(); return; }
  S.view = 'card'; showTabs(null);
  const m = smod(c, q), rec = st.recs[c.key], n0 = st.notes[c.key], note = n0 && {items: n0.items, kw: C.noteSub(n0, c.si).kw, ub: n0.ub, hl: C.hlOf(n0)}, pg = progress();
  // 넓은 화면에서 손글씨 판·타이핑 칸은 오른쪽 칸에(사용자 2026-12-20 14:55 KST 질문, 15:04 '타이핑칸도 동일하게. 제작진행해').
  // 왼쪽은 문제·정답과 그 아래 메모 칸·외우는 법 등, 오른쪽 판·칸은 왼쪽을 넘겨도 제자리. 타이핑은 정답 뒤 내 답안이 그 자리에.
  const hand = S.solve === 'hand', wr = c.writing && !c.revealed, mine = c.revealed ? myAnsHtml(c) + pastHtml(c) : '';
  const right = c.writing && c.revealed ? mine : '', wp = WIDE.matches && (hand || wr || !!right);
  const pen = (wr ? writeHtml(c) : '') + (hand ? inkHtml(c, wp) : ''), side = memoBox(c, q) + (c.revealed ? moreHtml(c, q) : '');
  document.body.classList.toggle('wpad-on', wp);
  app().innerHTML = `
  <header class="band top"><div class="wrap wide2"><button class="ghost" data-act="go" data-to="today" aria-label="오늘 화면으로">←<span class="lbl"> 나가기</span></button>
    <div class="prog" aria-hidden="true"><span style="width:${pg.pct}%"></span></div><small>${esc(c.back != null ? '앞 문항' : pg.txt)}</small>
    ${canBack() ? '<button class="ghost" data-act="back" aria-label="이전 문제(Z)">이전</button>' : ''}<button class="ghost" data-act="mapGo" aria-label="이 문항을 지도에서 보기(G)">지도</button><button class="ghost" data-act="sched" aria-label="이 문항 일정">⋯</button>
    <button class="ghost" data-act="fs" aria-label="글자 크기 바꾸기">가</button></div></header>
  <div class="wrap wide2 card"><div class="cols"><main class="mainc">
    ${c.back != null ? `<p class="backn" role="status"><span>앞에서 푼 문항이에요. 시간을 다시 고르면 바꿔 기록해요.</span><button class="lnk" data-act="backKeep">그대로 두기</button></p>` : ''}
    <div class="meta">${metaChips(q, rec)}</div>
    <p class="where">${chName(q.ch.n)} ${esc(q.ch.title)} · ${esc(q.no)}</p>
    <div class="solve"><div class="seg s3" role="group" aria-label="풀이 방식">${SOLVES.map(([k, t]) => `<button data-act="solve" data-v="${k}" class="${S.solve === k ? 'on' : ''}" aria-pressed="${S.solve === k}">${t}</button>`).join('')}</div></div>
    ${C.isCommon(q) ? `<div class="seg" role="group" aria-label="출제 출처">${['규칙형', '지침형'].map(x => `<button data-act="mode" data-mode="${x}" class="${c.mode === x ? 'on' : ''}" aria-pressed="${c.mode === x}">${x} 문제</button>`).join('')}</div>` : ''}
    ${C.isBlank(q) ? `<div class="seg" role="group" aria-label="빈칸 문항 풀이">${[['', '빈칸으로'], [C.SEN, '문장으로']].map(([v, t]) => { const on = (c.mode || '') === v; return `<button data-act="bmode" data-v="${v}" class="${on ? 'on' : ''}" aria-pressed="${on}">${t} 풀기</button>`; }).join('')}</div>` : ''}
    <h1 class="stem">${esc(C.stemOf(q, c.mode))}</h1>
    ${C.isSen(q, c.mode) ? `<p class="sent"><b>주제</b>${esc(q.topic || '')}<small>지문 없이 줄마다 문장으로 써 보세요.${m.nsk ? ` 안 외움 ${m.nsk}줄은 빼고 써도 돼요.` : ''}</small></p>` : q.passage ? passageHtml(c, q) : ''}
    ${q.subs.length > 1 ? stepHtml(c, q, m) : ''}
    ${c.hint ? hintHtml(c, q, m) : ''}
    ${wp ? '' : pen}
    ${c.revealed ? (wp && right ? '' : mine) + ansHtml(c, q, m, note) : ''}
    ${wp ? side : ''}
  </main><aside class="side${wp ? ' wpad' : ''}">${wp ? pen + right : side}</aside></div></div>`;
  fillPics(app());
  renderBar();
  if (hand) mountInk(c, saveSess); else inkUnmount();
  if (c.focusTa) { c.focusTa = false; if (c.writing && !c.revealed) $('#ta')?.focus({preventScroll: true}); } // 타이핑이면 카드를 열 때 입력 칸에
  saveSess();
}
/** 넓은 화면 경계(960)를 넘나들면(태블릿 회전 등) 판·칸 자리가 바뀌므로 카드를 다시 그린다(쓴 글·커서 그대로). */
WIDE.addEventListener('change', () => {
  if (S.view !== 'card' || !S.card || !S.sess) return;
  if (S.solve !== 'hand' && !S.card.writing && !document.body.classList.contains('wpad-on')) return; // 떠올리기면 폭이 바뀌어도 배치가 같아 다시 그리지 않음
  const a = document.activeElement, sel = a?.id === 'ta' ? [a.selectionStart, a.selectionEnd] : null;
  keepText(); renderCard();
  const t = sel && $('#ta'); if (t) { t.focus({preventScroll: true}); try { t.setSelectionRange(sel[0], sel[1]); } catch (e) { /* 고를 수 없음 */ } }
});
export function renderBar() {
  const c = S.card, q = qOf(c.key), last = c.si === q.subs.length - 1, b = bar();
  b.hidden = false;
  if (!c.revealed) {
    b.innerHTML = `<div class="wrap wide2"><div class="bb"><button data-act="hint" class="sec"${c.hint >= 3 ? ' disabled' : ''}>${c.hint >= 3 ? '힌트 끝' : '힌트 ' + (c.hint + 1) + '/3'}</button><button data-act="memo" class="sec" aria-label="내 메모(M)">메모</button>
      <button data-act="rev" class="pri wide">정답 보기</button></div></div>`;
  } else if (!last) {
    const m = smod(c, q), pz = canPass(c), cnt = c.ck?.[c.si] ? `기억함 ${Math.min(C.hitsOf(c.checks, m), m.req)}/${m.req}` : '';
    // 패스 단추가 있으면(2026-12-29) 기억함 셈은 단추 줄 위 한 줄로: 폰 폭에서 '다음 물음'이 좁아지지 않게
    b.innerHTML = `<div class="wrap wide2"><div>${cnt && pz ? `<p class="sug"><span id="bcnt">${cnt}</span></p>` : ''}<div class="bb${pz ? ' wp' : ''}">${cnt && !pz ? `<span class="cntl" id="bcnt">${cnt}</span>` : ''}<button data-act="memo" class="sec" aria-label="내 메모(M)">메모</button><button data-act="retry" class="sec" aria-label="정답을 가리고 이 물음 다시 풀기(키 R)">다시 풀기</button>${pz ? PASS_SEC : ''}<button data-act="nx" class="pri wide">다음 물음</button></div></div></div>`;
  } else {
    const bk = backEntry(c), dn = drillNow(), d = dn.d, inner = bk ? !!bk.inner : dn.inner, ck = C.checkTally(q, c.mode, c.checks, c.ck, skOf(c)), re = !!c.first && Object.keys(c.first).length > 0;
    const ck0 = re ? (f => C.checkTally(q, c.mode, f.checks, f.ck, skOf(c)))(firstView(c)) : null;
    const nRe = re ? Object.values(c.first).reduce((a, f) => a + f.n, 0) : 0;
    const lab = (ck ? '기억함 ' + ck.got + '/' + ck.need : inner ? (bk ? '반복 묶음 ' + bk.round + '회차' : '반복 묶음 ' + d.round + '/' + d.rounds + '회차') : bk ? '다시 고르기' : '언제 다시 볼까요?')
      + (re ? ' · 다시 ' + nRe + '번' + (ck0 ? '(처음 ' + ck0.got + '/' + ck0.need + ')' : '') : '') + (bk && !inner ? ' · 처음 고른 것 ' + C.pickLabel(bk.p) : '');
    const rt = `<span class="rtr"><button class="lnk" data-act="memo" aria-label="내 메모(M)">메모</button><button class="lnk" data-act="retry" aria-label="정답을 가리고 이 물음 다시 풀기(키 R)">↺ 다시 풀기</button>${q.subs.length > 1 ? '<button class="lnk" data-act="retryAll">물음 1부터</button>' : ''}</span>`;
    const head = `<p class="sug"><span id="bcnt">${lab}${c.hintUsed ? ' · 힌트 씀' : ''}</span>${rt}</p>`;
    b.innerHTML = bk && laterSame(S.sess, c.back)
      ? `<div class="wrap wide2"><div>${head}<p class="hint2 bkn">이 문항은 뒤에서 또 풀었어요. 시간은 뒤의 것에서 바꿀 수 있어요.</p><div class="bb"><button data-act="backKeep" class="pri wide">그대로 두기</button></div></div></div>`
      : inner
      ? `<div class="wrap wide2"><div>${head}<div class="bb">${bk ? '<button data-act="backKeep" class="sec">그대로 두기</button><button data-act="drillNext" class="pri wide">다시 기록</button>' : `<button data-act="drillNext" class="pri wide">다음 · 시간은 ${d.rounds}회차에서 골라요</button>`}</div></div></div>`
      : `<div class="wrap wide2"><div>${head}<div class="tb${canPass(c) ? ' wp' : ''}" role="group" aria-label="다시 볼 때">${canPass(c) ? PASS_TB : ''}${PICKS.map((p, i) => { const l = C.pickLabel(pmin(p)), was = bk && bk.p === pmin(p); return `<button class="tbtn b-${C.bucketOf(pmin(p))}${p.day ? ' day' : ''}${was ? ' was' : ''}" data-act="pick" data-i="${i}" aria-label="${l} 뒤에 다시 보기(키 ${i + 1})${was ? ', 처음 고른 것' : ''}">${l}</button>`; }).join('')}<button class="tbtn tmore" data-act="moreSheet">더보기</button></div></div></div>`;
  }
  setBarH();
}
function renderNoCard() {
  S.view = 'card'; showTabs('card'); bar().hidden = true;
  app().innerHTML = `<header class="band top"><div class="wrap"><h1>카드</h1></div></header><main class="wrap"><div class="box"><p>지금 푸는 카드가 없어요.</p><p class="note">오늘 화면에서 공부를 시작하거나 골라 보기에서 문항을 고르세요.</p>
  <div class="row"><button class="pri" data-act="go" data-to="today">오늘 화면</button><button class="sec" data-act="go" data-to="pick">골라 보기</button></div></div></main>`;
}

/* ---------- 끝 화면 ---------- */
let endTimer = 0;
export function renderEnd() {
  S.view = 'end'; showTabs('card'); bar().hidden = true; clearInterval(endTimer);
  const s = S.sess || {done: [], kind: 'today'}, n = {now: 0, tmr: 0, later: 0};
  for (const d of s.done) { const k = C.bucketOf(C.pOf(d)); if (k) n[k]++; }
  let head = '오늘 공부 끝', sub = '고른 시간에 맞춰 다시 나와요', cont = '';
  if (s.kind === 'today' && st.qs) {
    const t = C.buildToday(st.qs, st.recs, S.set, now(), st.drill);
    const live = C.liveNext(t), np = t.passed.length;
    if (t.nextAt && (live || !np)) { const mn = Math.max(1, Math.ceil((t.nextAt - now()) / 60000)); head = '다음 문항까지 ' + mn + '분'; sub = C.hm(t.nextAt) + '에 다시 볼 문항이 있어요. 앱을 열어 두거나 그때 다시 여세요.'; }
    endTimer = setInterval(() => {
      if (S.view !== 'end') { clearInterval(endTimer); return; }
      const t2 = C.buildToday(st.qs, st.recs, S.set, now(), st.drill), el = $('#endh');
      if (C.liveNext(t2)) { clearInterval(endTimer); renderEnd(); }
      else if (el && t2.nextAt && !t2.passed.length) el.textContent = '다음 문항까지 ' + Math.max(1, Math.ceil((t2.nextAt - now()) / 60000)) + '분';
    }, 30000);
    if (live) { head = '이어서 볼 문항이 있어요'; sub = '때가 된 문항이 생겼어요.'; cont = '<button class="go" data-act="contToday">이어서 공부</button>'; }
    else if (np) { head = '패스한 문항만 남았어요'; sub = '패스한 ' + np + '문항을 지금 다시 볼 수 있어요.' + (t.nextAt ? ' ' + C.hm(t.nextAt) + '에 다시 볼 문항이 오면 그 문항부터 나와요.' : ''); cont = '<button class="go" data-act="contToday">패스한 문항 보기</button>'; }
  } else if (s.kind === 'drill') {
    const d = C.drillOf(st.drill, today());
    head = d ? d.round + '회차는 ' + C.hm(d.nextAt) + '부터' : '반복 묶음 끝';
    sub = d ? '이번 회차를 마쳤어요.' : '정한 횟수를 모두 돌았어요.';
  } else if (s.kind === 'pick' || s.kind === 'one') {
    const np = s.keys ? s.keys.slice(s.qi || 0).filter(k => qOf(k)).length : 0; // 방금 패스한 문항만 남음(nextCard)
    if (np) { head = '패스한 문항만 남았어요'; sub = '패스한 ' + np + '문항을 지금 다시 볼 수 있어요.'; cont = '<button class="go" data-act="passAgain">패스한 문항 보기</button>'; }
    else head = '고른 문항을 다 풀었어요';
  }
  app().innerHTML = `<section class="hero band"><div class="wrap"><p class="sub">${esc(s.done.length)}번 풀었어요</p><div class="dd"><b id="endh">${esc(head)}</b><small>${esc(sub)}</small></div>
    <div class="today endl">${['now', 'tmr', 'later'].map(k => `<div><b class="b-${k}">${n[k]}</b><span>${C.BUCKET[k]}</span></div>`).join('')}</div>
    ${cont}<button class="go" data-act="go" data-to="today" style="margin-top:8px${cont ? ';background:rgba(255,255,255,.15);color:#fff' : ''}">오늘 화면으로</button>${canBack() ? '<button class="go" data-act="back" style="margin-top:8px;background:rgba(255,255,255,.15);color:#fff">이전 문제 다시 보기</button>' : ''}</div></section>
    <main class="wrap"><ul class="list">${s.done.slice().reverse().map(d => `<li><span class="ty b-${C.bucketOf(C.pOf(d))}">${esc(C.pickLabel(C.pOf(d)) || '묶음')}</span><button class="tt" data-act="one" data-key="${esc(d.key)}"><b>${esc(d.topic)}</b><small>${esc(d.no)}</small></button><span></span></li>`).join('')}</ul></main>`;
}
ACT.contToday = () => { if (!S.sess || S.sess.kind !== 'today') S.sess = {kind: 'today', done: [], at: now()}; nextCard(); };

/* ---------- 동작 ---------- */
const keepText = () => { const ta = $('#ta'); if (ta && S.card) S.card.texts[S.card.si] = ta.value; };
const ready = () => allReady() || (toast('기록을 아직 받는 중이에요. 잠시 뒤 다시 눌러 주세요.'), false);
CHG.ta = el => { if (!S.card) return; S.card.texts[S.card.si] = el.value; sess.set('draft:' + S.card.key + ':' + S.card.si, el.value); saveSess(); };
ACT.item = btn => {
  const c = S.card, id = btn.dataset.id, q = qOf(c.key);
  c.checks[id] = !c.checks[id]; (c.ck ||= {})[c.si] = true;
  btn.classList.toggle('on', c.checks[id]); btn.setAttribute('aria-pressed', c.checks[id]);
  const m = smod(c, q), cnt = $('#cnt'); if (cnt) cnt.textContent = ansHead(c, m);
  renderBar(); saveSess();
};
/* 안 외울 항목 고르기(사용자 2026-12-28 '좋아 진행해'): 정답을 연 뒤 안내 줄의 단추로 켜고, 그동안 항목을 누르면 체크 대신 '안 외움'을 켜고 끈다.
   누를 때마다 바로 저장(note.skip)하고 그 항목·셈만 바꿔 그린다(접어 둔 '다른 정답'이 닫히지 않게). '다 골랐어요'에서 카드 전체(힌트·지문 빈칸)를 다시 그린다. */
ACT.skipPick = () => { const c = S.card; if (!c?.revealed) return; keepText(); c.skPick = c.si; c.hlPick = null; renderCard(); saveSess(); };
ACT.skipDone = () => { const c = S.card; if (!c) return; c.skPick = null; renderCard(); saveSess(); };
ACT.skipT = btn => {
  const c = S.card, q = c && qOf(c.key);
  if (!q || !skPick(c) || !ready()) return;
  const id = btn.dataset.id, it = C.subModel(q, c.si, c.mode).groups.flatMap(g => g.items).find(x => x.id === id);
  if (!it) return;
  const k = C.imKey(it), n0 = st.notes[c.key] || {}, sk = Object.assign({}, C.skipOf(n0) || {});
  if (sk[k]) delete sk[k]; else sk[k] = 1;
  putDoc('note', c.key, Object.assign({kw: [], memo: '', items: {}, side: 'a', pics: []}, n0, {key: c.key, no: q.no, skip: sk, at: Math.max(now(), (n0.at || 0) + 1)}));
  const m = smod(c, q), it2 = m.groups.flatMap(g => g.items).find(x => x.id === id), n1 = st.notes[c.key];
  btn.outerHTML = itemHtml(c, it2, false, n1 && {items: n1.items, kw: C.noteSub(n1, c.si).kw, ub: n1.ub, hl: C.hlOf(n1)}, true);
  const cnt = $('#cnt'); if (cnt) cnt.textContent = ansHead(c, m);
  $(`[data-act="skipT"][data-id="${CSS.escape(id)}"]`)?.focus({preventScroll: true});
  renderBar();
};
/* ---------- 형광펜(사용자 2027-01-02 '진행해') ----------
   정답을 연 뒤 안내 줄의 '형광펜'으로 켠다. 톡 = 낱말(끝 조사는 뺌), 옆으로 문지르기 = 그 구간, 칠한 곳 안만 문지르기 = 줄이기(C.hlDrag), 같은 색 칠을 톡 = 지우기, 다른 색 칠을 톡 = 색 바꾸기. 위아래로 밀면 화면 넘기기(.hm의 touch-action: pan-y → pointercancel).
   손을 뗄 때마다 바로 저장(note.hl)하고 그 항목만 다시 그린다. 문지르는 동안은 CSS 하이라이트로만 보여 글 자리가 안 움직인다. */
ACT.hlPick = () => { const c = S.card; if (!c?.revealed) return; keepText(); c.hlPick = c.si; c.skPick = null; renderCard(); saveSess(); };
/** 지금 형광펜 색: '' 노랑, 'g' 옅은 초록. 마지막에 고른 색을 기기마다 기억. */
const hlColor = () => pref.get('hlc', '') === 'g' ? 'g' : '';
ACT.hlColor = b => {
  pref.set('hlc', b.dataset.c);
  document.querySelectorAll('.hlc [data-act=hlColor]').forEach(x => x.setAttribute('aria-pressed', x === b)); // 카드를 다시 그리면 펼친 '다른 정답'이 닫히므로 단추만
  $('.ans.hon')?.classList.toggle('g', b.dataset.c === 'g');
};
ACT.hlDone = () => { const c = S.card; if (!c) return; c.hlPick = null; renderCard(); saveSess(); };
let hlW = null; // 조사를 뗄 때 보는 말 모음(문항이 바뀌면 다시)
const hlWords = () => (hlW?.qs === st.qs ? hlW : (hlW = {qs: st.qs, set: C.wordSet(st.qs)})).set;
function hlSave(id, fn) {
  const c = S.card, q = c && qOf(c.key);
  if (!q || !hlPick(c) || !ready()) return;
  const it = smod(c, q).groups.flatMap(g => g.items).find(x => x.id === id);
  if (!it) return;
  const k = C.imKey(it), n0 = st.notes[c.key] || {}, all = Object.assign({}, C.hlOf(n0) || {}), L = fn(it.t, all[k] || []);
  if (!L) return;
  if (L.length) all[k] = L; else delete all[k];
  putDoc('note', c.key, Object.assign({kw: [], memo: '', items: {}, side: 'a', pics: []}, n0, {key: c.key, no: q.no, hl: all, at: Math.max(now(), (n0.at || 0) + 1)}));
  const n1 = st.notes[c.key], el = $(`.ans .it.hm[data-id="${CSS.escape(id)}"]`);
  if (el) el.outerHTML = itemHtml(c, it, false, n1 && {items: n1.items, kw: C.noteSub(n1, c.si).kw, ub: n1.ub, hl: C.hlOf(n1)}, false);
}
/** 그 항목에 지금 칠해 둔 목록. */
const hlList = id => { const c = S.card, it = smod(c, qOf(c.key)).groups.flatMap(g => g.items).find(x => x.id === id); return (it && C.hlOf(st.notes[c.key])?.[C.imKey(it)]) || []; };
let hg = null; // 지금 칠하는 손: {id, el, touch, x, y, ch: 글자마다 [글 노드, 자리, 네모], a, b, drag}
/** 글자마다 화면 자리. 누를 때 한 번만 잰다. */
function hlChars(hx) {
  const out = [], w = document.createTreeWalker(hx, NodeFilter.SHOW_TEXT), r = document.createRange();
  for (let n; (n = w.nextNode());) for (let i = 0; i < n.length; i++) { r.setStart(n, i); r.setEnd(n, i + 1); out.push([n, i, r.getBoundingClientRect()]); }
  return out;
}
/** 누른 자리에서 가장 가까운 글자(줄이 먼저). d = 떨어진 거리. */
function hlAt(ch, x, y) {
  let best = -1, bd = Infinity, d = 0;
  ch.forEach(([, , r], i) => {
    if (!r.width) return;
    const dx = Math.max(r.left - x, 0, x - r.right), dy = Math.max(r.top - y, 0, y - r.bottom), v = dy * 1000 + dx;
    if (v < bd) { bd = v; best = i; d = Math.hypot(dx, dy); }
  });
  return {i: best, d};
}
const hlSpan = g => [Math.min(g.a, g.b), Math.max(g.a, g.b) + 1];
/** 문지르는 동안 손을 떼면 어떻게 될지 미리 보이기: 새로 칠하거나 색이 바뀔 글자는 그 색(hlnow·hlnowg), 지워질 글자는 바탕색(hloff). */
function hlShow(g) {
  if (!window.CSS?.highlights || !window.Highlight) return;
  for (const k of ['hlnow', 'hlnowg', 'hloff']) CSS.highlights.delete(k);
  if (!g) return;
  const t = g.ch.map(([n, i]) => n.data[i]).join(''), L = C.hlDrag(t, g.list, ...hlSpan(g), g.touch, g.c);
  if (!L) return;
  const on = l => { const a = new Uint8Array(t.length); for (const p of C.hlPlace(t, l)) a.fill(p.c ? 2 : 1, p.s, p.e); return a; }, A = on(g.list), B = on(L), N = ['hloff', 'hlnow', 'hlnowg'], R = {hloff: [], hlnow: [], hlnowg: []};
  g.ch.forEach(([n, i], k) => { if (A[k] === B[k]) return; const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); R[N[B[k]]].push(r); });
  for (const k in R) if (R[k].length) CSS.highlights.set(k, new Highlight(...R[k]));
}
const hlEnd = () => { hg = null; hlShow(null); };
document.addEventListener('pointerdown', e => {
  if (hg) { hlEnd(); return; } // 두 번째 손가락: 그만둠
  const el = e.target instanceof Element ? e.target.closest('.ans .it.hm') : null, hx = el?.querySelector('.hx');
  if (!hx || e.button !== 0 || !e.isPrimary) return;
  const ch = hlChars(hx), p = hlAt(ch, e.clientX, e.clientY);
  if (p.i < 0) return;
  hg = {id: e.pointerId, el, touch: e.pointerType === 'touch', x: e.clientX, y: e.clientY, ch, a: p.i, b: p.i, d: p.d, drag: false, c: hlColor(), list: hlList(el.dataset.id)};
  try { el.setPointerCapture(e.pointerId); } catch { /* 이미 뗀 손 */ }
});
document.addEventListener('pointermove', e => {
  if (!hg || e.pointerId !== hg.id) return;
  const dx = Math.abs(e.clientX - hg.x), dy = Math.abs(e.clientY - hg.y);
  if (!hg.drag && Math.hypot(dx, dy) < 7) return;
  if (!hg.drag && e.pointerType !== 'mouse' && dy > dx) { hlEnd(); return; } // 손가락·펜을 위아래로: 화면 넘기기
  hg.drag = true; hg.b = hlAt(hg.ch, e.clientX, e.clientY).i; hlShow(hg);
});
document.addEventListener('pointerup', e => {
  if (!hg || e.pointerId !== hg.id) return;
  const g = hg, id = g.el.dataset.id;
  hlEnd();
  if (!g.el.isConnected) return;
  if (g.drag) { const [s, x] = hlSpan(g); hlSave(id, (t, L) => C.hlDrag(t, L, s, x, g.touch, g.c)); return; }
  if (g.d > 14) return; // 글에서 먼 빈 곳
  hlSave(id, (t, L) => {
    const on = C.hlPlace(t, L).find(p => p.s <= g.a && g.a < p.e), w = on ? null : C.hlWord(t, g.a);
    if (on) return (on.c || '') === g.c ? L.filter((_, i) => i !== on.i) : C.hlAdd(t, L, on.s, on.e, g.c);
    return w && C.hlAdd(t, L, ...C.hlStem(t, w, hlWords()), g.c);
  });
});
document.addEventListener('pointercancel', e => { if (hg && e.pointerId === hg.id) hlEnd(); }); // 화면을 넘기기 시작함
/** 빈칸을 누르면 그 답, 다시 누르면 빈칸으로(사용자 2026-12-20 15:18 KST 질문, 15:20 '좋아 제작진행해'). 정답 연 뒤에는 그대로. 기록에는 안 남음. */
ACT.peek = b => { if (S.card.revealed) return; keepText(); const id = b.dataset.bp; S.card.peek[id] = !S.card.peek[id]; renderCard(); };
ACT.upeek = b => { if (S.card.revealed) return; keepText(); const u = S.card.upeek || (S.card.upeek = {}), i = b.dataset.ub; u[i] = !u[i]; renderCard(); };
ACT.mode = b => {
  const c = S.card; keepText(); if (c.mode === b.dataset.mode) return;
  const back = c.si > 0; // 물음 2부터 형을 바꾸면 앞 물음도 그 형으로 다시 푼다
  c.mode = b.dataset.mode; c.checks = {}; c.ck = {}; c.ai = {}; c.marks = {}; c.keep = {}; c.segsOk = {}; delete c.first;
  if (back) { c.si = 0; c.subDone = []; c.revealed = false; c.hint = 0; c.aiMsg = ''; c.aiWrong = []; }
  renderCard(); if (back) toast('물음 1부터 ' + c.mode + '으로 다시 풀어요.');
};
/** 빈칸 문항 [빈칸으로|문장으로] 풀기: 그 자리에서 바꾼다(체크·AI 채점·표시는 새로). 기록은 같은 문항 하나. */
ACT.bmode = b => {
  const c = S.card; keepText(); const v = b.dataset.v === C.SEN ? C.SEN : null; if ((c.mode || null) === v) return;
  c.mode = v; c.checks = {}; c.ck = {}; c.ai = {}; c.marks = {}; c.keep = {}; c.segsOk = {}; c.peek = {}; c.upeek = {}; c.aiMsg = ''; c.aiWrong = []; delete c.first;
  renderCard();
};
ACT.solve = b => { // 카드 밖(오늘 화면 등)에서 바꾸면 지금 화면에 머문다
  keepText(); S.solve = b.dataset.v; pref.set('solve', S.solve); if (S.card) S.card.writing = S.solve === 'type';
  if (S.card && S.view === 'card') { renderCard(); if (S.card.writing && !S.card.revealed) $('#ta')?.focus(); } else ACT._rerender?.();
};
ACT.hint = () => { const c = S.card; keepText(); c.hint = Math.min(3, c.hint + 1); c.hintUsed = true; renderCard(); };
ACT.rev = () => reveal();
ACT.nx = () => nextSub();
ACT.fs = () => { const v = (Number(document.documentElement.dataset.fs || 0) + 1) % 3; document.documentElement.dataset.fs = v; pref.set('fs', v); };
ACT.pick = b => choose(PICKS[+b.dataset.i]);
ACT.drillNext = () => choose(null);
ACT.one = b => openOne(b.dataset.key);
ACT.mk = b => {
  const c = S.card, s = +b.dataset.s, e = +b.dataset.e;
  const cur = C.markAt(c.marks[c.si], s), nx = C.cycleMark(cur);
  c.marks[c.si] = C.setMark(c.marks[c.si], s, e, nx);
  c.keep[c.si] = Object.assign({}, c.keep[c.si], {[s]: nx});
  b.className = 'mk ' + nx; saveSess();
};

export function reveal() {
  const c = S.card, q = qOf(c.key); keepText();
  c.revealed = true;
  if (undoPass) { undoPass = null; toastHide(); } // 다음 문항 정답을 열면 패스 되돌리기는 끝(안내가 시간 단추를 가리지 않게)
  const t = c.texts[c.si];
  if (t && t.trim() && !c.segsOk[c.si]) {
    const auto = C.autoMarks(t, ansTexts(q, c.si, c.mode)), keep = c.keep[c.si] || {};
    c.marks[c.si] = auto.filter(m => !(m[0] in keep)).concat(Object.entries(keep).filter(([, v]) => v).map(([s, v]) => { const w = C.splitWords(t).find(x => x.s === +s); return [+s, w ? w.e : +s, v]; })).sort((a, b) => a[0] - b[0]);
  }
  renderCard();
  if (!q.passage) $('#ans')?.scrollIntoView({block: S.solve === 'hand' || document.body.classList.contains('wpad-on') ? 'nearest' : 'start'}); // 손글씨는 쓴 판이 보이게 조금만, 오른쪽 판 칸이면 문제가 보이게
}
export function nextSub() {
  const c = S.card, q = qOf(c.key), m = smod(c, q);
  c.subDone[c.si] = {got: Math.min(C.hitsOf(c.checks, m), m.req), req: m.req, ck: !!c.ck?.[c.si]};
  c.si++; c.revealed = false; c.hint = 0; c.aiMsg = ''; c.aiWrong = [];
  c.writing = S.solve === 'type' || c.writing;
  renderCard(); window.scrollTo(0, 0);
  if (c.writing) $('#ta')?.focus();
}
/** 다시 볼 시간(pick)을 기록하고 다음 카드로. 반복 묶음의 마지막이 아닌 회차는 pick 없이 기록만 한다. */
export function choose(pick) {
  const c = S.card, q = qOf(c.key), key = c.key;
  if (!c.revealed || c.si !== q.subs.length - 1) return;
  if (!allReady()) { toast('기록을 아직 받는 중이에요. 잠시 뒤 다시 눌러 주세요.'); return; }
  if (c.back != null) { regrade(pick); return; }
  const {d, inner} = drillNow();
  if (!pick && !inner) return;
  if (undoPass) { undoPass = null; toastHide(); }
  const snap = backSnap(c), rec0 = st.recs[key] ? clone(st.recs[key]) : null; // '이전'으로 다시 고를 때 쓸 고르기 전 기록
  const n = now(), ctx = {q, now: n, set: S.set, ck: C.checkTally(q, c.mode, c.checks, c.ck, skOf(c)), hint: c.hintUsed, ai: c.aiUsed, mode: c.mode || '', drill: d ? d.round : null};
  const rec = inner ? C.applyRound(st.recs[key], ctx) : C.applyPick(st.recs[key], pick, ctx);
  putDoc('rec', key, rec);
  const p = inner ? null : rec.p, ents = [];
  for (const [si, text] of Object.entries(c.texts)) if (text && text.trim()) ents.push({d: rec.hist[rec.hist.length - 1].d, at: n, si: +si, text: text.slice(0, 20000), marks: c.marks[si] || C.autoMarks(text, ansTexts(q, +si, c.mode)), p, ai: !!c.segsOk[si]});
  if (ents.length) putDoc('ans', key, C.addAnswers(st.ans[key], ents, key, q.no));
  if (d) { const d2 = C.drillAfter(d, key, n); if (d2) putApp('drill', d2); else delApp('drill'); }
  for (const si of Object.keys(c.texts)) sess.set('draft:' + key + ':' + si, null);
  S.sess.done.push({key, p, no: q.no, topic: q.topic});
  const s = S.sess, h = (s.hist ||= []);
  h.push({key, p, inner, round: d ? d.round : null, at: n, rec0, card: snap, di: s.done.length - 1});
  if (h.length > BACK_MAX) h.splice(0, h.length - BACK_MAX);
  if (S.sess.keys) S.sess.qi++;
  nextCard();
}

/* ---------- 이전 문제: 이 묶음에서 시간을 고른 문항으로 돌아가 다시 보거나 시간을 다시 고른다(사용자 요청 2026-12-14 21:16, 21:21 제작 지시) ----------
   시간을 고를 때 고르기 전 기록(rec0)과 카드 상태를 묶음(hist, 최근 BACK_MAX개)에 둔다. 이전 화면에서 다시 고르면 rec0에서 새로 계산해
   덮어쓰므로 처음 고른 것은 없던 일이 된다(회독 수가 두 번 오르지 않음). '그대로 두기'는 아무것도 쓰지 않고 하던 문항(resume)으로 돌아간다.
   반복 묶음의 회차 진행(drill 문서)은 건드리지 않는다. 같은 문항을 뒤에서 또 풀었으면 앞의 것은 보기만 한다. */
const BACK_MAX = 20;
const clone = o => o == null ? null : JSON.parse(JSON.stringify(o));
/** 카드 상태 사본. 손글씨는 그 문항을 푸는 동안만이라 빼고, 하던 문항으로 돌아올 때(keepInk)만 둔다. */
const backSnap = (c, keepInk) => { const {ink, ...rest} = c; return Object.assign(clone(rest), {aiBusy: false, focusTa: false, back: null}, keepInk && ink ? {ink: clone(ink)} : {}); };
const backEntry = c => c?.back != null ? S.sess?.hist?.[c.back] || null : null;
const laterSame = (s, i) => (s?.hist || []).slice(i + 1).some(e => e.key === s.hist[i].key);
/** 더 앞으로 갈 문항이 있나. */
function backTarget() {
  const s = S.sess, h = s?.hist || [];
  for (let i = (s?.backIdx != null ? s.backIdx : h.length) - 1; i >= 0; i--) if (qOf(h[i].key)) return i;
  return -1;
}
const canBack = () => backTarget() >= 0;
function showCard() { saveSess(); if (location.hash !== '#card') location.hash = '#card'; else renderCard(); window.scrollTo(0, 0); }
ACT.back = () => {
  const s = S.sess, i = backTarget();
  if (i < 0) return;
  if (S.card?.aiBusy) { toast('AI 채점이 끝난 뒤에 눌러 주세요.'); return; }
  if (s.backIdx == null) { keepText(); s.resume = {card: S.card ? backSnap(S.card, true) : null, qi: s.qi ?? null}; }
  s.backIdx = i;
  S.card = Object.assign(clone(s.hist[i].card), {back: i, openedAt: now(), skPick: null, hlPick: null});
  showCard();
};
/** 이전 화면을 끝내고 하던 문항(없으면 다음 문항이나 끝 화면)으로. */
function backResume() {
  const s = S.sess, r = s.resume || {card: null, qi: null}, bk = S.card;
  if (bk?.back != null && bk.key !== r.card?.key) for (const si of Object.keys(bk.texts || {})) sess.set('draft:' + bk.key + ':' + si, null);
  s.backIdx = null; s.resume = null;
  if (s.keys && r.qi != null) s.qi = r.qi;
  if (r.card && qOf(r.card.key)) { S.card = r.card; showCard(); }
  else { S.card = null; nextCard(); }
}
ACT.backKeep = () => backResume();

/* ---------- 패스: 회독에 안 세고 그 묶음 맨 뒤로(사용자 요청 2026-12-28 23:52, 고친 계획 2026-12-29 00:01, 제작 지시 00:12) ----------
   rec 문서에 pass(누른 시각)만 남긴다. reps·hist·miss·due는 그대로라 회독·오늘 푼·놓친 항목·다음 볼 날이 안 바뀐다.
   오늘 공부는 남은 복습·새 문항·앞당길 문항을 다 본 뒤(core.buildToday passed), 골라 보기·지도 묶음은 묶음 맨 뒤로.
   그 문항을 풀면(시간 고르기·반복 회차) baseRec가 지운다. 반복 묶음과 '이전'으로 다시 보는 문항에는 없다. */
const canPass = c => !!c?.revealed && c.back == null && !!S.sess && S.sess.kind !== 'drill';
const PASS_TB = '<button class="tbtn tpass" data-act="pass" aria-label="패스: 회독에 안 세고 맨 뒤로(키 P)">패스</button>';
const PASS_SEC = '<button data-act="pass" class="sec" aria-label="패스: 회독에 안 세고 맨 뒤로(키 P)">패스</button>';
let undoPass = null;
ACT.pass = () => {
  const c = S.card, q = c && qOf(c.key), s = S.sess;
  if (!q || !canPass(c) || !ready()) return;
  if (c.aiBusy) { toast('AI 채점이 끝난 뒤에 눌러 주세요.'); return; }
  keepText();
  const key = c.key, r0 = st.recs[key] || null, t = now();
  const u = {key, r0: clone(r0), card: backSnap(c, true), keys: s.keys ? [...s.keys] : null, qi: s.qi ?? null};
  putDoc('rec', key, Object.assign({key, no: q.no, reps: 0}, r0, {pass: t, at: Math.max(t, (r0?.at || 0) + 1)}));
  if (s.keys) { s.keys.splice(s.qi, 1); s.keys.push(key); }
  for (const si of Object.keys(c.texts)) sess.set('draft:' + key + ':' + si, null);
  nextCard({pass: key});
  undoPass = Object.assign(u, {view: S.view, after: S.card?.key ?? null});
  toast('패스했어요', 6000, {act: 'passUndo', label: '되돌리기'});
};
/** 방금 한 패스를 없던 일로: 기록을 패스 전으로, 묶음 순서와 카드(체크·쓴 답 그대로)도 되돌린다. 그 뒤 다른 문항을 풀었으면 안 함. */
ACT.passUndo = () => {
  const u = undoPass; undoPass = null; toastHide();
  if (!u || !S.sess || S.view !== u.view || (S.card?.key ?? null) !== u.after || !qOf(u.key) || !ready()) return;
  const cur = st.recs[u.key];
  if (u.r0) putDoc('rec', u.key, Object.assign({}, u.r0, {at: Math.max(now(), (cur?.at || 0) + 1)})); else delDoc('rec', u.key);
  if (u.keys) { S.sess.keys = u.keys; S.sess.qi = u.qi; }
  S.card = Object.assign(u.card, {openedAt: now(), skPick: null, hlPick: null});
  showCard();
};
ACT.passAgain = () => { if (S.sess?.keys) nextCard(); else ACT.contToday(); };
/** 이전 화면에서 시간을 다시 고름: 고르기 전 기록에서 새로 계산해 덮어쓴다. */
function regrade(pick) {
  const s = S.sess, c = S.card, i = c.back, e = s?.hist?.[i], q = qOf(c.key);
  if (!e || e.key !== c.key || !q) { backResume(); return; }
  if (laterSame(s, i)) return;
  if (e.inner) pick = null; else if (!pick) return;
  const n = now(), ctx = {q, now: n, set: S.set, ck: C.checkTally(q, c.mode, c.checks, c.ck, skOf(c)), hint: c.hintUsed, ai: c.aiUsed, mode: c.mode || '', drill: e.round};
  const rec = e.inner ? C.applyRound(e.rec0, ctx) : C.applyPick(e.rec0, pick, ctx);
  rec.at = Math.max(n, (st.recs[e.key]?.at || 0) + 1); // 늦은 쪽만 남김 규칙에 막히지 않게
  putDoc('rec', e.key, rec);
  const p = e.inner ? null : rec.p, ents = [];
  for (const [si, text] of Object.entries(c.texts)) if (text && text.trim()) ents.push({d: rec.hist[rec.hist.length - 1].d, at: n, si: +si, text: text.slice(0, 20000), marks: c.marks[si] || C.autoMarks(text, ansTexts(q, +si, c.mode)), p, ai: !!c.segsOk[si]});
  const a0 = st.ans[e.key], list0 = a0?.list || [], kept = list0.filter(x => x.at !== e.at); // 처음 고를 때 넣은 내 답안은 빼고 다시 넣는다
  if (ents.length || kept.length !== list0.length) { const a = C.addAnswers(a0 ? Object.assign({}, a0, {list: kept}) : null, ents, e.key, q.no); a.at = Math.max(a.at || 0, n, (a0?.at || 0) + 1); putDoc('ans', e.key, a); }
  for (const si of Object.keys(c.texts)) sess.set('draft:' + e.key + ':' + si, null);
  if (s.done[e.di]?.key === e.key) s.done[e.di] = {key: e.key, p, no: q.no, topic: q.topic};
  Object.assign(e, {p, at: n, card: backSnap(c)}); // 다시 '이전'으로 오면 바꾼 대로 보인다
  toast(p == null ? '다시 기록했어요.' : C.pickLabel(p) + ' 뒤로 바꿨어요.');
  backResume();
}

/* ---------- 다시 풀기: 정답을 본 뒤 외웠다가 바로 다시 푼다. 기록(기억한 수·놓친 항목·내 답안·힌트)은 다시 푼 결과(사용자 결정 2026-12-13). 처음 푼 체크는 막대 머리에 보이려고만 둔다. ---------- */
const subKeys = (o, si) => Object.keys(o || {}).filter(k => k.startsWith(si + '-'));
function keepFirst(c, si) { // 그 물음을 처음 푼 체크는 한 번만 따로 둔다(보이기만)
  const f = (c.first ||= {});
  if (f[si]) { f[si].n++; return; }
  f[si] = {n: 1, checks: Object.fromEntries(subKeys(c.checks, si).map(k => [k, c.checks[k]])), ck: !!c.ck?.[si], text: c.texts[si] || '', marks: c.marks[si] || null, segsOk: !!c.segsOk[si]};
}
function clearSub(c, si) {
  for (const k of subKeys(c.checks, si)) delete c.checks[k];
  for (const k of subKeys(c.ai, si)) delete c.ai[k];
  if (c.ck) delete c.ck[si];
  c.texts[si] = ''; delete c.marks[si]; delete c.keep[si]; delete c.segsOk[si];
  inkDrop(c, si); // 다시 풀면 손글씨도 지운다
  sess.set('draft:' + c.key + ':' + si, null);
}
/** 처음 푼 것으로 돌려놓은 체크(c는 그대로 둔다). 막대 머리의 '처음 N/M'에만 쓴다. */
function firstView(c) {
  const checks = Object.assign({}, c.checks), ck = Object.assign({}, c.ck || {});
  for (const [si, f] of Object.entries(c.first || {})) { for (const k of subKeys(checks, si)) delete checks[k]; Object.assign(checks, f.checks); if (f.ck) ck[si] = true; else delete ck[si]; }
  return {checks, ck};
}
/** all이면 물음 1부터, 아니면 지금 물음만 정답을 가리고 다시. */
export function retry(all) {
  const c = S.card; if (!c || !c.revealed) return;
  keepText();
  for (let si = all ? 0 : c.si; si <= c.si; si++) { keepFirst(c, si); clearSub(c, si); }
  if (all) { c.si = 0; c.subDone = []; }
  c.revealed = false; c.hint = 0; c.aiMsg = ''; c.aiWrong = []; c.peek = {}; c.upeek = {}; c.skPick = null; c.hlPick = null;
  c.writing = S.solve === 'type' || c.writing;
  renderCard(); window.scrollTo(0, 0);
  if (c.writing) $('#ta')?.focus(); // 안내 띄우지 않음(사용자 2026-12-18: 누를 때마다 카드를 가림, 다시 푼 것은 막대 머리 '다시 N번'에 보임)
}
ACT.retry = () => retry(false);
ACT.retryAll = () => retry(true);

/* ---------- AI 채점 ---------- */
async function aiGrade() {
  const c = S.card, q = qOf(c.key); keepText();
  const text = c.texts[c.si] || '';
  if (!text.trim()) { c.aiMsg = '먼저 답을 써 주세요.'; renderCard(); return; }
  const m = smod(c, q);
  if (!m.rel.length) { c.aiMsg = '모두 안 외움이라 채점할 항목이 없어요.'; renderCard(); return; }
  // '안 외움' 항목은 채점 항목에서 빼고 '안 써도 되는 항목'으로 알려 준다(썼어도 틀린 말로 보지 않게)
  const prompt = buildPrompt({stem: C.stemOf(q, c.mode), label: m.label, subq: q.subs.length > 1 || m.q ? m.q : '', items: m.rel, req: m.req, n: m.n, text, sen: !!m.sen, opt: m.all.filter(it => it.sk)});
  c.aiBusy = true; c.aiFell = ''; c.aiMsg = 'AI가 채점하는 중이에요.'; renderCard();
  try {
    const {res, used, fell} = await gradeAiAuto({key: S.set.aiKey, model: S.set.aiModel, fallback: S.set.aiFallback, prompt});
    c.aiFell = fell ? used : '';
    const ids = new Set(m.rel.map(it => it.id));
    for (const r of Array.isArray(res?.items) ? res.items : []) {
      const id = String(r?.id ?? ''); if (!ids.has(id)) continue;
      const s = ['hit', 'part', 'miss'].includes(r.s) ? r.s : 'miss';
      c.ai[id] = {s, why: String(r.why || '').slice(0, 60)}; c.checks[id] = s === 'hit';
    }
    (c.ck ||= {})[c.si] = true;
    c.aiWrong = Array.isArray(res?.wrong) ? res.wrong.map(x => String(x).slice(0, 80)).filter(Boolean).slice(0, 6) : [];
    c.aiMsg = String(res?.comment || '').slice(0, 240);
    const ms = C.marksFromSegs(text, res?.segs, c.keep[c.si]);
    if (ms) { c.marks[c.si] = ms; c.segsOk[c.si] = true; }
    c.aiUsed = true; c.aiBusy = false;
    if (S.card === c) reveal();
  } catch (e) {
    c.aiBusy = false; c.aiMsg = aiErrText(e?.code);
    if (S.card === c && S.view === 'card') renderCard();
  }
}
ACT.aig = () => aiGrade();

/* ---------- 제미나이에게 묻기: 구독 중인 제미나이 앱에서 자세히 묻는다(앱 기록에는 남지 않음) ---------- */
/** 그림 규칙(2026-12-17 '그림으로 설명 요청'에서 옮김). 사용자 2026-12-18 18:15 KST: 설명과 그림을 한 번에 받는 '그림까지 한 번에'를 두고
 *  '그림으로 설명 요청'은 뺌(제작 지시 18:17). 묻기 글 끝에도 붙여, 같은 대화에 '그림'만 보내면 이 규칙으로 그리게 한다. */
const DRAW_RULES = '\n- 현장 모습, 구조, 위치 관계, 작업 순서가 보이게 그려 줘(구조도·단면도·흐름도 중 알맞은 것으로).'
  + '\n- 그림 속 글자는 한국어로, 모범답안의 용어와 수치를 그대로 쓰고 짧은 이름표로만 넣어 줘. 긴 문장은 넣지 마.'
  + '\n- 모범답안에 없는 수치나 내용은 지어내지 마.'
  + '\n- 그림 아래에 그림의 각 부분이 모범답안의 어느 항목인지 짧게 설명해 줘.';
/** draw면 '1. 글 설명 / 2. 1번을 다 쓴 다음 그림 1장 + 그림 규칙'으로 번호를 매겨 부탁하고, 맨 끝에 그림만 오면 '설명' 한 마디로 글 설명을 받는 줄을 둔다(사용자 예시 2026-12-20 16:12·16:14 KST).
 *  아니면 글 설명만 부탁하며 끝에 '그림'이라고 보내면 그릴 규칙을 둔다. */
export function askText(q, c, draw = false) {
  const m = C.subModel(q, c.si, c.mode), my = String(c.texts?.[c.si] || '').trim(), say = draw ? '글로 알려 줘.' : '알려 줘.';
  const sub = q.subs.length > 1 || m.q ? '\n' + (m.label ? m.label + ' ' : '') + m.q : '';
  const ask = (my ? '산업안전지도사 2차(건설안전) 공부 중이야. 아래 문제의 모범답안과 내 답을 견줘서 빠지거나 틀린 내용을 짚어 주고, 헷갈리기 쉬운 점과 외우기 쉬운 방법도 ' + say
    : '산업안전지도사 2차(건설안전) 공부 중이야. 아래 문제와 모범답안의 핵심을 쉽게 풀어 주고, 헷갈리기 쉬운 점과 외우기 쉬운 방법을 ' + say)
    + (m.n ? '\n이 문제는 ' + m.req + '가지만 쓰면 돼.' : '');
  const body = '\n\n[문제]\n' + C.stemOf(q, c.mode) + sub + psgText(q, c)
    + '\n\n[모범답안]\n' + m.rel.map(it => '- ' + it.t).join('\n')
    + (my ? '\n\n[내 답]\n' + my : '');
  return draw ? '1. ' + ask + '\n\n2. 1번 글 설명을 끝까지 다 쓴 다음, 모범답안 내용을 한눈에 이해할 수 있게 그림(도해) 1장을 그려 줘. 1번 설명 없이 그림만 보내면 안 돼.' + DRAW_RULES
      + body + '\n\n그림만 보냈다면, 내가 \'설명\'이라고 보낼 때 1번대로 글로 설명해 줘.'
    : ask + body + '\n\n[그림은 나중에]\n이번에는 그림 없이 글로만 설명해 줘. 내가 이 대화에서 \'그림\'이라고 보내면 그때 위 모범답안 내용을 한눈에 이해할 수 있게 그림(도해)으로 그려 줘.' + DRAW_RULES;
}
/** 빈칸 문항이면 정답으로 채운 지문(모범답안 'ㄱ: …'만으로는 문장을 알 수 없음). */
const psgText = (q, c) => { if (C.isSen(q, c.mode)) return ''; const p = C.fillPassage(q); return p.length ? '\n\n[지문(빈칸을 채운 것)]\n' + p.join('\n') : ''; };
const GEM = 'https://gemini.google.com/app';
/** 글을 복사하고 제미나이를 연다. 복사가 안 되면 글 창(길게 눌러 복사). */
/** 화면을 나눠 쓰는 중인가(사용자 2026-12-20 '제작진행해': 앱 페어로 왼쪽 앱·오른쪽 제미나이). 터치가 주인 기기에서 앱 창이 화면 폭의 90% 미만일 때
 * (23:34 KST '제작진행해': 75%에서 넓혀 좌우로 나누면 비율과 상관없이. 폰 가로의 옆 버튼 막대 몫 5~7%는 넘지 않게 90%). PC(마우스)·전체 화면·위아래 나누기는 아님. */
const splitView = () => { try { return matchMedia('(pointer: coarse)').matches && screen.width > 0 && innerWidth < screen.width * 0.9; } catch (e) { return false; } };
async function toGem(title, t, done) {
  const side = splitView(); // 나눠 쓰면 글만 복사(제미나이를 열면 나눈 화면이 바뀔 수 있음)
  try { await navigator.clipboard.writeText(t); }
  catch (e) {
    openSheet('ask', `<h2>${esc(title)}</h2><p class="hint2">자동 복사가 안 됐어요. 아래 글을 길게 눌러 모두 복사한 뒤 ${side ? '옆 ' : ''}제미나이 입력 칸에 붙여 넣어 주세요.</p>
      <textarea readonly rows="10" style="width:100%">${esc(t)}</textarea>
      <div class="row" style="margin-top:12px"><button class="sec" data-act="sheetClose" style="flex:1">닫기</button>${side ? '' : '<button class="pri" data-act="askOpen" style="flex:1">제미나이 열기</button>'}</div>`);
    return;
  }
  if (side) { toast(done.replace('제미나이 입력 칸', '옆 제미나이 입력 칸'), 5000); return; }
  toast(done, 4000);
  window.open(GEM, '_blank', 'noopener');
}
ACT.askGem = () => { const c = S.card, q = qOf(c.key); keepText(); return toGem('제미나이에게 묻기', askText(q, c), '문제와 답을 복사했어요. 제미나이 입력 칸에 붙여 넣어 주세요.'); };
ACT.askBoth = () => { const c = S.card, q = qOf(c.key); keepText(); return toGem('그림까지 한 번에', askText(q, c, true), '설명과 그림 요청 글을 복사했어요. 제미나이 입력 칸에 붙여 넣어 주세요.'); };
ACT.askOpen = () => { closeSheet(); window.open(GEM, '_blank', 'noopener'); };

/* ---------- 내 빈칸 만들기(2026-12-20): 지문에서 문구를 고르면 아래에 '빈칸으로 만들기' ---------- */
/** 지금 고른 글이 지문 한 줄 안이면 {key, k, s, e, t}(채운 줄 글 안 자리), 안 되는 고르기면 {err}, 지문 밖이면 null. */
function ubSelInfo() {
  const c = S.card;
  if (S.view !== 'card' || !c || S.sheet) return null;
  const sel = getSelection();
  if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
  const r = sel.getRangeAt(0), el = x => x && (x.nodeType === 1 ? x : x.parentElement);
  const a = el(r.startContainer)?.closest('.psg p[data-k]'), b = el(r.endContainer)?.closest('.psg p[data-k]');
  if (!a && !b) return null;
  if (a !== b) return {err: '한 문장 안에서 골라 주세요.'};
  if ([...a.querySelectorAll('[data-bl]')].some(x => r.intersectsNode(x))) return {err: '원래 빈칸과 겹쳐요.'};
  // 내 빈칸에 걸친 고르기는 그 내 빈칸 지우기(한 번에 하나, 사용자 2026-12-22 '좋아 진행해')
  const hit = [...a.querySelectorAll('[data-ub]')].filter(x => r.intersectsNode(x));
  if (hit.length > 1) return {err: '내 빈칸은 하나씩 지울 수 있어요.'};
  if (hit.length) { const i = +hit[0].dataset.ub, u = (st.notes[c.key]?.ub || [])[i]; return u ? {key: c.key, del: i, t: u.t} : null; }
  const sp = [...a.querySelectorAll('[data-o]')].filter(x => r.intersectsNode(x));
  if (!sp.length) return null;
  const at = (x, nd, o) => { const rr = document.createRange(); rr.setStart(x, 0); rr.setEnd(nd, o); return rr.toString().length; };
  const f = sp[0], g = sp[sp.length - 1], k = +a.dataset.k;
  const s = +f.dataset.o + (f.contains(r.startContainer) ? at(f, r.startContainer, r.startOffset) : 0);
  const e = +g.dataset.o + (g.contains(r.endContainer) ? at(g, r.endContainer, r.endOffset) : g.textContent.length);
  const res = C.ubAdd(qOf(c.key), st.notes[c.key]?.ub, k, s, e);
  return res.err ? {err: res.err} : {key: c.key, k, s, e, t: res.ub[res.ub.length - 1].t};
}
function ubShow(x) {
  let el = document.getElementById('ubbar');
  if (!x) { if (el) el.hidden = true; return; }
  if (!el) { el = document.createElement('div'); el.id = 'ubbar'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  const tt = document.getElementById('toast'); if (tt && !tt.hidden) { tt.hidden = true; clearTimeout(S.toastT); } // 잇달아 만들 때 앞 안내가 단추와 겹치지 않게
  el.innerHTML = x.err ? `<span class="ube">${esc(x.err)}</span>`
    : x.del != null ? `<span>‘${esc(ubShort(x.t))}’</span><button type="button" class="sec sm" data-act="ubRm">내 빈칸 지우기</button>`
    : `<span>‘${esc(ubShort(x.t))}’</span><button type="button" class="pri sm" data-act="ubMake">빈칸으로 만들기</button>`;
  el.hidden = false;
}
const ubShort = t => t.length > 14 ? t.slice(0, 14) + '…' : t;
let ubT = 0;
document.addEventListener('selectionchange', () => {
  const x = ubSelInfo();
  clearTimeout(ubT);
  if (x) { S.ubSel = x; ubShow(x); }
  else ubT = setTimeout(() => { S.ubSel = null; ubShow(null); }, 700); // 단추를 누르는 사이 고른 글이 풀려도 누를 수 있게
});
ACT.ubMake = () => {
  const x = S.ubSel, c = S.card;
  if (!x || x.err || x.del != null || !c || c.key !== x.key || !ready()) return;
  const q = qOf(c.key), n0 = st.notes[c.key] || {}, r = C.ubAdd(q, n0.ub, x.k, x.s, x.e);
  if (r.err) { toast(r.err); return; }
  keepText();
  putDoc('note', c.key, Object.assign({kw: [], memo: '', items: {}, side: 'a', pics: []}, n0, {key: c.key, no: q.no, ub: r.ub, at: Math.max(now(), (n0.at || 0) + 1)}));
  getSelection()?.removeAllRanges(); clearTimeout(ubT); S.ubSel = null; ubShow(null);
  renderCard();
  toast('내 빈칸으로 만들었어요. 정답을 연 뒤 그 문구를 다시 고르면 지울 수 있어요.');
};
/** 지문에서 고른 내 빈칸 지우기: 바로 저장(사용자 2026-12-22 '좋아 진행해'). 메모 창 ✕도 그대로 됨. */
ACT.ubRm = () => {
  const x = S.ubSel, c = S.card;
  if (!x || x.del == null || !c || c.key !== x.key || !ready()) return;
  const n0 = st.notes[c.key] || {}, U = n0.ub || [];
  if (U[x.del]?.t !== x.t) return; // 그사이 목록이 바뀜
  keepText();
  putDoc('note', c.key, Object.assign({}, n0, {ub: U.filter((_, i) => i !== x.del), at: Math.max(now(), (n0.at || 0) + 1)}));
  getSelection()?.removeAllRanges(); clearTimeout(ubT); S.ubSel = null; ubShow(null);
  c.upeek = {}; // 뒤 내 빈칸 자리가 당겨지니 열어 둔 칸 기억은 비움
  renderCard();
  toast(`‘${ubShort(x.t)}’ 내 빈칸을 지웠어요.`);
};

/* ---------- 다른 간격(더보기): 1주·2주·직접 넣기·날짜 고르기 ---------- */
ACT.moreSheet = () => {
  const td = today(), mx = C.addDays(S.set.examDate, -1);
  openSheet('more', `<h2>다른 간격</h2><p class="hint2">고른 때에 이 문항을 다시 내요. 날 단위는 하루가 바뀌는 시각(${S.set.dayStart}시)부터예요.</p>
    <div class="row"><button class="sec" data-act="pickDay" data-day="7" style="flex:1">1주</button><button class="sec" data-act="pickDay" data-day="14" style="flex:1">2주</button></div>
    <label for="dnum">직접 넣기</label><div class="row"><input type="number" id="dnum" min="1" max="999" value="2" style="flex:1"><select id="dunit" style="width:110px"><option value="min">분</option><option value="hour">시간</option><option value="day" selected>일</option></select><button class="pri sm" data-act="pickNum">적용</button></div>
    <label for="ddate">날짜 고르기</label><div class="row"><input type="date" id="ddate" min="${C.addDays(td, 1)}" max="${mx}" value="${C.addDays(td, 1)}" style="flex:1"><button class="pri sm" data-act="pickDate">적용</button></div>
    <div class="row" style="margin-top:14px"><button class="sec wide" data-act="sheetClose" style="flex:1">닫기</button></div>`);
};
const doPick = p => { closeSheet(); choose(p); };
ACT.pickDay = b => doPick({day: +b.dataset.day});
ACT.pickNum = () => {
  const n = Math.round(Number($('#dnum').value)), u = $('#dunit').value;
  if (!(n >= 1)) { toast('1 이상의 수를 넣어 주세요.'); return; }
  doPick(u === 'day' ? {day: n} : {min: u === 'hour' ? n * 60 : n});
};
ACT.pickDate = () => { const d = $('#ddate').value; if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) { toast('날짜를 골라 주세요.'); return; } doPick({date: d}); };

/* ---------- 이 문항 일정(다음에 나올 때, 잠시 쉬기) ---------- */
ACT.sched = () => {
  const c = S.card, q = qOf(c.key), r = st.recs[c.key] || {}, da = C.dueAtOf(r, S.set.dayStart);
  const nextTxt = C.isNewRec(r) ? '새 문항' : C.stepOf(r) >= 0 ? (r.due === today() ? '오늘 ' : md(r.due) + ' ') + C.hm(da) : md(r.due) + '부터';
  S.schPause = !!r.pause;
  openSheet('sched', `<h2>이 문항 일정</h2><p class="hint2">${esc(q.no)} · 다음: ${esc(nextTxt)}${r.p != null ? ' · 지난번 고른 시간 ' + esc(C.pickLabel(r.p)) : ''}</p>
    <label>잠시 쉬기</label><p class="hint2">막판 회독 전까지 오늘 할 것에서 빼요.</p>
    <div class="seg" role="group"><button data-act="schP" data-v="0" class="${!r.pause ? 'on' : ''}">계속 내기</button><button data-act="schP" data-v="1" class="${r.pause ? 'on' : ''}">쉬기</button></div>
    <div class="row" style="margin-top:16px"><button class="sec" data-act="sheetClose" style="flex:1">닫기</button><button class="pri" data-act="schSave" style="flex:1">저장</button></div>`);
};
ACT.schP = b => { S.schPause = b.dataset.v === '1'; for (const x of b.parentNode.children) x.classList.toggle('on', x === b); };
ACT.schSave = () => {
  if (!ready()) return;
  const c = S.card, q = qOf(c.key), r = Object.assign({key: c.key, no: q.no, reps: 0}, st.recs[c.key] || {});
  for (const k of ['fixIv', 'ivMul', 'steps']) delete r[k];
  if (S.schPause) r.pause = true; else delete r.pause;
  r.at = now();
  putDoc('rec', c.key, r); closeSheet(); toast('이 문항 일정을 저장했어요.'); renderCard();
};

/* ---------- 내 메모: 메모가 있으면 보기 화면, '수정'으로 입력 화면(그림 넣기·빼기). 2026-12-14 사용자 요청 ---------- */
/** 항목 메모 자리: 빈칸 문항은 지문 문장(줄)마다(빈칸으로·문장으로 풀기 같음, 2026-12-18), 다른 문항은 정답 항목마다. */
const memoItemsOf = (c, q) => C.isBlank(q) ? C.lineItems(q, c.si) : C.subModel(q, c.si, hmode(c, q)).groups.flatMap(g => g.items);
const imName = q => C.isBlank(q) ? '문장 메모' : '항목 메모';
function memoViewHtml(c, q, n, msg) {
  const s = C.noteSub(n, c.si), its = memoItemsOf(c, q).filter(it => C.itemMemo(n.items, it));
  const oth = (q.subs || []).length > 1 ? C.noteSubsWith(n, q.subs.length).filter(i => i !== c.si) : [];
  const kw = s.kw.length ? '<div class="kws">' + s.kw.map(k => '<span>' + esc(k) + '</span>').join('') + '</div>' : '';
  const tx = s.memo.trim() ? '<div class="mtx">' + memoTextHtml(s.memo) + '</div>' : '';
  const im = its.length ? (c.revealed ? `<div class="imv"><h3>${imName(q)}</h3>` + its.map(it => `<p class="itx">${esc(it.t)}</p><p class="imm">${esc(C.itemMemo(n.items, it))}</p>`).join('') + '</div>'
    : `<p class="hint2">${imName(q)} ${its.length}개는 정답을 연 뒤에 보여요.</p>`) : '';
  const U = C.isBlank(q) ? n.ub || [] : []; // 내 빈칸: 문장마다 한 줄(2026-12-22)
  const ubv = U.length ? (c.revealed ? `<div class="imv ubv"><h3>내 빈칸 ${U.length}개</h3>` + C.ubGroups(q, U).map(g => `<p class="ubl"><span class="ubk">${g.k >= 0 ? g.k + 1 + '째 문장' : '못 찾음'}</span><span>`
    + g.items.map(x => (x.no ? '<b>' + C.ubNum(x.no) + '</b>' : '') + esc(x.t)).join(' · ') + '</span></p>').join('') + '</div>'
    : `<p class="hint2">내 빈칸 ${U.length}개는 정답을 연 뒤에 보여요.</p>`) : '';
  const body = kw + tx + picsHtml(s.pics, 'big') + im + ubv;
  return `<div class="shb"><h2>${memoTitle(q, c.si)}</h2><p class="hint2">${esc(q.no)} · ${s.side === 'q' ? '문제와 함께 보여요' : '정답을 연 뒤에 보여요'}</p>${msg ? `<p class="saved" role="status">${esc(msg)}</p>` : ''}
    <div class="memov">${body || '<p class="hint2">이 물음에 보일 메모가 없어요. 수정을 눌러 적어 보세요.</p>'}</div>${oth.length ? `<p class="hint2 othm">물음 ${oth.map(i => i + 1).join('·')}에도 메모가 있어요.</p>` : ''}</div>
    <div class="row shf"><button class="sec" data-act="memoClose" style="flex:1">닫기</button><button class="pri" data-act="memoEdit" style="flex:1">수정</button></div>`;
}
function memoEditHtml(c, q, n, items) {
  const s = C.noteSub(n, c.si);
  return `<div class="shb"><h2>${memoTitle(q, c.si)} 고치기</h2><p class="hint2">${esc(q.no)} · 정답 원본은 그대로 두고 덧붙여요.</p>
    <label for="mkw">내 키워드</label><p class="hint2">외울 낱말을 쉼표로 나눠 적으면 정답에서 칠하고 힌트에서 먼저 보여요.</p><input type="text" id="mkw" value="${esc(s.kw.join(', '))}">
    <label for="mmemo">메모</label><p class="hint2">'- '로 시작한 줄은 글머리표로 보여요.</p><textarea id="mmemo" rows="6" maxlength="20000">${esc(s.memo)}</textarea>
    <label>그림</label>${picsHtml(S.memoPics, 'edit')}
    <div class="row"><button type="button" class="sec" data-act="picAdd">그림 넣기</button><input type="file" id="picf" data-chg="picf" accept="image/*" multiple hidden></div>
    <p class="hint2" id="picmsg" role="status">사진이나 캡처를 고르세요. 키보드가 있으면 Ctrl+V로 붙여 넣어도 돼요. 메모 하나에 ${PICS_PER_NOTE}장까지예요.</p>
    <label>보이는 때</label><div class="seg" role="group"><button data-act="memoSide" data-v="q" class="${S.memoSide === 'q' ? 'on' : ''}">문제와 함께</button><button data-act="memoSide" data-v="a" class="${S.memoSide === 'a' ? 'on' : ''}">정답을 연 뒤</button></div>
    ${items.length ? `<div class="ims"><label>${imName(q)}</label>${C.isBlank(q) ? '<p class="hint2">문장마다 이해하거나 외울 때 도움이 되는 말을 적어요. 정답을 열면 그 문장 아래에 보여요.</p>' : ''}` + items.map((it, i) => `<p class="itx">${esc(it.t)}</p><textarea data-im="${i}" rows="1" maxlength="300">${esc(C.itemMemo(n.items, it))}</textarea>`).join('') + '</div>' : `<p class="hint2">${imName(q)}는 정답을 연 뒤에 달 수 있어요.</p>`}
    ${C.isBlank(q) ? ubEditHtml(c, q) : ''}</div>
    <div class="row shf"><button class="sec" data-act="memoCancel" style="flex:1">취소</button><button class="pri" data-act="memoSave" style="flex:1">저장</button></div>`;
}
/** 메모 고치기 창의 '내 빈칸'(메모 칸들 맨 아래, 함께 넘어감). 정답을 연 뒤엔 처음에 '내 빈칸 N개 · 펼치기' 한 줄로 접혀 있고,
 *  펼치면 문장마다 한 줄에 칩과 ✕(저장을 눌러야 지워짐). 사용자 2026-12-22 '좋아 진행해': 많으면 목록이 창을 다 차지해 메모 고칠 자리가 없었음. */
function ubEditHtml(c, q) {
  const U = S.memoUb || [], D = S.memoUbDel || new Set(), gone = U.filter((_, i) => D.has(i)).length;
  if (!U.length) return `<div class="ubs"><label>내 빈칸</label><p class="hint2">지문에서 문구를 길게 눌러 고르면(PC는 끌어서) 아래에 '빈칸으로 만들기'가 떠요.</p></div>`;
  if (!c.revealed) return `<div class="ubs"><label>내 빈칸 ${U.length}개</label><p class="hint2">목록은 정답을 연 뒤에 보여요.</p></div>`;
  const open = !!S.memoUbOpen;
  const head = `<button type="button" class="ubt" data-act="ubToggle" aria-expanded="${open}"><b>내 빈칸 ${U.length - gone}개</b>${gone ? `<span class="ubx">${gone}개 뺌 · 저장하면 지워져요</span>` : ''}<span class="ubm">${open ? '접기' : '펼치기'}</span></button>`;
  if (!open) return `<div class="ubs">${head}</div>`;
  const G = C.ubGroups(q, U).map(g => ({k: g.k, items: g.items.filter(x => !D.has(x.i))})).filter(g => g.items.length);
  const body = G.map(g => `<div class="ubg"><span class="ubk">${g.k >= 0 ? g.k + 1 + '째 문장' : '못 찾음'}</span><div class="ubcs">`
    + g.items.map(x => `<span class="ubc">${x.no ? '<b>' + C.ubNum(x.no) + '</b>' : ''}<span>${esc(x.t)}</span><button type="button" data-act="ubDel" data-i="${x.i}" aria-label="내 빈칸 ${esc(x.t)} 빼기">✕</button></span>`).join('') + '</div></div>').join('');
  return `<div class="ubs">${head}<p class="hint2">✕로 빼고 저장하면 지워져요. 지문에서 내 빈칸을 다시 고르면 바로 지울 수도 있어요.</p>${body || '<p class="hint2">모두 뺐어요.</p>'}</div>`;
}
/** 내 빈칸 칸만 다시 그림(적던 메모 칸은 그대로). */
function ubRedraw() { const c = S.card, el = document.querySelector('#sheet .ubs'); if (c && el) el.outerHTML = ubEditHtml(c, qOf(c.key)); }
ACT.ubToggle = () => {
  S.memoUbOpen = !S.memoUbOpen; ubRedraw();
  const sb = document.querySelector('#sheet .shb'), u = sb?.querySelector('.ubs'), t = u?.querySelector('.ubt');
  t?.focus({preventScroll: true});
  if (S.memoUbOpen && sb && u) { const r = u.getBoundingClientRect(), R = sb.getBoundingClientRect(); if (r.bottom > R.bottom) sb.scrollTop += Math.min(r.bottom - R.bottom, r.top - R.top); } // 펼친 목록이 보이게
};
ACT.ubDel = b => {
  const nx = b.closest('.ubc')?.nextElementSibling?.querySelector('[data-act=ubDel]')?.dataset.i;
  (S.memoUbDel || (S.memoUbDel = new Set())).add(+b.dataset.i); ubRedraw();
  (document.querySelector(`#sheet .ubc [data-i="${nx}"]`) || document.querySelector('#sheet .ubt'))?.focus({preventScroll: true});
};
/** 항목·문장 메모 칸은 여러 줄(Enter로 줄바꿈, 사용자 2026-12-20 '진행해'). 칸은 쓰는 만큼 늘어남(CSS field-sizing), 그걸 모르는 브라우저만 여기서 늘림. */
const IM_GROW = !(window.CSS && CSS.supports && CSS.supports('field-sizing', 'content'));
const growIm = el => { el.style.height = 'auto'; el.style.height = el.scrollHeight + 2 + 'px'; };
if (IM_GROW) document.addEventListener('input', e => { if (e.target.matches?.('textarea[data-im]')) growIm(e.target); });
/** 아직 올리지 않은 그림을 버린다(주소 풀기). */
function memoDrop() { for (const v of S.memoNew?.values() || []) URL.revokeObjectURL(v.url); S.memoNew = null; }
/** 메모 창: 닫기·수정 줄은 늘 창 맨 아래, 넓은 화면에서도 아래 막대 '메모' 자리에서 열고 닫게(2026-12-17). */
const MEMO_SH = {cls: 'mm', col: true};
function memoOpen(mode, msg) {
  const c = S.card, q = qOf(c.key), n = st.notes[c.key] || {};
  memoDrop(); S.memoMode = mode;
  if (mode === 'view') openSheet('memo', memoViewHtml(c, q, n, msg), MEMO_SH);
  else {
    const s = C.noteSub(n, c.si);
    S.memoSide = s.side;
    S.memoPics = s.pics.map(p => ({id: p.id, w: p.w, h: p.h}));
    S.memoNew = new Map();
    S.memoUb = (n.ub || []).slice(); S.memoUbDel = new Set(); S.memoUbOpen = false; // 내 빈칸: ✕는 저장할 때 반영, 목록은 열 때마다 접힘
    const items = c.revealed ? memoItemsOf(c, q) : [];
    openSheet('memo', memoEditHtml(c, q, n, items), MEMO_SH);
    if (IM_GROW) document.querySelectorAll('textarea[data-im]').forEach(growIm);
    S.memoItems = items.map(it => C.imKey(it));
    S.memoOld = items.flatMap(it => (it.old || []).map(([, k]) => k)); // 옛 빈칸 메모 열쇠: 저장하면 문장 메모로 옮겼으니 지운다
    S.memoOrig = memoVal();
  }
  fillPics(document.getElementById('sheet'), S.memoNew);
}
/** 이 빈칸 문항에 내 빈칸이 있나(메모 창을 보기 화면으로 열지). */
const hasUb = (c, q) => C.isBlank(q) && (st.notes[c.key]?.ub || []).length > 0;
ACT.memo = () => { if (!S.card) return; keepText(); const q = qOf(S.card.key); memoOpen(hasSubNote(S.card, q) || hasUb(S.card, q) ? 'view' : 'edit'); };
ACT.memoEdit = () => memoOpen('edit');
ACT.memoSide = b => { S.memoSide = b.dataset.v; for (const x of b.parentNode.children) x.classList.toggle('on', x === b); };
function memoVal() {
  const kw = ($('#mkw')?.value || '').split(/[,，]/).map(s => s.trim()).filter(Boolean).slice(0, 30);
  const items = {};
  document.querySelectorAll('[data-im]').forEach(el => { const k = S.memoItems?.[+el.dataset.im]; if (k && el.value.trim()) items[k] = el.value.trim(); });
  return {kw, memo: ($('#mmemo')?.value || '').slice(0, 20000), items, side: S.memoSide, pics: (S.memoPics || []).map(p => p.id), ub: (S.memoUb || []).filter((_, i) => !S.memoUbDel?.has(i))};
}
function memoSave(force) {
  const c = S.card, q = qOf(c.key), v = memoVal();
  if (!force && JSON.stringify(v) === JSON.stringify(S.memoOrig)) return false;
  const n0 = st.notes[c.key] || {}, s0 = C.noteSub(n0, c.si);
  const items = Object.assign({}, n0.items || {});
  for (const k of [...(S.memoItems || []), ...(S.memoOld || [])]) delete items[k];
  Object.assign(items, v.items);
  const pics = (S.memoPics || []).map(p => ({id: p.id, w: p.w, h: p.h}));
  for (const p of pics) { const x = S.memoNew?.get(p.id); if (x) putPic(p.id, {key: c.key, mime: x.mime, w: p.w, h: p.h, u8: x.u8}); } // 그림을 먼저 올린다
  const keep = new Set(pics.map(p => p.id)), gone = s0.pics.filter(p => !keep.has(p.id)).map(p => p.id);
  // 시각은 이 기기가 아는 메모보다 늦게(기기 시계가 늦어도 '늦은 쪽만 남김' 규칙에 막히지 않게)
  const done = putDoc('note', c.key, C.withSub(Object.assign({}, n0, {key: c.key, no: q.no, items, at: Math.max(now(), (n0.at || 0) + 1)}, C.isBlank(q) ? {ub: v.ub} : {}), c.si, {kw: v.kw, memo: v.memo, side: v.side, pics}));
  if (gone.length) done.then(ok => { if (ok) gone.forEach(delPic); }); // 뺀 그림은 메모가 올라간 뒤에 지운다
  memoDrop(); // 올린 그림은 저장소가 새 주소를 가지므로 여기 임시 주소는 푼다(두 번 올리지 않게 비움)
  return true;
}
ACT.memoSave = () => { if (!ready()) return; memoSave(true); renderCard(); memoOpen('view', '저장했어요.'); };
ACT.memoCancel = () => { const q = qOf(S.card.key); if (hasSubNote(S.card, q) || hasUb(S.card, q)) memoOpen('view'); else { memoDrop(); closeSheet(); renderCard(); } };
/** 닫기(보기 화면)·Esc: 입력 화면이면 고친 내용을 저장하고 닫는다. */
ACT.memoClose = () => {
  if (S.memoMode !== 'edit') { memoDrop(); closeSheet(); return; }
  if (JSON.stringify(memoVal()) !== JSON.stringify(S.memoOrig) && !ready()) return;
  const saved = memoSave(false); memoDrop(); closeSheet(); if (saved) toast('메모를 저장했어요.'); renderCard();
};
/* 그림 넣기: 사진 고르기와 붙여 넣기. 저장을 눌러야 올라간다. 그림은 물음 메모마다. */
function picRedraw() { const box = $('#mpics'); if (!box) return; box.outerHTML = picsHtml(S.memoPics, 'edit'); fillPics($('#mpics'), S.memoNew); }
const picMsg = t => { const m = $('#picmsg'); if (m) m.textContent = t; };
async function picAddFiles(files) {
  const imgs = files.filter(f => !f.type || /^image\//.test(f.type));
  if (!imgs.length) { picMsg('그림 파일이 아니에요.'); return; }
  let added = 0, err = '';
  for (const f of imgs) {
    if ((S.memoPics || []).length >= PICS_PER_NOTE) { err = '메모 하나에 ' + PICS_PER_NOTE + '장까지 넣을 수 있어요.'; break; }
    picMsg('그림을 줄이는 중이에요… ' + (added + 1) + '/' + imgs.length);
    try {
      const r = await shrink(f);
      if (S.sheet !== 'memo' || S.memoMode !== 'edit' || !S.memoNew) return; // 그새 창을 닫음
      const id = picNewId();
      S.memoNew.set(id, {url: URL.createObjectURL(r.blob), u8: new Uint8Array(await r.blob.arrayBuffer()), mime: r.mime});
      S.memoPics.push({id, w: r.w, h: r.h}); added++;
      picRedraw();
    } catch (e) { err = e?.message || '그림을 넣지 못했어요.'; }
  }
  picMsg(err || (added ? '그림 ' + added + '장을 넣었어요. 저장을 눌러야 남아요.' : ''));
}
/** 손글씨를 지금 물음 메모의 그림으로 붙인다(메모 창을 열지 않고 바로 저장). */
ACT.inkMemo = async () => {
  const c = S.card; if (!c || !ready()) return;
  const q = qOf(c.key), si = c.si;
  if (C.noteSub(st.notes[c.key], si).pics.length >= PICS_PER_NOTE) { toast('메모 하나에 ' + PICS_PER_NOTE + '장까지 넣을 수 있어요.'); return; }
  const b = await inkBlob(c, si); if (!b) { toast('먼저 써 주세요.'); return; }
  try {
    const r = await shrink(b), id = picNewId(), u8 = new Uint8Array(await r.blob.arrayBuffer());
    putPic(id, {key: c.key, mime: r.mime, w: r.w, h: r.h, u8}); // 그림을 먼저 올린다
    const n0 = st.notes[c.key] || {}, s0 = C.noteSub(n0, si); // 그새 바뀐 메모를 다시 읽는다
    putDoc('note', c.key, C.withSub(Object.assign({}, n0, {key: c.key, no: q.no, items: n0.items || {}, at: Math.max(now(), (n0.at || 0) + 1)}), si, Object.assign({}, s0, {pics: [...s0.pics, {id, w: r.w, h: r.h}]})));
    toast('손글씨를 메모 그림으로 붙였어요.');
    if (S.card === c && S.view === 'card') renderCard();
  } catch (e) { toast(e?.message || '메모에 붙이지 못했어요.'); }
};
ACT.picAdd = () => { const i = $('#picf'); if (i) { i.value = ''; i.click(); } };
CHG.picf = el => { const fs = [...(el.files || [])]; el.value = ''; if (fs.length) picAddFiles(fs); };
ACT.picDel = b => {
  const id = b.dataset.id, x = S.memoNew?.get(id);
  S.memoPics = (S.memoPics || []).filter(p => p.id !== id);
  if (x) { URL.revokeObjectURL(x.url); S.memoNew.delete(id); }
  picRedraw(); picMsg('그림을 뺐어요. 저장을 눌러야 반영돼요.');
};
ACT.picView = b => {
  const ids = [...b.closest('.pics').querySelectorAll('[data-act=picView]')].map(x => x.dataset.id);
  openViewer(ids, ids.indexOf(b.dataset.id), S.sheet === 'memo' ? S.memoNew : null);
};
document.addEventListener('paste', e => {
  if (S.sheet !== 'memo' || S.memoMode !== 'edit') return;
  const fs = [...(e.clipboardData?.files || [])].filter(f => /^image\//.test(f.type));
  if (fs.length) { e.preventDefault(); picAddFiles(fs); }
});

/* ---------- 힌트 고치기: 물음마다(공통 문항은 형마다) 두문자·핵심어·첫 글자를 내 말로 ---------- */
const HF = [['hm', 'm', '두문자'], ['hk', 'k', '핵심어'], ['hf', 'f', '첫 글자']];
ACT.hintEdit = () => {
  const c = S.card, q = qOf(c.key), m = C.subModel(q, c.si, hmode(c, q)), h = myHint(c, q), o = origHint(c, q, m);
  keepText();
  openSheet('hint', `<h2>힌트 고치기</h2><p class="hint2">${esc(q.no)} · ${esc(m.label || '물음 ' + (c.si + 1))}${C.isCommon(q) ? ' · ' + esc(c.mode) + ' 문제' : ''}. 외우기 편한 말로 고치면 이 물음에서 다음부터 내 것이 나와요. 칸을 비우면 원래 것을 보여요.</p>${C.isSen(q, c.mode) ? '<p class="hint2">문장으로 풀 때는 두문자만 쓰고, 줄 첫머리와 빈칸이던 말은 저절로 보여요. 핵심어·첫 글자는 빈칸으로 풀 때 보여요.</p>' : ''}
    ${HF.map(([id, k, t]) => `<label for="${id}">${t}${h[k] ? ' · 고침' : ''}</label><textarea id="${id}" rows="2" maxlength="500">${esc(h[k] || o[k])}</textarea><p class="hint2">원래: ${esc(o[k] || '없음')}</p>`).join('')}
    <div class="row" style="margin-top:16px"><button class="sec" data-act="hintReset" style="flex:1"${h.m || h.k || h.f ? '' : ' disabled'}>원래대로</button><button class="sec" data-act="sheetClose" style="flex:1">닫기</button><button class="pri" data-act="hintSave" style="flex:1">저장</button></div>`);
};
function hintPut(v) { // v = 고친 칸만 {m, k, f}. 비었으면 이 물음은 원래대로
  const c = S.card, q = qOf(c.key), n0 = st.notes[c.key] || {}, hints = Object.assign({}, n0.hints || {}), hk = C.hintKey(q, c.si, c.mode);
  if (v && Object.keys(v).length) hints[hk] = v; else delete hints[hk];
  putDoc('note', c.key, Object.assign({kw: [], memo: '', items: {}, side: 'a', pics: []}, n0, {key: c.key, no: q.no, hints, at: Math.max(now(), (n0.at || 0) + 1)}));
}
ACT.hintSave = () => {
  if (!ready()) return;
  const c = S.card, q = qOf(c.key), o = origHint(c, q, C.subModel(q, c.si, hmode(c, q))), v = {};
  for (const [id, k] of HF) { const x = ($('#' + id)?.value || '').replace(/\s+/g, ' ').trim().slice(0, 500); if (x && x !== o[k]) v[k] = x; }
  hintPut(v); closeSheet(); toast(Object.keys(v).length ? '힌트를 고쳤어요. 이 물음에서 다음부터 내 것이 나와요.' : '원래 힌트를 보여요.'); renderCard();
};
ACT.hintReset = () => { if (!ready()) return; hintPut(null); closeSheet(); toast('원래 힌트로 돌렸어요.'); renderCard(); };

/* ---------- 단축키: Space 정답 보기·다음, 1~4 = 10분·30분·1시간·4시간, 5~7 = 1일·3일·5일, H 힌트, M 메모, R 다시 풀기(Shift+R 물음 1부터) ---------- */
export function cardKey(e) {
  const c = S.card; if (!c || S.view !== 'card') return;
  const q = qOf(c.key); if (!q) return;
  const tag = e.target.tagName || '';
  if (/INPUT|TEXTAREA|SELECT/.test(tag)) {
    if (e.target.id === 'ta') { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); reveal(); } else if (e.key === 'Escape') e.target.blur(); }
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const last = c.si === q.subs.length - 1;
  if (e.code === 'Space' || e.key === ' ') { if (tag === 'BUTTON' && e.target.closest('.it,.mk,.bl')) return; e.preventDefault(); if (!c.revealed) reveal(); else if (!last) nextSub(); else if (backEntry(c) ? backEntry(c).inner : drillNow().inner) choose(null); }
  else if (/^(Digit|Numpad)[1-7]$/.test(e.code) && c.revealed && last) { e.preventDefault(); choose((backEntry(c) ? backEntry(c).inner : drillNow().inner) ? null : PICKS[+e.code.slice(-1) - 1]); }
  else if (e.code === 'KeyH' && !c.revealed && c.hint < 3) { e.preventDefault(); ACT.hint(); }
  else if (e.code === 'KeyM') { e.preventDefault(); ACT.memo(); }
  else if (e.code === 'KeyG') { e.preventDefault(); ACT.mapGo?.(); }
  else if (e.code === 'KeyZ' && canBack()) { e.preventDefault(); ACT.back(); }
  else if (e.code === 'KeyR' && c.revealed) { e.preventDefault(); retry(e.shiftKey); }
  else if (e.code === 'KeyP' && canPass(c)) { e.preventDefault(); ACT.pass(); }
}
