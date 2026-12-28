/* 오늘 화면: 남은 날, 오늘 할 것, 반복 묶음, 밀린 복습 나누기, 백업 알림, 회독 현황, 약한 장. */
import * as C from './core.js';
import {st, putDocs, delApp, allReady} from './store.js';
import {S, ACT, esc, chName, app, bar, showTabs, openSheet, closeSheet, ask, toast, qsReady, $, pref} from './ui.js';
import {now} from './clock.js';
import {startToday, startDrill} from './card.js';

const fmtExam = d => { const [y, m, dd] = d.split('-').map(Number); return y + '년 ' + m + '월 ' + dd + '일'; };

export function bankMsg() {
  const s = st.bankState;
  if (s === 'none') return `<div class="box warn"><p><b>문항 파일을 불러와 주세요</b></p><p class="note">설정의 '문항 불러오기'에서 basic.json(또는 같은 내용의 .txt)을 고르면 한 번에 들어가고 다른 기기에도 저절로 들어가요.</p><button class="pri" data-act="go" data-to="settings">설정에서 불러오기</button></div>`;
  if (s === 'offline') return `<div class="box warn"><p><b>인터넷에 연결해 주세요</b></p><p class="note">이 기기에 아직 문항이 없어요. 한 번 연결되면 그다음부터는 인터넷 없이도 열려요.</p></div>`;
  if (s === 'error') return `<div class="box err"><p><b>문항을 받지 못했어요</b></p><p class="note">${esc(st.bankErr || st.lastErr)}</p><button class="sec" data-act="reload">다시 열기</button></div>`;
  return `<div class="box"><p>문항을 불러오는 중이에요…</p></div>`;
}

export function renderToday() {
  S.view = 'today'; showTabs('today'); bar().hidden = true;
  const ex = S.set.examDate, n = now(), td = C.dayOf(n, S.set.dayStart), left = C.daysLeft(td, ex);
  const dd = left > 0 ? 'D-' + left : left === 0 ? 'D-day' : '시험 끝';
  const solve = `<div class="seg s3" role="group" aria-label="풀이 방식">${[['recall', '떠올리기'], ['hand', '손글씨'], ['type', '타이핑']].map(([k, t]) => `<button data-act="solve" data-v="${k}" class="${S.solve === k ? 'on' : ''}" aria-pressed="${S.solve === k}">${t}</button>`).join('')}</div>`;
  const head = (inner) => `<section class="hero band"><div class="wrap"><div class="row" style="justify-content:space-between"><p class="sub">산업안전지도사 2차 · 건설안전</p><button class="ghost" data-act="go" data-to="settings" aria-label="설정">⚙ 설정</button></div>
    <div class="dd"><b>${dd}</b><small>${fmtExam(ex)} 시험까지${ex === '2027-06-05' ? '(잠정)' : ''}</small></div>${inner}</div></section>`;
  if (!qsReady()) { app().innerHTML = head('') + `<main class="wrap">${bankMsg()}</main>`; return; }
  const t = C.buildToday(st.qs, st.recs, S.set, n, st.drill);
  const pNew = t.passed.filter(q => C.isNewRec(st.recs[q.key])).length; // 오늘 패스한 문항은 원래 칸(새 문항·복습)에 그대로 셈
  const rev = t.stepDue.length + t.dayDue.length + t.passed.length - pNew, newN = t.news.length + pNew, todo = rev + newN, laterN = t.ahead.length + t.later.length;
  let btn;
  if (todo || t.ahead.length) btn = `<button class="go" data-act="start"${allReady() ? '' : ' disabled'}>${allReady() ? (S.sess?.kind === 'today' && S.card ? '이어서 공부' : '공부 시작') : '기록을 받는 중…'}</button>`;
  else if (t.nextAt) btn = `<button class="go" disabled>다음 문항까지 ${Math.max(1, Math.ceil((t.nextAt - n) / 60000))}분</button>`;
  else btn = '<button class="go" disabled>오늘 할 문항 없음</button>';
  const wait = laterN ? `<p class="wait">오늘 다시 볼 문항 ${laterN}개 · 다음 ${C.hm(t.nextAt)}</p>` : '';
  const P = C.progressOf(st.qs, st.recs, S.set, n); // 오늘 푼 문항·회독 현황(2026-12-17 사용자 결정)
  const inner = `<div class="today t4"><div class="done"><b>${P.today}</b><span>오늘 푼</span></div><div><b>${todo}</b><span>남은 공부</span></div><div><b>${newN}</b><span>새 문항</span></div><div><b>${rev}</b><span>복습</span></div></div>${btn}${wait}${solve}`;
  app().innerHTML = head(inner) + `<main class="wrap">${drillBox(t, n)}${noticeBox(t, td, n)}${roundsHtml(P)}${mapHtml()}${weakHtml()}<p class="note" style="margin:24px 0 30px">기록은 본인 Firebase의 내 전용 공간에 저장돼요. 인터넷이 끊겨도 기기에 먼저 저장했다가 연결되면 올려요.</p></main>`;
  $('.qmap')?.addEventListener('toggle', ev => pref.set('mapOpen', ev.target.open));
}

