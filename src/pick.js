/* 골라 보기: 조건으로 문항을 골라 풀거나 오늘 반복 묶음을 만든다. */
import * as C from './core.js';
import {st, putApp} from './store.js';
import {S, ACT, CHG, esc, chName, app, bar, showTabs, openSheet, closeSheet, toast, qsReady, typeName, kindName, pref, $} from './ui.js';
import {now} from './clock.js';
import {startPick, startDrill, openOne} from './card.js';
import {bankMsg} from './today.js';

const PRESETS = [['', '전체'], ['round', '회독 남은 문항'], ['d0', '오늘 본 문항'], ['d1', '어제 본 문항'], ['d2', '그제 본 문항'], ['pass', '패스한 문항'], ['conf', '헷갈렸던 문항'], ['miss', '오늘 놓친 것만'], ['memo', '내 메모·고친 힌트가 있는 문항'], ['wrong', '틀린 곳이 있는 내 답안']];
const F = {grade: ['S', 'A', 'B', 'C'], core: ['핵심', '심화'], qtype: ['단답형', '단답형(빈칸)', '논술형'], kind: ['규칙', '지침', '공통', '법령', '고시']};
const FN = {grade: '등급', core: '핵심/심화', qtype: '유형', kind: '출처'};
const qtName = t => t === '단답형' ? '단답' : t === '단답형(빈칸)' ? '빈칸' : '논술';
/** k일 전(0 오늘·1 어제·2 그제, 하루 시작 시각 기준)에 시간을 고른 적이 있는 문항인가. */
const seenOn = (r, d) => (r?.hist || []).some(h => h.d === d);
const hasNote = C.noteAny; // 어느 물음이든 메모·항목 메모·고친 힌트
/** 'N회독 남은 문항'(사용자 2026-12-17 19:10 KST, 제작 지시 19:41): 고른 회독(기기에 기억, 기본 자동 = 지금 하는 회독). */
const roundSet = () => pref.get('pickRound', 'auto');
export const roundPick = () => { const v = roundSet(); return v === 'auto' ? C.roundAuto(st.qs, st.recs) : Math.min(C.ROUNDS, Math.max(1, Math.round(+v) || 1)); };
const presetName = k => k === 'round' ? roundPick() + '회독 남은 문항' : PRESETS.find(x => x[0] === k)?.[1];

export function filtered() {
  const p = S.pick, f = p.f, td = C.dayOf(now(), S.set.dayStart), tx = p.text.trim().toLowerCase();
  const rk = p.preset === 'round' ? new Map(C.roundLeft(st.qs, st.recs, roundPick()).map((q, i) => [q.key, i])) : null; // 회독 적은 것 → 오래 안 본 것 → 회독 순서
  const L = st.qs.filter(q => {
    const r = st.recs[q.key];
    if (rk && !rk.has(q.key)) return false; // N회독을 아직 안 한 문항
    const dk = /^d([0-2])$/.exec(p.preset);
    if (dk && !seenOn(r, C.addDays(td, -dk[1]))) return false; // 오늘·어제·그제 본 문항
    if (p.preset === 'conf') { const x = C.dayFirstPick(r); if (x == null || x >= 1440) return false; } // 마지막 공부한 날 처음 고른 시간이 1일 미만
    if (p.preset === 'miss' && !(r?.hist || []).some(h => h.d === td && h.need > 0 && h.got < h.need)) return false; // 오늘 체크에서 놓친 항목이 있음
    if (p.preset === 'pass' && !r?.pass) return false; // 패스하고 아직 안 푼 문항(2026-12-29)
    if (p.preset === 'memo' && !hasNote(st.notes[q.key])) return false;
    if (p.preset === 'wrong' && !C.hasWrong(st.ans[q.key])) return false;
    if (f.ch.length && !f.ch.includes(q.ch.n)) return false;
    if (f.grade.length && !f.grade.includes(q.grade)) return false;
    if (f.core.length && !f.core.includes(q.core)) return false;
    if (f.qtype.length && !f.qtype.includes(q.qtype)) return false;
    if (f.kind.length && !f.kind.includes(kindName(q.kind))) return false;
    if (f.gong && q.gong !== f.gong) return false;
    if (f.star && !q.star_g?.length) return false;
    if (f.latest && !q.latest) return false;
    if (tx && !((q.topic || '') + ' ' + q.no + ' ' + (q.stem || '')).toLowerCase().includes(tx)) return false;
    return true;
  });
  return rk ? L.sort((a, b) => rk.get(a.key) - rk.get(b.key)) : p.preset === 'pass' ? L.sort((a, b) => st.recs[a.key].pass - st.recs[b.key].pass) : L; // 패스한 순서
}
const chosen = () => filtered().filter(q => !S.pick.off[q.key]);

