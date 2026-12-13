/* 카드 화면: 풀기, 항목 체크, 판정, 날짜 바꾸기, 문항 일정, 내 메모, 타이핑 답안 색 표시, AI 채점. */
import * as C from './core.js';
import {st, putDoc, putApp, delApp, allReady} from './store.js';
import {S, ACT, CHG, $, esc, roman, VTXT, hl, openSheet, closeSheet, toast, showTabs, app, bar, sess, pref, typeName} from './ui.js';
import {now} from './clock.js';
import {buildPrompt, gradeAi, aiErrText} from './ai.js';

const today = () => C.dayOf(now(), S.set.dayStart);
const qOf = key => st.qmap[key];
export const saveSess = () => sess.set('s', S.sess ? {sess: S.sess, card: S.card ? Object.assign({}, S.card, {aiBusy: false}) : null} : null);

/* ---------- 묶음 시작 ---------- */
export function startToday() { S.sess = {kind: 'today', done: [], at: now()}; nextCard(); }
export function startPick(keys, title) { S.sess = {kind: 'pick', keys, qi: 0, done: [], title: title || '골라 보기'}; nextCard(); }
export function startDrill() { S.sess = {kind: 'drill', done: []}; nextCard(); }
export function openOne(key) { S.sess = {kind: 'one', keys: [key], qi: 0, done: []}; nextCard(); }

export function nextCard() {
  const s = S.sess;
  if (!s || !st.qs) { location.hash = '#today'; return; }
  let key = null;
  if (s.kind === 'today') {
    const t = C.buildToday(st.qs, st.recs, S.set, now(), st.drill);
    key = C.pickNext(t)?.key || null;
    s.left = t.stepDue.length + t.dayDue.length + t.news.length;
  } else if (s.kind === 'drill') {
    const d = C.drillOf(st.drill, today());
    if (d && now() >= (d.nextAt || 0)) key = C.drillNextKey(d);
  } else {
    while (s.qi < s.keys.length && !qOf(s.keys[s.qi])) s.qi++;
    key = s.keys[s.qi] || null;
  }
  if (!key) { S.card = null; saveSess(); return renderEnd(); }
  openCard(key);
}
function openCard(key) {
  const q = qOf(key), rec = st.recs[key];
  const mode = C.isCommon(q) ? (rec?.mode === '규칙형' ? '지침형' : rec?.mode === '지침형' ? '규칙형' : '규칙형') : null;
  S.card = {key, mode, si: 0, revealed: false, hint: 0, hintUsed: false, writing: S.solve === 'type', texts: {}, marks: {}, keep: {}, segsOk: {},
    checks: {}, ai: {}, aiMsg: '', aiWrong: [], aiBusy: false, aiUsed: false, peek: {}, subDone: [], openedAt: now()};
  saveSess();
  if (location.hash !== '#card') location.hash = '#card'; else renderCard();
  window.scrollTo(0, 0);
}