function drillBox(t, n) {
  const d = t.drill; if (!d) return '';
  const gap = d.gapMin % 60 ? d.gapMin + '분' : (d.gapMin / 60) + '시간';
  const done = (d.done || []).length, ready = n >= (d.nextAt || 0);
  return `<h2>오늘 반복 묶음</h2><div class="box"><p>${d.keys.length}문항 · ${d.rounds}회 · ${gap}마다</p><p class="note">지금 ${d.round}회차 ${done}/${d.keys.length}</p>
    <div class="row">${ready ? `<button class="pri" data-act="drillGo"${allReady() ? '' : ' disabled'}>${d.round}회차 ${done ? '이어 하기' : '시작'}</button>` : `<button class="pri" disabled>${d.round}회차 ${C.hm(d.nextAt)}부터</button>`}<button class="lnk" data-act="drillDel">묶음 지우기</button></div></div>`;
}
function noticeBox(t, td, n) {
  const out = [];
  if (t.finalOn) out.push(`<div class="box warn"><p><b>막판 회독 중</b> · 시험 30일 전부터 모든 문항을 한 번 더 돌아요. ${t.finalN ? '오늘 막판 회독 몫이 ' + t.finalN + '문항 남았어요.' : '오늘 막판 회독 몫은 다 봤어요.'}</p></div>`);
  const over = st.qs.filter(q => { const r = st.recs[q.key]; return !C.isNewRec(r) && !r.pause && C.stepOf(r) < 0 && r.due && r.due < td; }).length;
  if (over) out.push(`<div class="box"><p>밀린 복습 ${over}개가 있어요.</p><button class="sec sm" data-act="spread">며칠에 나누기</button></div>`);
  const studied = Object.values(st.recs).some(r => r.reps), lb = S.set.lastBackupAt;
  if (studied && (!lb || n - lb > 7 * 86400000)) out.push(`<p class="note">${lb ? '마지막 백업이 ' + Math.floor((n - lb) / 86400000) + '일 전이에요.' : '아직 백업한 적이 없어요.'} <button class="lnk" data-act="go" data-to="settings">설정에서 백업하기</button></p>`);
  return out.join('');
}
/** 회독 현황(1~10회독): 회독마다 얇은 막대 한 줄(길이 = 그 회독을 한 문항, 색 = 그날 처음 고른 시간)과 속도·10회독 끝 예상. */
function roundsHtml(P) {
  const T = P.total || 1, K = ['later', 'tmr', 'now', 'etc'], R = C.ROUNDS;
  const LB = {later: '2일 이상', tmr: '1일', now: '하루 안', etc: '반복 묶음만'};
  const w = x => (x / T * 100).toFixed(2) + '%', md = d => +d.slice(5, 7) + '월 ' + +d.slice(8) + '일';
  // 줄을 누르면 그 회독 남은 문항을 골라 보기로(사용자 2026-12-17 19:41 KST 제작 지시)
  const bars = P.rows.map((r, i) => `<button class="pgr" data-act="pickRound" data-n="${i + 1}" aria-label="${i + 1}회독 ${r.n}/${P.total}문항(${K.filter(k => k !== 'etc' || r.etc).map(k => LB[k] + ' ' + r[k]).join(', ')}). 누르면 ${i + 1}회독 남은 문항 골라 보기"><b class="pgk">${i + 1}회독</b><span class="pgb">${K.map(k => r[k] ? `<span class="s-${k}" style="width:${w(r[k])}"></span>` : '').join('')}</span><span class="pgn"><b>${Math.floor(r.n / T * 100)}%</b> ${r.n}/${P.total}</span></button>`).join('');
  const rate = P.rate >= 10 ? Math.round(P.rate) : Math.round(P.rate * 10) / 10;
  let pace;
  if (!P.left) pace = `<b>${R}회독을 모두 끝냈어요.</b>`;
  else if (P.examLeft <= 0) pace = `남은 회독 ${P.left}칸`;
  else {
    const now = P.rate > 0 ? `지금 속도: 하루 평균 <b>${rate}문항</b>(최근 7일, 공부한 날 ${P.days}일)` : '지금 속도: 최근 7일 동안 채운 회독이 없어요';
    const fin = P.finish && P.finish < S.set.examDate ? `${R}회독 끝 예상: <b>${md(P.finish)}</b>(시험 ${C.diffDays(P.finish, S.set.examDate)}일 전)`
      : `시험 전날까지 ${R}회독을 끝내려면 <b>하루 ${P.need}문항</b>${P.rate > 0 ? '(지금 속도로는 시험 뒤에 끝나요)' : ''}`;
    pace = now + '<br>' + fin;
  }
  const etc = P.rows.some(r => r.etc);
  return `<h2>회독 현황</h2><p class="note">회독은 문항을 공부한 날로 세요. 같은 날 여러 번 봐도 한 번이에요. 줄을 누르면 그 회독을 아직 안 한 문항을 골라 볼 수 있어요.</p><div class="pgs">${bars}</div><div class="pgl">${K.filter(k => k !== 'etc' || etc).map(k => `<span><i class="s-${k}"></i>${LB[k]}</span>`).join('')}<span><i class="s-none"></i>아직</span></div><p class="note">색은 그 회독 날 처음 고른 시간이에요(2일 이상 = 잘 기억, 하루 안 = 다시 봐야 함).</p><div class="pace">${pace}</div>`;
}
/** 문항 지도: 한 칸 = 한 문항, 진할수록 회독을 많이 함(10회독까지). 장 줄을 누르면 그 장을 골라 보기로. 접힘 상태는 기기마다 기억. */
function mapHtml() {
  const L = [], R = C.ROUNDS; let cur = null;
  for (const q of st.qs) { if (!cur || cur.ch.n !== q.ch.n) L.push(cur = {ch: q.ch, c: []}); cur.c.push(Math.min(R, C.daysOf(st.recs[q.key]).nd)); }
  const all = L.flatMap(x => x.c), cnt = (a, b) => all.filter(v => v >= a && v <= b).length;
  const sum = `아직 ${cnt(0, 0)} · 1~3회독 ${cnt(1, 3)} · 4~6회독 ${cnt(4, 6)} · 7~9회독 ${cnt(7, 9)} · ${R}회독 ${cnt(R, R)}`;
  return `<details class="qmap"${pref.get('mapOpen', true) ? ' open' : ''}><summary><span>문항 지도</span><small>${sum}</small></summary>
  <p class="note">한 칸이 한 문항이에요. 진할수록 회독을 많이 했어요. 장 줄을 누르면 그 장만 골라 봐요.</p>
  <div class="pgl">${[0, 1, 3, 5, 7, R].map(k => `<span><i class="q${k}"></i>${k ? k + '회독' : '아직'}</span>`).join('')}</div>
  ${L.map(x => `<button class="pgm" data-act="pickCh" data-ch="${x.ch.n}" aria-label="${chName(x.ch.n)} ${esc(x.ch.title)}: ${x.c.length}문항 중 1회독 이상 ${x.c.filter(Boolean).length}"><i>${chName(x.ch.n)}</i><span class="pgc">${x.c.map(v => `<s class="q${v}"></s>`).join('')}</span></button>`).join('')}</details>`;
}
function weakHtml() {
  const by = {};
  for (const q of st.qs) { const b = by[q.ch.n] || (by[q.ch.n] = {ch: q.ch, n: 0, done: 0, sc: 0}); b.n++; const r = st.recs[q.key]; if (!C.isNewRec(r)) { b.done++; b.sc += {tmr: 0.5, later: 1}[C.bucketOf(C.dayFirstPick(r))] || 0; } }
  const L = Object.values(by).filter(b => b.done).map(b => Object.assign(b, {p: b.sc / b.n})).sort((a, b) => a.p - b.p).slice(0, 3);
  if (!L.length) return '';
  return `<h2>약한 장</h2><p class="note">장 안 모든 문항을 마지막으로 공부한 날 처음 고른 시간으로 셌어요(그 뒤 1, 내일 0.5, 오늘 다시·안 푼 문항 0).</p><ul class="list weak">${L.map(b => `<li><div><b>${chName(b.ch.n)} ${esc(b.ch.title)}</b><div class="bar2"><span style="width:${Math.round(b.p * 100)}%"></span></div><small class="du">${Math.round(b.p * 100)}% · 푼 문항 ${b.done}/${b.n}</small></div><button class="sec sm" data-act="pickCh" data-ch="${b.ch.n}">골라 보기</button></li>`).join('')}</ul>`;
}