export function renderPick() {
  S.view = 'pick'; showTabs('pick'); bar().hidden = true;
  if (!qsReady()) { app().innerHTML = `<header class="band top"><div class="wrap"><h1>골라 보기</h1></div></header><main class="wrap">${bankMsg()}</main>`; return; }
  const p = S.pick, f = p.f, gongs = [...new Set(st.qs.map(q => q.gong))], td = C.dayOf(now(), S.set.dayStart);
  const rn = roundPick(), auto = C.roundAuto(st.qs, st.recs), rset = roundSet();
  const cnt = k => {
    if (k === 'round') return ' <span class="cn">' + C.roundLeft(st.qs, st.recs, rn).length + '</span>';
    if (k === 'pass') return ' <span class="cn">' + st.qs.filter(q => st.recs[q.key]?.pass).length + '</span>';
    const m = /^d([0-2])$/.exec(k); if (!m) return ''; const d = C.addDays(td, -m[1]); return ' <span class="cn">' + st.qs.filter(q => seenOn(st.recs[q.key], d)).length + '</span>'; };
  const rrow = p.preset === 'round' ? `<div class="row rsel"><label class="note" for="pround">몇 회독</label><select id="pround" data-chg="pround"><option value="auto"${rset === 'auto' ? ' selected' : ''}>자동(지금 ${auto}회독)</option>${Array.from({length: C.ROUNDS}, (_, i) => `<option value="${i + 1}"${rset !== 'auto' && rn === i + 1 ? ' selected' : ''}>${i + 1}회독</option>`).join('')}</select></div>
    <p class="note">${rn}회독을 아직 안 한 문항이에요. 회독이 적은 것, 오래 안 본 것, 회독 순서(최신 시행·핵심·심화) 차례로 나와요.</p>` : '';
  const chips = (k, vals) => `<p class="note" style="margin:10px 0 0">${FN[k]}</p><div class="chips">${vals.map(v => `<button data-act="pf" data-k="${k}" data-v="${esc(v)}" class="${f[k].includes(v) ? 'on' : ''}" aria-pressed="${f[k].includes(v)}">${esc(k === 'qtype' ? qtName(v) : v)}</button>`).join('')}</div>`;
  const chs = [...new Map(st.qs.map(q => [q.ch.n, q.ch])).values()];
  app().innerHTML = `<header class="band top"><div class="wrap"><h1>골라 보기</h1><button class="ghost" data-act="go" data-to="settings" aria-label="설정">⚙</button></div></header>
  <main class="wrap">
    <div class="chips" role="group" aria-label="묶음">${PRESETS.map(([k]) => `<button data-act="pp" data-v="${k}" class="${p.preset === k ? 'on' : ''}" aria-pressed="${p.preset === k}">${presetName(k)}${cnt(k)}</button>`).join('')}</div>${rrow}
    <input type="search" id="ptext" data-chg="ptext" placeholder="제목·번호·문제 글로 찾기" value="${esc(p.text)}" aria-label="찾기">
    <details class="box"${f.ch.length ? ' open' : ''}><summary><b>장 고르기</b> <span class="note" id="chn">${f.ch.length ? f.ch.length + '개 고름' : '전체'}</span></summary>
      <div class="chs">${chs.map(c => `<label><input type="checkbox" class="ck2" data-chg="pch" data-n="${c.n}"${f.ch.includes(c.n) ? ' checked' : ''}>${chName(c.n)} ${esc(c.title)}</label>`).join('')}</div>
      <button class="lnk" data-act="pchClear">장 모두 풀기</button></details>
    ${chips('grade', F.grade)}${chips('core', F.core)}${chips('qtype', F.qtype)}${chips('kind', F.kind)}
    <div class="chips"><button data-act="pt" data-k="star" class="${f.star ? 'on' : ''}">★ 기술사</button><button data-act="pt" data-k="latest" class="${f.latest ? 'on' : ''}">최신 시행</button></div>
    <label class="note" for="pgong">공종</label><select id="pgong" data-chg="pgong"><option value="">전체</option>${gongs.map(g => `<option${f.gong === g ? ' selected' : ''}>${esc(g)}</option>`).join('')}</select>
    <div class="row" style="justify-content:space-between;margin-top:14px"><b id="pcount"></b><span><button class="lnk" data-act="pall" data-v="1">모두 고르기</button><button class="lnk" data-act="pall" data-v="0">모두 빼기</button><button class="lnk" data-act="preset">조건 지우기</button></span></div>
    <ul class="list pick" id="plist"></ul><div class="pickpad"></div>
  </main>
  <div class="pickbar"><div class="wrap"><button class="pri" data-act="pgo" id="pgo">풀기</button><button class="sec" data-act="pdrill">오늘 반복 묶음</button></div></div>`;
  updateList();
}
function updateList() {
  const L = filtered(), n = L.filter(q => !S.pick.off[q.key]).length, rk = S.pick.preset === 'round';
  const el = $('#plist'); if (!el) return;
  el.innerHTML = L.map(q => {
    const r = st.recs[q.key], r3 = C.daysOf(r).rd, on = !S.pick.off[q.key];
    const cells = [0, 1, 2].map(i => { const x = C.pOf(r3[i]); return x != null ? `<i class="v b-${C.bucketOf(x)}">${esc(C.pickLabel(x))}</i>` : '<i class="v">–</i>'; }).join('');
    const due = (rk && C.daysOf(r).nd ? C.daysOf(r).nd + '회독 함 · ' : '') + (C.isNewRec(r) ? '새 문항' : r.pause ? '쉬는 중' : (r.due || '').slice(5).replace('-', '.') + ' 복습') + (r?.pass ? ' · ' + C.dayOf(r.pass, S.set.dayStart).slice(5).replace('-', '.') + ' 패스' : '');
    return `<li><input type="checkbox" class="ck2" data-chg="pon" data-key="${esc(q.key)}"${on ? ' checked' : ''} aria-label="고르기"><span class="ty">${typeName(q)}</span><button class="tt" data-act="pone" data-key="${esc(q.key)}"><b>${esc(q.topic)}</b><small>${esc(q.no)} · ${esc(due)}</small></button><div class="rd" aria-label="1·2·3회독">${cells}</div></li>`;
  }).join('') || '<li><span></span><span class="note">조건에 맞는 문항이 없어요.</span><span></span></li>';
  $('#pcount').textContent = L.length + '문항 중 ' + n + '개 고름';
  const b = $('#pgo'); if (b) { b.textContent = n + '문항 풀기'; b.disabled = !n; }
}