/* ---------- 그리기 ---------- */
function metaChips(q, rec) {
  const c = [`<span class="chip ${q.grade === 'S' ? 'g' : 'ga'}">${esc(q.grade)}등급</span>`];
  if (q.star_g?.length) c.push('<span class="chip star">★ 기술사</span>');
  if (q.core) c.push(`<span class="chip">${esc(q.core)}</span>`);
  if (q.latest) c.push('<span class="chip new">최신 시행</span>');
  c.push(`<span class="chip">${typeName(q)} ${esc(q.points)}점</span>`);
  if (rec?.fp && rec.fp !== C.fpOf(q)) c.push('<span class="chip rev" title="정답 항목이 바뀌었어요. 내 메모를 다시 보세요">개정됨</span>');
  if (C.isNewRec(rec)) c.push('<span class="chip st">새 문항</span>');
  else if (C.stepOf(rec) >= 0) c.push(`<span class="chip st">오늘 반복 ${C.stepOf(rec) + 1}/${C.stepsOf(q, rec, S.set).length}단계</span>`);
  if (rec?.pause) c.push('<span class="chip">쉬는 중</span>');
  if (rec?.fixIv > 0) c.push(`<span class="chip">${esc(rec.fixIv)}일마다</span>`);
  return c.join('');
}
function passageHtml(c, q) {
  const ans = {};
  for (const a of q.subs[0].answer || []) { const m = /^([ㄱ-ㅎ])\s*:\s*(.*)$/.exec(a.t); if (m) ans[m[1]] = m[2]; }
  return '<div class="psg">' + q.passage.map(line => '<p>' + esc(line).replace(/\(\s*([ㄱ-ㅎ])\s*\)/g, (s, L) => {
    const open = c.revealed || c.peek[L];
    return `<button class="bl${open ? ' open' : ''}" data-act="peek" data-bl="${L}">${open ? '<i>' + L + '</i>' + esc(ans[L] || '?') : '( ' + L + ' )'}</button>`;
  }) + '</p>').join('') + '</div>';
}
function stepHtml(c, q, m) {
  const done = c.subDone.map((d, i) => `<span class="sd ${d.got >= d.req ? 'o' : d.got * 2 >= d.req ? 't' : 'x'}">${esc(q.subs[i].label || '물음' + (i + 1))} ${d.got}/${d.req}</span>`).join('');
  return `<div class="step">${done ? '<div class="sds">' + done + '</div>' : ''}<p class="sl">${esc(m.label || '물음 ' + (c.si + 1))}<small>${c.si + 1} / ${q.subs.length}</small></p><p class="sq">${esc(m.q)}</p></div>`;
}
function hintHtml(c, q, m) {
  const L = [], kw = st.notes[c.key]?.kw || [];
  const first = t => { const b = /^([ㄱ-ㅎ]):\s*(.*)$/.exec(t); return b ? b[1] + ' ' + b[2].slice(0, 1) + '…' : t.slice(0, 2) + '…'; };
  if (c.hint >= 1) { if (kw.length) L.push(['내 키워드', kw.join(' · ')]); L.push(['두문자', q.mnem || '이 문항은 두문자가 없어요']); }
  if (c.hint >= 2) L.push(['핵심어', q.key || '없음']);
  if (c.hint >= 3) L.push(['첫 글자', m.rel.slice(0, m.req).map(it => first(it.t)).join(' · ')]);
  return '<div class="hint">' + L.map(([a, b]) => `<p><b>${a}</b>${esc(b)}</p>`).join('') + '</div>';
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
  return `<details class="past"${(last.marks || []).some(m => m[2] === 'x') ? ' open' : ''}><summary>지난 내 답안 ${esc(d)} ${last.v ? VTXT[last.v] : ''}</summary><div class="mytx">${wordsHtml(last.text, last.marks, false)}</div></details>`;
}
function itemHtml(c, it, inert, note) {
  const a = c.ai[it.id];
  const aiTxt = a ? (a.s === 'hit' ? 'AI: 썼음' : a.s === 'part' ? 'AI: 일부' : 'AI: 빠짐') + (a.why ? ' · ' + a.why : '') : '';
  const im = note?.items?.[it.t.slice(0, 40)];
  const body = `<span class="ck" aria-hidden="true"></span><span class="tx">${hl(it.t, note?.kw)}${it.r ? ' <small>' + esc(it.r) + '</small>' : ''}${it.n ? '<em>' + esc(it.n) + '</em>' : ''}${a ? `<em class="ai ${a.s}">${esc(aiTxt)}</em>` : ''}${im ? '<em class="im">메모: ' + esc(im) + '</em>' : ''}</span>`;
  const on = c.checks[it.id] ? ' on' : '';
  return inert ? `<div class="it${on}">${body}</div>` : `<button class="it${on}" data-act="item" data-id="${esc(it.id)}" aria-pressed="${!!c.checks[it.id]}">${body}</button>`;
}
const ansHead = (c, m) => { const h = Math.min(C.hitsOf(c.checks, m), m.req); return m.n ? `${m.n}가지만 쓰면 됨 · 기억함 ${h}/${m.req}` : `기억함 ${h}/${m.req}`; };
function ansHtml(c, q, m, note) {
  let h = `<section class="ans" id="ans"><div class="ah"><b>정답</b><span id="cnt">${ansHead(c, m)}</span></div>`;
  if (q.formula && c.mode) { const f = q.formula.find(x => x[0] === c.mode); if (f) h += `<p class="fm">${esc(c.mode)} 답안 = ${esc(f[1])}</p>`; }
  if (c.aiUsed && (c.aiMsg || c.aiWrong.length)) h += `<div class="aib">${c.aiMsg ? '<p><b>AI 총평</b> ' + esc(c.aiMsg) + '</p>' : ''}${c.aiWrong.length ? '<p><b>틀렸거나 정답에 없는 내용</b></p><ul>' + c.aiWrong.map(w => '<li>' + esc(w) + '</li>').join('') + '</ul>' : ''}</div>`;
  h += '<p class="tap">기억한 항목을 눌러 표시하세요.</p>';
  for (const g of m.groups) {
    if (!g.items.length && !g.none) continue;
    const list = g.items.map(it => itemHtml(c, it, g.dim, note)).join('') + (g.none ? '<p class="none">' + esc(g.none) + '</p>' : '');
    if (g.dim || g.fold) h += `<details class="grp ${g.tag}${g.dim ? ' dim' : ''}"><summary>${esc(g.dim ? g.note : g.title)} ${g.items.length}개</summary>${list}</details>`;
    else h += `<div class="grp ${g.tag}">${C.isCommon(q) ? '<p class="gt">' + esc(g.title) + ' ' + g.items.length + '</p>' : ''}${list}</div>`;
  }
  return h + '</section>';
}
function moreHtml(q) {
  const sec = [];
  const jd = s => /다름/.test(s) ? 'd' : /같음/.test(s) ? 's' : /표현/.test(s) ? 'e' : '';
  if (q.mnem || q.tip) sec.push(['외우는 법', (q.mnem ? '<p><b>두문자</b> ' + esc(q.mnem) + '</p>' : '') + (q.tip ? '<p>' + esc(q.tip) + '</p>' : ''), true]);
  if (q.diff?.length) sec.push(['규칙·지침 차이 ' + q.diff.length, q.diff.map(d => `<div class="df"><p class="dh"><b>${esc(d[0])}</b><span class="jd ${jd(d[3])}">${esc(d[3])}</span></p><p><i class="kyu">규</i>${esc(d[1])}</p><p><i class="ji">지</i>${esc(d[2])}</p></div>`).join(''), true]);
  if (q.trap) sec.push(['함정', '<p>' + esc(q.trap) + '</p>']);
  if (q.link?.length) sec.push(['함께 볼 조문', '<ul>' + q.link.map(l => '<li>' + esc(l) + '</li>').join('') + '</ul>']);
  if (q.original?.length) sec.push(['근거 원문', q.original.map(o => `<p class="org"><b>${esc(o[0])}</b> ${esc(o[1])}</p>`).join('')]);
  sec.push(['개정·기출', `${q.rev ? '<p>' + esc(q.rev) + '</p>' : ''}${q.past ? '<p>' + esc(q.past) + '</p>' : ''}${q.star_g?.length ? '<p>기술사 같은 조문: ' + esc(q.star_g.join(', ')) + '</p>' : ''}${q.latest ? '<p>최신 시행: ' + esc(q.latest) + '</p>' : ''}`]);
  return '<section class="more">' + sec.map(([t, b, open]) => `<details${open ? ' open' : ''}><summary>${esc(t)}</summary><div class="db">${b}</div></details>`).join('') + '</section>';
}
const hasNote = n => !!n && ((n.kw || []).length > 0 || !!(n.memo || '').trim() || Object.values(n.items || {}).some(Boolean));
function memoBox(c, note) {
  if (!hasNote(note)) return '';
  const showMemo = c.revealed || note.side === 'q';
  if (!showMemo) return '';
  return `<section class="memo"><h3>내 메모${note.side === 'q' ? ' · 문제와 함께' : ''}</h3>${(note.kw || []).length && c.revealed ? '<div class="kws">' + note.kw.map(k => '<span>' + esc(k) + '</span>').join('') + '</div>' : ''}${note.memo ? '<p>' + esc(note.memo) + '</p>' : ''}</section>`;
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
  const m = C.subModel(q, c.si, c.mode), rec = st.recs[c.key], note = st.notes[c.key], pg = progress();
  app().innerHTML = `
  <header class="band top"><div class="wrap wide2"><button class="ghost" data-act="go" data-to="today" aria-label="오늘 화면으로">← 나가기</button>
    <div class="prog" aria-hidden="true"><span style="width:${pg.pct}%"></span></div><small>${esc(pg.txt)}</small>
    <button class="ghost" data-act="memo" aria-label="내 메모(M)">메모</button><button class="ghost" data-act="sched" aria-label="이 문항 일정">⋯</button>
    <button class="ghost" data-act="fs" aria-label="글자 크기 바꾸기">가</button></div></header>
  <div class="wrap wide2 card"><div class="cols"><main class="mainc">
    <div class="meta">${metaChips(q, rec)}</div>
    <p class="where">${roman(q.ch.n)} ${esc(q.ch.title)} · ${esc(q.no)}</p>
    <div class="solve"><div class="seg" role="group" aria-label="풀이 방식">${[['recall', '떠올리기'], ['type', '타이핑']].map(([k, t]) => `<button data-act="solve" data-v="${k}" class="${S.solve === k ? 'on' : ''}" aria-pressed="${S.solve === k}">${t}</button>`).join('')}</div></div>
    ${C.isCommon(q) ? `<div class="seg" role="group" aria-label="출제 출처">${['규칙형', '지침형'].map(x => `<button data-act="mode" data-mode="${x}" class="${c.mode === x ? 'on' : ''}" aria-pressed="${c.mode === x}">${x} 문제</button>`).join('')}</div>` : ''}
    <h1 class="stem">${esc(C.stemOf(q, c.mode))}</h1>
    ${q.passage ? passageHtml(c, q) : ''}
    ${q.subs.length > 1 ? stepHtml(c, q, m) : ''}
    ${c.hint ? hintHtml(c, q, m) : ''}
    ${c.writing && !c.revealed ? writeHtml(c) : ''}
    ${c.revealed ? myAnsHtml(c) + pastHtml(c) + ansHtml(c, q, m, note) : ''}
  </main><aside class="side">${memoBox(c, note)}${c.revealed ? moreHtml(q) : ''}</aside></div></div>`;
  renderBar();
  saveSess();
}
export function renderBar() {
  const c = S.card, q = qOf(c.key), last = c.si === q.subs.length - 1, b = bar();
  b.hidden = false;
  if (!c.revealed) {
    b.innerHTML = `<div class="wrap wide2"><div class="bb"><button data-act="hint" class="sec"${c.hint >= 3 ? ' disabled' : ''}>${c.hint >= 3 ? '힌트 끝' : '힌트 ' + (c.hint + 1) + '/3'}</button>
      ${S.solve === 'recall' ? `<button data-act="wr" class="sec${c.writing ? ' act' : ''}">쓰기</button>` : ''}<button data-act="rev" class="pri wide">정답 보기</button></div></div>`;
  } else if (!last) {
    const m = C.subModel(q, c.si, c.mode);
    b.innerHTML = `<div class="wrap wide2"><div class="bb"><span class="cntl" id="bcnt">기억함 ${Math.min(C.hitsOf(c.checks, m), m.req)}/${m.req}</span><button data-act="nx" class="pri wide">다음 물음</button></div></div>`;
  } else {
    const t = C.tally(q, c.mode, c.checks, c.hintUsed), rec = st.recs[c.key], ctx = vctx(q, c, t);
    b.innerHTML = `<div class="wrap wide2"><div><p class="sug"><span id="bcnt">기억함 ${t.got}/${t.need}${c.hintUsed ? ' · 힌트 씀' : ''} · 추천 ${VTXT[t.v]}</span><button class="lnk" data-act="dateSheet">날짜 바꾸기</button></p>
      <div class="vb">${['o', 't', 'x'].map(v => { const l = C.nextLabel(rec, v, ctx); return `<button class="vbtn ${v}${v === t.v ? ' rec' : ''}" data-act="grade" data-v="${v}" aria-label="${VTXT[v]} ${l}"><b>${VTXT[v]}</b><small>${esc(l)}</small></button>`; }).join('')}</div></div></div>`;
  }
}
function vctx(q, c, t) {
  const dr = S.sess?.kind === 'drill' ? C.drillOf(st.drill, today()) : null;
  return {q, now: now(), set: S.set, t: {got: t.got, need: t.need, hint: c.hintUsed, ai: c.aiUsed, mode: c.mode || ''}, missed: C.missedItems(q, c.mode, c.checks), drill: dr ? dr.round : null};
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
  const s = S.sess || {done: [], kind: 'today'}, n = {o: 0, t: 0, x: 0};
  for (const d of s.done) n[d.v]++;
  let head = '오늘 공부 끝', sub = '다음 복습은 판정에 맞춰 정해졌어요', cont = '';
  if (s.kind === 'today' && st.qs) {
    const t = C.buildToday(st.qs, st.recs, S.set, now(), st.drill);
    if (t.nextAt) { const mn = Math.max(1, Math.ceil((t.nextAt - now()) / 60000)); head = '다음 문항까지 ' + mn + '분'; sub = C.hm(t.nextAt) + '에 다시 볼 문항이 있어요. 앱을 열어 두거나 그때 다시 여세요.'; }
    endTimer = setInterval(() => { if (S.view === 'end' && C.pickNext(C.buildToday(st.qs, st.recs, S.set, now(), st.drill))) { clearInterval(endTimer); renderEnd(); } else if (S.view === 'end') { const el = $('#endh'); const t2 = C.buildToday(st.qs, st.recs, S.set, now(), st.drill); if (el && t2.nextAt) el.textContent = '다음 문항까지 ' + Math.max(1, Math.ceil((t2.nextAt - now()) / 60000)) + '분'; } else clearInterval(endTimer); }, 30000);
    if (C.pickNext(t)) { head = '이어서 볼 문항이 있어요'; sub = '때가 된 문항이 생겼어요.'; cont = '<button class="go" data-act="contToday">이어서 공부</button>'; }
  } else if (s.kind === 'drill') {
    const d = C.drillOf(st.drill, today());
    head = d ? d.round + '회차는 ' + C.hm(d.nextAt) + '부터' : '반복 묶음 끝';
    sub = d ? '이번 회차를 마쳤어요.' : '정한 횟수를 모두 돌았어요.';
  } else if (s.kind === 'pick' || s.kind === 'one') { head = '고른 문항을 다 풀었어요'; }
  app().innerHTML = `<section class="hero band"><div class="wrap"><p class="sub">${esc(s.done.length)}번 풀었어요</p><div class="dd"><b id="endh">${esc(head)}</b><small>${esc(sub)}</small></div>
    <div class="today endl"><div><b class="o">${n.o}</b><span>○ 다 맞힘</span></div><div><b class="t">${n.t}</b><span>△ 일부</span></div><div><b class="x">${n.x}</b><span>× 못 씀</span></div></div>
    ${cont}<button class="go" data-act="go" data-to="today" style="margin-top:8px${cont ? ';background:rgba(255,255,255,.15);color:#fff' : ''}">오늘 화면으로</button></div></section>
    <main class="wrap"><ul class="list">${s.done.slice().reverse().map(d => `<li><span class="ty">${VTXT[d.v]}</span><button class="tt" data-act="one" data-key="${esc(d.key)}"><b>${esc(d.topic)}</b><small>${esc(d.no)}</small></button><span></span></li>`).join('')}</ul></main>`;
}
ACT.contToday = () => { if (!S.sess || S.sess.kind !== 'today') S.sess = {kind: 'today', done: [], at: now()}; nextCard(); };