ACT.start = () => { if (S.sess?.kind === 'today' && S.card) { location.hash = '#card'; return; } startToday(); };
ACT.drillGo = () => startDrill();
ACT.drillDel = () => ask('반복 묶음 지우기', '<p>오늘 반복 묶음을 지울까요? 이미 한 판정 기록은 남아요.</p>', '지우기', () => { delApp('drill'); toast('반복 묶음을 지웠어요.'); });
ACT.spread = () => openSheet('spread', `<h2>밀린 복습 나누기</h2><p class="hint2">오늘보다 이른 날짜의 복습을 정한 날 수에 고르게 나눠요(오늘부터).</p>
  <label for="spn">며칠에 나눌까요</label><input type="number" id="spn" min="1" max="30" value="3">
  <div class="row" style="margin-top:16px"><button class="sec" data-act="sheetClose" style="flex:1">취소</button><button class="pri" data-act="spreadGo" style="flex:1">나누기</button></div>`);
ACT.spreadGo = () => {
  const n = Number($('#spn').value) || 3; closeSheet();
  if (!allReady()) { toast('기록을 아직 받는 중이에요. 잠시 뒤 다시 해 주세요.'); return; }
  const t = now(), N = C.spreadDays(S.set, t, n), L = C.spreadOverdue(st.qs, st.recs, S.set, t, n);
  if (!L.length) { toast('밀린 복습이 없어요.'); return; }
  putDocs('rec', L.map(x => [x.key, Object.assign({}, st.recs[x.key], {due: x.due, dueAt: x.dueAt, at: t})])); // 한 번에 묶어 쓴다
  toast(L.length + '개를 ' + N + '일에 나눠 옮겼어요' + (N < Math.round(n) ? '(시험일 전날까지만).' : '.'));
};
ACT.pickCh = b => { S.pick.preset = ''; S.pick.f = {ch: [+b.dataset.ch], grade: [], core: [], qtype: [], kind: [], gong: '', star: false, latest: false}; S.pick.text = ''; S.pick.off = {}; location.hash = '#pick'; };