ACT.pp = b => { const was = S.pick.preset; S.pick.preset = b.dataset.v; S.pick.off = {}; if (was === 'round' || b.dataset.v === 'round') { renderPick(); return; } for (const x of b.parentNode.children) { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); } updateList(); };
ACT.pf = b => { const a = S.pick.f[b.dataset.k], v = b.dataset.v, i = a.indexOf(v); if (i >= 0) a.splice(i, 1); else a.push(v); b.classList.toggle('on', i < 0); b.setAttribute('aria-pressed', i < 0); S.pick.off = {}; updateList(); };
ACT.pt = b => { const k = b.dataset.k; S.pick.f[k] = !S.pick.f[k]; b.classList.toggle('on', S.pick.f[k]); S.pick.off = {}; updateList(); };
ACT.pall = b => { S.pick.off = {}; if (b.dataset.v === '0') for (const q of filtered()) S.pick.off[q.key] = true; updateList(); };
ACT.preset = () => { S.pick = {preset: '', f: {ch: [], grade: [], core: [], qtype: [], kind: [], gong: '', star: false, latest: false}, text: '', off: {}}; renderPick(); };
ACT.pchClear = () => { S.pick.f.ch = []; S.pick.off = {}; renderPick(); };
ACT.pone = b => openOne(b.dataset.key);
CHG.ptext = el => { S.pick.text = el.value; S.pick.off = {}; updateList(); };
CHG.pround = el => { pref.set('pickRound', el.value === 'auto' ? 'auto' : +el.value); S.pick.off = {}; renderPick(); $('#pround')?.focus(); };
CHG.pgong = el => { S.pick.f.gong = el.value; S.pick.off = {}; updateList(); };
CHG.pch = el => { const n = +el.dataset.n, a = S.pick.f.ch, i = a.indexOf(n); if (el.checked && i < 0) a.push(n); if (!el.checked && i >= 0) a.splice(i, 1); const c = $('#chn'); if (c) c.textContent = a.length ? a.length + '개 고름' : '전체'; S.pick.off = {}; updateList(); };
CHG.pon = el => { if (el.checked) delete S.pick.off[el.dataset.key]; else S.pick.off[el.dataset.key] = true; const n = chosen().length; $('#pcount').textContent = filtered().length + '문항 중 ' + n + '개 고름'; const b = $('#pgo'); if (b) { b.textContent = n + '문항 풀기'; b.disabled = !n; } };
ACT.pgo = () => { const L = chosen(); if (L.length) startPick(L.map(q => q.key), /^(d[0-2]|round|pass)$/.test(S.pick.preset) ? presetName(S.pick.preset) : undefined); };
/** 오늘 화면 회독 현황의 N회독 줄을 누름: 그 회독 남은 문항을 골라 보기로(지금 하는 회독이면 자동). */
ACT.pickRound = b => {
  const n = +b.dataset.n; if (!qsReady() || !n) return;
  pref.set('pickRound', n === C.roundAuto(st.qs, st.recs) ? 'auto' : n);
  S.pick = {preset: 'round', f: {ch: [], grade: [], core: [], qtype: [], kind: [], gong: '', star: false, latest: false}, text: '', off: {}};
  location.hash = '#pick';
};