/* ---------- 동작 ---------- */
const keepText = () => { const ta = $('#ta'); if (ta && S.card) S.card.texts[S.card.si] = ta.value; };
CHG.ta = el => { if (!S.card) return; S.card.texts[S.card.si] = el.value; sess.set('draft:' + S.card.key + ':' + S.card.si, el.value); saveSess(); };
ACT.item = btn => {
  const c = S.card, id = btn.dataset.id, q = qOf(c.key);
  c.checks[id] = !c.checks[id];
  btn.classList.toggle('on', c.checks[id]); btn.setAttribute('aria-pressed', c.checks[id]);
  const m = C.subModel(q, c.si, c.mode), cnt = $('#cnt'); if (cnt) cnt.textContent = ansHead(c, m);
  renderBar(); saveSess();
};
ACT.peek = b => { if (S.card.revealed) return; keepText(); S.card.peek[b.dataset.bl] = true; renderCard(); };
ACT.mode = b => { const c = S.card; keepText(); c.mode = b.dataset.mode; c.checks = {}; c.ai = {}; c.marks = {}; c.keep = {}; c.segsOk = {}; renderCard(); };
ACT.solve = b => { keepText(); S.solve = b.dataset.v; pref.set('solve', S.solve); if (S.card) { S.card.writing = S.solve === 'type'; renderCard(); if (S.card.writing && !S.card.revealed) $('#ta')?.focus(); } else ACT._rerender?.(); };
ACT.hint = () => { const c = S.card; keepText(); c.hint = Math.min(3, c.hint + 1); c.hintUsed = true; renderCard(); };
ACT.wr = () => { const c = S.card; keepText(); c.writing = !c.writing; renderCard(); if (c.writing) $('#ta')?.focus(); };
ACT.rev = () => reveal();
ACT.nx = () => nextSub();
ACT.fs = () => { const v = (Number(document.documentElement.dataset.fs || 0) + 1) % 3; document.documentElement.dataset.fs = v; pref.set('fs', v); };
ACT.grade = b => grade(b.dataset.v, null);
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
  const t = c.texts[c.si];
  if (t && t.trim() && !c.segsOk[c.si]) {
    const auto = C.autoMarks(t, ansTexts(q, c.si, c.mode)), keep = c.keep[c.si] || {};
    c.marks[c.si] = auto.filter(m => !(m[0] in keep)).concat(Object.entries(keep).filter(([, v]) => v).map(([s, v]) => { const w = C.splitWords(t).find(x => x.s === +s); return [+s, w ? w.e : +s, v]; })).sort((a, b) => a[0] - b[0]);
  }
  renderCard();
  if (!q.passage) $('#ans')?.scrollIntoView({block: 'start'});
}
export function nextSub() {
  const c = S.card, q = qOf(c.key), m = C.subModel(q, c.si, c.mode);
  c.subDone[c.si] = {got: Math.min(C.hitsOf(c.checks, m), m.req), req: m.req};
  c.si++; c.revealed = false; c.hint = 0; c.aiMsg = ''; c.aiWrong = [];
  c.writing = S.solve === 'type' || c.writing;
  renderCard(); window.scrollTo(0, 0);
  if (c.writing) $('#ta')?.focus();
}
export function grade(v, manual) {
  const c = S.card, q = qOf(c.key), key = c.key;
  if (!c.revealed || c.si !== q.subs.length - 1) return;
  if (!allReady()) { toast('기록을 아직 받는 중이에요. 잠시 뒤 다시 눌러 주세요.'); return; }
  const t = C.tally(q, c.mode, c.checks, c.hintUsed), n = now(), ctx = vctx(q, c, t);
  ctx.now = n; ctx.manual = manual || null;
  const rec = C.applyVerdict(st.recs[key], v, ctx);
  putDoc('rec', key, rec);
  const ents = [];
  for (const [si, text] of Object.entries(c.texts)) if (text && text.trim()) ents.push({d: rec.hist[rec.hist.length - 1].d, at: n, si: +si, text: text.slice(0, 20000), marks: c.marks[si] || C.autoMarks(text, ansTexts(q, +si, c.mode)), v, ai: !!c.segsOk[si]});
  if (ents.length) putDoc('ans', key, C.addAnswers(st.ans[key], ents, key, q.no));
  if (ctx.drill) { const d2 = C.drillAfter(C.drillOf(st.drill, today()), key, n); if (d2) putApp('drill', d2); else delApp('drill'); }
  for (const si of Object.keys(c.texts)) sess.set('draft:' + key + ':' + si, null);
  S.sess.done.push({key, v, no: q.no, topic: q.topic});
  if (S.sess.keys) S.sess.qi++;
  nextCard();
}