/* 오늘 반복 묶음 만들기 */
ACT.pdrill = () => {
  const L = chosen(); if (!L.length) { toast('먼저 문항을 골라 주세요.'); return; }
  const td = C.dayOf(now(), S.set.dayStart), cur = C.drillOf(st.drill, td);
  openSheet('drill', `<h2>오늘 반복 묶음 만들기</h2><p class="hint2">고른 ${L.length}문항을 정한 횟수와 간격으로 오늘 여러 번 돌려요. 날 단위 일정은 그날 마지막 판정으로 정해져요.</p>
    ${cur ? `<div class="box warn"><p>지금 있는 묶음(${cur.keys.length}문항, ${cur.round}/${cur.rounds}회차)을 지우고 새로 만들어요.</p></div>` : ''}
    <label for="drn">횟수(1~10)</label><input type="number" id="drn" min="1" max="10" value="3">
    <label for="drg">간격</label><div class="row"><input type="number" id="drg" min="1" max="720" value="1" style="flex:1"><select id="dru" style="width:110px"><option value="min">분</option><option value="hour" selected>시간</option></select></div>
    <div class="row" style="margin-top:16px"><button class="sec" data-act="sheetClose" style="flex:1">취소</button><button class="pri" data-act="pdrillGo" style="flex:1">${cur ? '바꾸고 시작' : '만들고 시작'}</button></div>`);
};
ACT.pdrillGo = () => {
  const L = chosen(), rounds = Math.min(10, Math.max(1, Math.round(Number($('#drn').value) || 3)));
  const g = Math.max(1, Math.round(Number($('#drg').value) || 1)), gapMin = Math.min(720, $('#dru').value === 'hour' ? g * 60 : g);
  const n = now(), d = {day: C.dayOf(n, S.set.dayStart), keys: L.map(q => q.key), rounds, gapMin, round: 1, done: [], nextAt: n, at: n};
  closeSheet(); putApp('drill', d); toast('오늘 반복 묶음을 만들었어요.'); startDrill();
};