/* ---------- AI 채점 ---------- */
async function aiGrade() {
  const c = S.card, q = qOf(c.key); keepText();
  const text = c.texts[c.si] || '';
  if (!text.trim()) { c.aiMsg = '먼저 답을 써 주세요.'; renderCard(); return; }
  const m = C.subModel(q, c.si, c.mode);
  const prompt = buildPrompt({stem: C.stemOf(q, c.mode), label: m.label, subq: q.subs.length > 1 || m.q ? m.q : '', items: m.rel, req: m.req, n: m.n, text});
  c.aiBusy = true; c.aiMsg = 'AI가 채점하는 중이에요.'; renderCard();
  try {
    const res = await gradeAi({key: S.set.aiKey, model: S.set.aiModel, prompt});
    const ids = new Set(m.rel.map(it => it.id));
    for (const r of Array.isArray(res?.items) ? res.items : []) {
      const id = String(r?.id ?? ''); if (!ids.has(id)) continue;
      const s = ['hit', 'part', 'miss'].includes(r.s) ? r.s : 'miss';
      c.ai[id] = {s, why: String(r.why || '').slice(0, 60)}; c.checks[id] = s === 'hit';
    }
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

/* ---------- 날짜 바꾸기 ---------- */
ACT.dateSheet = () => {
  const c = S.card, q = qOf(c.key), t = C.tally(q, c.mode, c.checks, c.hintUsed), td = today();
  S.dateV = t.v;
  const mx = C.addDays(S.set.examDate, -1);
  openSheet('date', `<h2>다음에 낼 때 바꾸기</h2><p class="hint2">판정은 기록하고 다음 시각만 바꿔요.</p>
    <div class="seg s3" role="group" aria-label="판정">${['o', 't', 'x'].map(v => `<button data-act="dateV" data-v="${v}" class="${v === t.v ? 'on' : ''}">${VTXT[v]}</button>`).join('')}</div>
    <label>빠르게 고르기</label><div class="grid4">${[[10, '10분'], [60, '1시간'], [240, '4시간']].map(([mn, l]) => `<button class="sec sm" data-act="dateMin" data-min="${mn}">${l}</button>`).join('')}
    ${[[1, '내일'], [3, '3일'], [7, '1주'], [14, '2주']].map(([d, l]) => `<button class="sec sm" data-act="dateDay" data-day="${d}">${l}</button>`).join('')}</div>
    <label for="dnum">직접 넣기</label><div class="row"><input type="number" id="dnum" min="1" max="999" value="2" style="flex:1"><select id="dunit" style="width:110px"><option value="min">분</option><option value="hour">시간</option><option value="day" selected>일</option></select><button class="pri sm" data-act="dateNum">적용</button></div>
    <label for="ddate">날짜 고르기</label><div class="row"><input type="date" id="ddate" min="${C.addDays(td, 1)}" max="${mx}" value="${C.addDays(td, 1)}" style="flex:1"><button class="pri sm" data-act="dateDate">적용</button></div>
    <div class="row" style="margin-top:14px"><button class="sec wide" data-act="sheetClose" style="flex:1">닫기</button></div>`);
};
ACT.dateV = b => { S.dateV = b.dataset.v; for (const x of b.parentNode.children) x.classList.toggle('on', x === b); };
const doDate = manual => { closeSheet(); grade(S.dateV || 't', manual); };
ACT.dateMin = b => doDate({min: +b.dataset.min});
ACT.dateDay = b => doDate({date: C.addDays(today(), +b.dataset.day)});
ACT.dateNum = () => {
  const n = Math.round(Number($('#dnum').value)), u = $('#dunit').value;
  if (!(n >= 1)) { toast('1 이상의 수를 넣어 주세요.'); return; }
  doDate(u === 'day' ? {date: C.addDays(today(), n)} : {min: u === 'hour' ? n * 60 : n});
};
ACT.dateDate = () => { const d = $('#ddate').value; if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) { toast('날짜를 골라 주세요.'); return; } doDate({date: d}); };

/* ---------- 이 문항 일정(간격 고정, 잠시 쉬기, 문항 배수, 문항 단계) ---------- */
ACT.sched = () => {
  const c = S.card, q = qOf(c.key), r = st.recs[c.key] || {}, L = C.stepsOf(q, r, S.set);
  const nextTxt = C.isNewRec(r) ? '새 문항' : (C.stepOf(r) >= 0 ? '오늘 반복 ' + (C.stepOf(r) + 1) + '단계 · ' + C.hm(C.dueAtOf(r, S.set.dayStart)) : r.due + ' · 간격 ' + (r.iv || 0) + '일');
  S.schPause = !!r.pause;
  openSheet('sched', `<h2>이 문항 일정</h2><p class="hint2">${esc(q.no)} · 다음: ${esc(nextTxt)}</p>
    <label for="sfix">간격 고정(일)</label><p class="hint2">판정과 상관없이 정한 날 수마다 내요. 비우면 끔.</p><input type="number" id="sfix" min="1" max="60" value="${r.fixIv > 0 ? esc(r.fixIv) : ''}" placeholder="끔">
    <label>잠시 쉬기</label><p class="hint2">막판 회독 전까지 오늘 할 것에서 빼요.</p>
    <div class="seg" role="group"><button data-act="schP" data-v="0" class="${!r.pause ? 'on' : ''}">계속 내기</button><button data-act="schP" data-v="1" class="${r.pause ? 'on' : ''}">쉬기</button></div>
    <label for="smul">이 문항만 간격 배수(0.3~3)</label><input type="number" id="smul" min="0.3" max="3" step="0.1" value="${r.ivMul > 0 ? esc(r.ivMul) : ''}" placeholder="1">
    <label for="sstep">이 문항만 같은 날 반복 단계(분)</label><p class="hint2">예: 10, 60, 240. 비우면 설정을 따르고(지금 ${esc(L.join(', ') || '없음')}), 0이면 단계 없이 날 단위로만.</p>
    <input type="text" id="sstep" inputmode="numeric" value="${Array.isArray(r.steps) ? esc(r.steps.length ? r.steps.join(', ') : '0') : ''}">
    <div class="row" style="margin-top:16px"><button class="sec" data-act="sheetClose" style="flex:1">닫기</button><button class="pri" data-act="schSave" style="flex:1">저장</button></div>`);
};
ACT.schP = b => { S.schPause = b.dataset.v === '1'; for (const x of b.parentNode.children) x.classList.toggle('on', x === b); };
ACT.schSave = () => {
  const c = S.card, q = qOf(c.key), r0 = st.recs[c.key];
  const r = Object.assign({key: c.key, no: q.no, reps: 0}, r0 || {});
  const fix = Math.round(Number($('#sfix').value)); if (fix >= 1) r.fixIv = Math.min(60, fix); else delete r.fixIv;
  const mul = Number($('#smul').value); if (mul > 0 && mul !== 1) r.ivMul = Math.min(3, Math.max(0.3, mul)); else delete r.ivMul;
  const sv = $('#sstep').value.trim();
  if (!sv) delete r.steps; else if (/^0$|없음/.test(sv)) r.steps = []; else { const L = sv.split(/[,\s]+/).map(Number).filter(x => x > 0 && x <= 1440).slice(0, 8); if (L.length) r.steps = L; else delete r.steps; }
  if (S.schPause) r.pause = true; else delete r.pause;
  r.at = now();
  putDoc('rec', c.key, r); closeSheet(); toast('이 문항 일정을 저장했어요.'); renderCard();
};

/* ---------- 내 메모 ---------- */
ACT.memo = () => {
  const c = S.card, q = qOf(c.key), n = st.notes[c.key] || {}, m = C.subModel(q, c.si, c.mode);
  S.memoSide = n.side === 'q' ? 'q' : 'a'; keepText();
  const items = c.revealed ? m.groups.flatMap(g => g.items) : [];
  openSheet('memo', `<h2>내 메모</h2><p class="hint2">${esc(q.no)} · 정답 원본은 그대로 두고 덧붙여요.</p>
    <label for="mkw">내 키워드</label><p class="hint2">외울 낱말을 쉼표로 나눠 적으면 정답에서 칠하고 힌트에서 먼저 보여요.</p><input type="text" id="mkw" value="${esc((n.kw || []).join(', '))}">
    <label for="mmemo">메모</label><textarea id="mmemo" rows="6" maxlength="20000">${esc(n.memo || '')}</textarea>
    <label>보이는 때</label><div class="seg" role="group"><button data-act="memoSide" data-v="q" class="${S.memoSide === 'q' ? 'on' : ''}">문제와 함께</button><button data-act="memoSide" data-v="a" class="${S.memoSide === 'a' ? 'on' : ''}">정답을 연 뒤</button></div>
    ${items.length ? '<div class="ims"><label>항목 메모</label>' + items.map((it, i) => `<p class="itx">${esc(it.t)}</p><input type="text" data-im="${i}" value="${esc(n.items?.[it.t.slice(0, 40)] || '')}" maxlength="300">`).join('') + '</div>' : '<p class="hint2">항목 메모는 정답을 연 뒤에 달 수 있어요.</p>'}
    <div class="row" style="margin-top:16px"><button class="sec" data-act="memoClose" style="flex:1">닫기</button><button class="pri" data-act="memoSave" style="flex:1">저장</button></div>`);
  S.memoItems = items.map(it => it.t.slice(0, 40));
  S.memoOrig = memoVal();
};
ACT.memoSide = b => { S.memoSide = b.dataset.v; for (const x of b.parentNode.children) x.classList.toggle('on', x === b); };
function memoVal() {
  const kw = ($('#mkw')?.value || '').split(/[,，]/).map(s => s.trim()).filter(Boolean).slice(0, 30);
  const items = {};
  document.querySelectorAll('[data-im]').forEach(el => { const k = S.memoItems?.[+el.dataset.im]; if (k && el.value.trim()) items[k] = el.value.trim(); });
  return {kw, memo: ($('#mmemo')?.value || '').slice(0, 20000), items, side: S.memoSide};
}
function memoSave(force) {
  const c = S.card, q = qOf(c.key), v = memoVal();
  if (!force && JSON.stringify(v) === JSON.stringify(S.memoOrig)) return false;
  const n0 = st.notes[c.key] || {};
  const items = Object.assign({}, n0.items || {});
  for (const k of S.memoItems || []) delete items[k];
  Object.assign(items, v.items);
  putDoc('note', c.key, {key: c.key, no: q.no, kw: v.kw, memo: v.memo, items, side: v.side, pics: n0.pics || [], at: now()});
  return true;
}
ACT.memoSave = () => { memoSave(true); closeSheet(); toast('메모를 저장했어요.'); renderCard(); };
ACT.memoClose = () => { const saved = memoSave(false); closeSheet(); if (saved) toast('메모를 저장했어요.'); renderCard(); };

/* ---------- 단축키(2-1장): Space 정답 보기·다음, 1·2·3 = ○△×, H 힌트, M 메모 ---------- */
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
  if (e.code === 'Space' || e.key === ' ') { if (tag === 'BUTTON' && e.target.closest('.it,.mk,.bl')) return; e.preventDefault(); if (!c.revealed) reveal(); else if (!last) nextSub(); }
  else if (/^Digit[123]$|^Numpad[123]$/.test(e.code) && c.revealed && last) { e.preventDefault(); grade(['o', 't', 'x'][+e.code.slice(-1) - 1], null); }
  else if (e.code === 'KeyH' && !c.revealed && c.hint < 3) { e.preventDefault(); ACT.hint(); }
  else if (e.code === 'KeyM') { e.preventDefault(); ACT.memo(); }
}
