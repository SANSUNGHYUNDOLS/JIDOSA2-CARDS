// 고른 시간·일정 규칙 단위 시험: TZ=Asia/Seoul node --test test/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as C from '../src/core.js';

const BASIC = process.env.BASIC || new URL('./out/basic.json', import.meta.url).pathname;
const bank = JSON.parse(fs.readFileSync(BASIC, 'utf8'));
const QS = C.flatten(bank);
const Q = no => QS.find(q => q.no === no);
const T = (s) => new Date(s).getTime(); // 'YYYY-MM-DDTHH:MM' 현지(서울)
const set0 = (o = {}) => C.normSettings(Object.assign({examDate: '2027-06-05'}, o));
const qA = Q('A-공통-규-38-01');
const pick = (rec, p, now, set, extra = {}) => C.applyPick(rec, p, Object.assign({q: qA, now, set, ck: null, mode: ''}, extra));

test('하루 시작 4시 기준 날짜', () => {
  assert.equal(C.dayOf(T('2026-12-13T03:59'), 4), '2026-12-12');
  assert.equal(C.dayOf(T('2026-12-13T04:00'), 4), '2026-12-13');
  assert.equal(C.dayStartMs('2026-12-14', 4), T('2026-12-14T04:00'));
  assert.equal(C.diffDays('2026-12-13', '2027-06-05'), 174);
});

test('고른 시간: 분·시간은 지금부터, 날은 하루 시작 시각부터, ○△× 칸 없음', () => {
  const s = set0(), now = T('2026-12-13T09:00');
  let r = pick(null, {min: 10}, now, s);
  assert.deepEqual([r.step, r.iv, r.dueAt, r.due, r.p, r.reps], [0, 0, now + 10 * 6e4, '2026-12-13', 10, 1]);
  assert.equal(r.v, undefined); assert.deepEqual([r.rd, r.nd, r.ld, r.r3], [[{d: '2026-12-13', p: 10}], 1, '2026-12-13', undefined]); assert.equal(r.hist[0].p, 10);
  r = pick(r, {min: 30}, now + 600e3, s); assert.equal(r.dueAt, now + 600e3 + 30 * 6e4); assert.deepEqual([r.rd.length, r.nd, r.rd[0].p], [1, 1, 10]); // 같은 날은 한 번만, 첫 시간만
  r = pick(r, {day: 3}, now + 1200e3, s);
  assert.deepEqual([r.step, r.iv, r.due, r.dueAt, r.p, r.reps], [-1, 3, '2026-12-16', T('2026-12-16T04:00'), 4320, 3]);
  r = pick(r, {day: 1}, T('2026-12-16T23:30'), s); assert.deepEqual([r.due, r.dueAt], ['2026-12-17', T('2026-12-17T04:00')]); // 밤에 1일 → 다음 날 아침
  assert.deepEqual([r.rd.map(x => x.p), r.nd, r.ld], [[10, 1440], 2, '2026-12-16']);
  r = pick(r, {min: 48 * 60}, now, s); assert.deepEqual([r.step, r.iv, r.p], [-1, 2, 2880]);        // 1일 넘는 분은 날로
  r = pick(r, {date: '2027-07-01'}, now, s); assert.equal(r.due, '2027-06-04');                      // 시험일 전날까지
  r = pick(r, {date: '2026-12-13'}, now, s); assert.equal(r.due, '2026-12-14');                      // 날은 적어도 내일
  const old = {reps: 3, v: 'o', fixIv: 5, ivMul: 2, steps: [10], drillBase: {}, drillDay: '2026-12-12', pause: true};
  r = pick(old, {min: 60}, now, s);
  for (const k of ['v', 'fixIv', 'ivMul', 'steps', 'drillBase', 'drillDay']) assert.equal(r[k], undefined, k);
  assert.equal(r.pause, true);
});

test('체크는 선택: 체크한 물음만 세고 그때만 놓친 항목, fp가 바뀌면 새로', () => {
  const s = set0(), now = T('2026-12-13T09:00'), m0 = C.subModel(qA, 0, '규칙형');
  assert.equal(C.checkTally(qA, '규칙형', {}, {}), null);
  const one = {[m0.rel[0].id]: true}, ck = C.checkTally(qA, '규칙형', one, {0: true});
  assert.equal(ck.got, 1); assert.equal(ck.need, m0.req); assert.equal(ck.missed.length, m0.rel.length - 1);
  let r = pick(null, {min: 10}, now, s); assert.deepEqual(r.miss, {}); assert.equal(r.hist[0].need, undefined);
  r = pick(r, {min: 10}, now + 1, s, {ck: {got: 1, need: 3, missed: ['가', '나']}}); assert.deepEqual(r.miss, {'가': 1, '나': 1}); assert.deepEqual([r.hist[1].got, r.hist[1].need], [1, 3]);
  r = pick(r, {min: 10}, now + 2, s, {ck: {got: 2, need: 3, missed: ['가']}}); assert.equal(r.miss['가'], 2); assert.equal(r.fp, C.fpOf(qA));
  r = pick(Object.assign({}, r, {fp: 'deadbeef'}), {min: 10}, now + 3, s, {ck: {got: 0, need: 1, missed: ['다']}}); assert.deepEqual(r.miss, {'다': 1});
});

test('오늘 반복 묶음: 마지막이 아닌 회차는 일정 그대로, 마지막 회차에서 고른 시간', () => {
  const s = set0(), now = T('2026-12-13T09:00');
  const day = {reps: 4, step: -1, iv: 4, due: '2026-12-13', dueAt: T('2026-12-13T04:00'), r3: [{d: '2026-12-01', p: 4320}]};
  let d = C.applyRound(day, {q: qA, now, set: s, ck: null, drill: 1});
  assert.deepEqual([d.reps, d.step, d.iv, d.due, d.dueAt, d.nd, d.rd.at(-1)], [4, -1, 4, '2026-12-13', T('2026-12-13T04:00'), 2, {d: '2026-12-13', p: null}]);
  assert.equal(d.hist.at(-1).drill, 1); assert.equal(d.hist.at(-1).p, undefined);
  d = pick(d, {day: 3}, now + 3600e3, s, {drill: 2}); assert.deepEqual([d.reps, d.iv, d.due, d.hist.at(-1).drill], [5, 3, '2026-12-16', 2]);
  assert.deepEqual([d.nd, d.rd.at(-1).p], [2, 4320]); // 같은 날 마지막 회차에서 고른 시간이 그날 첫 시간
  const n = C.applyRound(null, {q: qA, now, set: s, ck: null, drill: 1});
  assert.ok(C.isNewRec(n)); assert.deepEqual(C.daysOf(n), {rd: [{d: '2026-12-13', p: null}], nd: 1, ld: '2026-12-13'}); assert.equal(C.roundNow(n, '2026-12-13'), 1);
});

test('세 묶음·시간 글·헷갈렸던 문항(마지막 공부한 날 처음 고른 시간)', () => {
  assert.deepEqual([10, 240, 1439, 1440, 2879, 2880, 4320].map(C.bucketOf), ['now', 'now', 'now', 'tmr', 'tmr', 'later', 'later']);
  assert.deepEqual([10, 30, 60, 90, 240, 1440, 4320, 7200, 10080, 20160].map(C.pickLabel), ['10분', '30분', '1시간', '1.5시간', '4시간', '1일', '3일', '5일', '1주', '2주']);
  assert.deepEqual([C.pOf({v: 'x'}), C.pOf({v: 'o'}), C.pOf({p: 30}), C.pOf({d: '2026-12-13'}), C.pOf(null)], [10, 4320, 30, null, null]);
  const rec = {hist: [{d: '2026-12-13', p: 4320}, {d: '2026-12-16', p: 10}, {d: '2026-12-16', p: 1440}, {d: '2026-12-16', drill: 1}]};
  assert.equal(C.dayFirstPick(rec), 10); assert.equal(C.dayFirstPick({hist: [{d: '2026-12-13', drill: 1}]}), null);
});

test('필요한 수(req): alt_n과 min(n, 항목 수)', () => {
  const c19 = Q('S-콘크리트-지콘-19-01');
  assert.ok(c19, 'S-콘크리트-지콘-19-01');
  for (const mode of ['규칙형', '지침형']) for (let si = 0; si < c19.subs.length; si++) { const m = C.subModel(c19, si, mode); assert.ok(m.req <= m.rel.length); }
  const a379 = Q('A-가설-규-379-01'), alt = C.otherMode(a379.stem_src);
  const si = a379.subs.findIndex(s => s.alt_n);
  assert.equal(C.subModel(a379, si, alt).req, Math.min(a379.subs[si].alt_n, C.subModel(a379, si, alt).rel.length));
  // 모든 문항·형: 빈 정답·빈 물음이 없다
  let n = 0;
  for (const q of QS) for (const mode of (q.kind === '공통' ? ['규칙형', '지침형'] : [null])) {
    for (let si = 0; si < q.subs.length; si++) { const m = C.subModel(q, si, mode); assert.ok(m.rel.length > 0 && m.req > 0, q.no + ' ' + si); n++; }
    const all = {}; for (let si = 0; si < q.subs.length; si++) for (const it of C.subModel(q, si, mode).rel) all[it.id] = true;
    const ckAll = Object.fromEntries(q.subs.map((_, si) => [si, true])), ta = C.checkTally(q, mode, all, ckAll);
    assert.equal(ta.got, ta.need, q.no); assert.equal(C.checkTally(q, mode, {}, ckAll).got, 0); assert.equal(C.checkTally(q, mode, all, {}), null);
  }
  assert.ok(n >= 524);
  assert.equal(QS.length, bank.chapters.reduce((a, c) => a + c.questions.length, 0)); assert.ok(QS.length >= 270);
});

test('오늘 할 것: 분·시간 단위 → 날 단위 → 새 문항, 하루 새 문항 수, 쉬기, 앞당기기', () => {
  const s = set0({newPerDay: 3}), now = T('2026-12-13T09:00'), qs = QS.slice(0, 12);
  const k = i => qs[i].key, recs = {};
  recs[k(0)] = {reps: 1, step: 0, dueAt: now - 1, due: '2026-12-13', r3: [{d: '2026-12-13', v: 'x'}]};
  recs[k(1)] = {reps: 4, step: -1, iv: 3, due: '2026-12-12'};
  recs[k(2)] = {reps: 4, step: -1, iv: 3, due: '2026-12-13'};
  recs[k(3)] = {reps: 1, step: 1, dueAt: now + 15 * 6e4, due: '2026-12-13', r3: [{d: '2026-12-13', v: 'o'}]};
  recs[k(4)] = {reps: 4, step: -1, iv: 3, due: '2026-12-10', pause: true};
  recs[k(5)] = {reps: 1, step: 2, dueAt: now + 3 * 3600e3, due: '2026-12-13'};
  const t = C.buildToday(qs, recs, s, now, null);
  assert.deepEqual(t.stepDue.map(q => q.key), [k(0)]);
  assert.deepEqual(t.dayDue.map(q => q.key), [k(1), k(2)]);
  assert.equal(t.newToday, 2); assert.equal(t.news.length, 1);
  assert.deepEqual(t.ahead.map(q => q.key), [k(3)]);
  assert.equal(t.nextAt, now + 15 * 6e4);
  assert.equal(C.pickNext(t).key, k(0));
  const dr = {day: '2026-12-13', keys: [k(1)], rounds: 3, round: 1, done: [], gapMin: 60, nextAt: now};
  assert.deepEqual(C.buildToday(qs, recs, s, now, dr).dayDue.map(q => q.key), [k(2)]);
  assert.deepEqual(C.buildToday(qs, recs, s, now, Object.assign({}, dr, {day: '2026-12-12'})).dayDue.length, 2);
});

test('막판 회독: 시험 30일 전부터 안 푼 문항을 남은 날에 나눠 더함', () => {
  const s = set0({newPerDay: 0}), now = T('2027-05-26T09:00');  // 남은 10일
  const t = C.buildToday(QS, {}, s, now, null);
  assert.ok(t.finalOn); assert.equal(t.finalN, Math.ceil(QS.length / 10)); // 문항 수 ÷ 남은 10일(올림)
  assert.equal(t.dayDue[0].order, 1);
});

test('오늘 반복 묶음 문서: 회차와 끝', () => {
  let d = {day: '2026-12-13', keys: ['a', 'b'], rounds: 2, gapMin: 60, round: 1, done: [], nextAt: 0};
  d = C.drillAfter(d, 'a', 1000); assert.deepEqual(d.done, ['a']); assert.equal(C.drillNextKey(d), 'b');
  d = C.drillAfter(d, 'b', 2000); assert.deepEqual([d.round, d.done.length, d.nextAt], [2, 0, 2000 + 3600e3]);
  d = C.drillAfter(d, 'a', 3000); d = C.drillAfter(d, 'b', 4000); assert.equal(d, null);
});

test('밀린 복습 나누기', () => {
  const s = set0(), now = T('2026-12-13T09:00'), qs = QS.slice(0, 7), recs = {};
  qs.forEach((q, i) => { recs[q.key] = {reps: 2, step: -1, iv: 3, due: '2026-12-0' + (i + 1)}; });
  const out = C.spreadOverdue(qs, recs, s, now, 3);
  assert.equal(out.length, 7);
  // 고르게 나눔: 7개를 3일에 3·2·2개
  assert.deepEqual(out.map(x => x.due), ['2026-12-13', '2026-12-13', '2026-12-13', '2026-12-14', '2026-12-14', '2026-12-15', '2026-12-15']);
});

test('타이핑 답안 자동 표시·AI segs·손 고치기', () => {
  assert.equal(C.stripWord('굴착면의'), '굴착면'); assert.equal(C.stripWord('(터널굴착),'), '터널굴착');
  const text = '타워크레인을 설치 3m 이상 굴착';
  const m = C.autoMarks(text, ['타워크레인 설치·조립·해체', '굴착면 높이 2m 이상']);
  assert.deepEqual(m.map(x => text.slice(x[0], x[1]) + ':' + x[2]), ['타워크레인을:o', '설치:o', '3m:x', '이상:o', '굴착:o']);
  const segs = [{t: '타워크레인을 설치 ', s: 'ok'}, {t: '3m', s: 'wrong'}, {t: ' 이상 굴착', s: 'extra'}];
  const ms = C.marksFromSegs(text, segs, {0: 'q'});
  assert.deepEqual(ms.map(x => text.slice(x[0], x[1]) + ':' + x[2]), ['타워크레인을:q', '설치:o', '3m:x']);
  assert.equal(C.marksFromSegs(text, [{t: '다른 글', s: 'ok'}]), null);
  assert.equal(C.cycleMark(''), 'x'); assert.equal(C.cycleMark('o'), 'x'); assert.equal(C.cycleMark('x'), 'q'); assert.equal(C.cycleMark('q'), '');
});

test('내 답안 문서: 물음마다 10개, 20만 바이트', () => {
  let doc = null;
  for (let i = 0; i < 15; i++) doc = C.addAnswers(doc, [{si: 0, at: i, text: 'a' + i, marks: []}, {si: 1, at: i, text: 'b' + i, marks: i % 2 ? [[0, 2, 'x']] : []}], 'k', 'S-k');
  assert.equal(doc.list.filter(a => a.si === 0).length, 10); assert.equal(doc.list[0].text, 'a5');
  assert.equal(C.lastAnswers(doc)[1].text, 'b14'); assert.equal(C.hasWrong(doc), false);
  doc = C.addAnswers(doc, [{si: 1, at: 99, text: 'zz', marks: [[0, 2, 'x']]}], 'k', 'S-k'); assert.equal(C.hasWrong(doc), true);
  const big = C.addAnswers(null, Array.from({length: 30}, (_, i) => ({si: i, at: i, text: '가'.repeat(9000), marks: []})), 'k', 'S-k');
  assert.ok(new TextEncoder().encode(JSON.stringify(big)).length <= 200000);
});

test('제미나이 검수 반영: 핵심어 칸·고를 수·표시 값·답안 시각·밀린 복습 나누기', () => {
  // basic.json의 key(핵심어)는 kword로, key는 기록 번호
  assert.equal(qA.key, '공통-규-38-01');
  assert.ok(qA.kword.startsWith('타워크레인'));
  assert.ok(QS.every(q => q.kword !== q.key));
  // 핵심어는 물음마다(여러 물음 151문항 모두 나뉨), 공통 문항은 다른 형 조각을 뺌
  for (const q of QS.filter(x => x.subs.length > 1)) q.subs.forEach((_, si) => { const k = C.kwordOf(q, si, null); assert.ok(k && !/물음\s*\d/.test(k), q.no + ' 물음' + (si + 1)); });
  const qb = Q('A-공통-규-별4-01');
  assert.equal(C.kwordOf(qb, 1, null), '굴러 떨어짐·지반 붕괴 방지를 위한 지형 및 지반 상태');
  const qc = Q('A-가설-규-63-01');
  assert.ok(C.kwordOf(qc, 1, '규칙형').includes('[규]') && !C.kwordOf(qc, 1, '규칙형').includes('[지]'));
  assert.ok(C.kwordOf(qc, 1, '지침형').includes('[지]') && !C.kwordOf(qc, 1, '지침형').includes('[규]'));
  assert.equal(C.kwordOf(qA, 0, null), qA.kword);
  // 'N가지만 쓰면 됨'은 항목보다 적게 써도 될 때만
  const q4 = {no: 'X-a-b-1-01', subs: [{q: '물음', answer: [{t: 'a'}, {t: 'b'}, {t: 'c'}, {t: 'd'}], n: 5}]};
  let m = C.subModel(q4, 0, null); assert.equal(m.req, 4); assert.equal(m.n, 0);
  const q3 = {no: 'X-a-b-1-02', subs: [{q: '물음', answer: [{t: 'a'}, {t: 'b'}, {t: 'c'}], extra: [{t: 'e'}], n: 3}]};
  m = C.subModel(q3, 0, null); assert.equal(m.req, 3); assert.equal(m.n, 3);
  // 낱말 표시 값은 o·x·q만
  assert.equal(C.markAt([[0, 2, '"><b>']], 0), ''); assert.equal(C.markAt([[0, 2, 'x']], 0), 'x');
  // 답안 문서에도 at(가장 늦은 답안 시각)
  assert.equal(C.addAnswers({list: [], at: 5}, [{si: 0, text: 't', at: 100}], 'k', 'S-k').at, 100);
  // 밀린 복습: 9개를 4일에 고르게, 시험일 전날을 넘지 않게
  const now = T('2026-12-13T09:00'), L9 = QS.slice(0, 9), recs = {};
  for (const q of L9) recs[q.key] = {key: q.key, reps: 1, step: -1, iv: 3, due: '2026-12-01', dueAt: T('2026-12-01T04:00')};
  const days = L => new Set(L.map(x => x.due));
  let out = C.spreadOverdue(L9, recs, set0(), now, 4);
  assert.equal(out.length, 9); assert.deepEqual([...days(out)].sort(), ['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16']);
  const sx = set0({examDate: '2026-12-16'});
  assert.equal(C.spreadDays(sx, now, 10), 3);
  out = C.spreadOverdue(L9, recs, sx, now, 10);
  assert.ok(out.every(x => x.due <= '2026-12-15')); assert.equal(days(out).size, 3);
  assert.equal(C.spreadDays(set0({examDate: '2026-12-01'}), now, 5), 1);
});

test('두문자 물음마다(물음 표시)·공통 문항 형·힌트 고치기 자리', () => {
  const q1 = Q('A-공통-규-별4-02');
  assert.deepEqual(q1.subs.map((_, i) => C.mnemOf(q1, i, null)), ['굴착 조사 형균매지', '계획 방인매연흙지', '']); // 물음3은 두문자 없음(문항 파일 개정본_202612162334부터 별4-01은 물음2에도 두문자가 있음)
  const q2 = Q('A-공통-규-별4-04'); // 여러 물음에 함께 쓰는 조각(물음1·2)
  assert.deepEqual(q2.subs.map((_, i) => C.mnemOf(q2, i, null)), ['추낙전협붕', '추낙전협붕 / 하역운반기계는 + 운행경로·작업방법']);
  const q3 = Q('S-흙막이-지굴-23-01'); // 표시 하나가 다음 표시까지 여러 조각
  assert.equal(C.mnemOf(q3, 0, null), '조사 기지구 / 크높하');
  const q4 = Q('A-가설-규-23-01'); // 공통 문항: 다른 형 조각 빼기
  assert.equal(C.mnemOf(q4, 0, '규칙형'), '공통 견(외력)경안계(30도·7m) / [규] 15도 미끄럼·수직갱 15m→10m');
  assert.equal(C.mnemOf(q4, 0, '지침형'), '공통 견(외력)경안계(30도·7m) / [지] 정폭목지발장못');
  // 여러 물음 + 두문자 문항 모두: 표시가 새어 나오지 않고, 표시의 물음 번호가 물음 수 안, 한 물음 이상은 두문자가 있음
  const multi = QS.filter(q => q.mnem && q.subs.length > 1);
  assert.ok(multi.length >= 85); // 270문항 판 85, 273문항 판 88
  for (const q of multi) {
    for (const md of C.isCommon(q) ? ['규칙형', '지침형'] : [null]) {
      const parts = q.subs.map((_, i) => C.mnemOf(q, i, md));
      assert.ok(parts.every(p => !/(^|\/\s)물음\s*\d/.test(p)) && parts.some(Boolean), q.no + ' ' + md);
    }
    for (const m of q.mnem.matchAll(/(?:^|\s\/\s)물음(\d+(?:·\d+)*)/g)) assert.ok(m[1].split('·').every(n => +n >= 1 && +n <= q.subs.length), q.no);
  }
  // 물음 표시가 없는 옛 문항 파일이면 문항 전체를 그대로
  const old = Object.assign({}, q1, {mnem: '타워 종순도인지 / 차량계 종운작'});
  assert.equal(C.mnemOf(old, 1, null), '타워 종순도인지 / 차량계 종운작');
  // 물음 하나짜리는 그대로
  assert.equal(C.mnemOf(qA, 0, null), qA.mnem);
  // 고친 힌트 자리: 물음마다, 공통 문항은 형마다
  assert.equal(C.hintKey(q1, 2, null), '2');
  assert.equal(C.hintKey(q4, 0, '지침형'), '0:지침형');
  assert.notEqual(C.hintKey(q4, 0, '규칙형'), C.hintKey(q4, 0, '지침형'));
});

test('회독 진도: 회독마다(1~10) 수·묶음, 최근 7일 속도, 10회독 끝 예상, 필요한 하루 문항 수, 오늘 푼 문항', () => {
  const set = set0({examDate: '2027-01-30'}), now = T('2026-12-13T10:00');
  const qs = [{key: 'a'}, {key: 'b'}, {key: 'c'}, {key: 'd'}];
  const recs = {
    a: {r3: [{d: '2026-12-01', p: 10}, {d: '2026-12-08', p: 1440}, {d: '2026-12-12', p: 4320}], hist: [{d: '2026-12-12', p: 4320}]},
    b: {r3: [{d: '2026-12-10', p: 60}, {d: '2026-12-13', p: 2880}], hist: [{d: '2026-12-10', p: 60}, {d: '2026-12-13', p: 2880}]},
    c: {r3: [{d: '2026-12-13', p: 10}], hist: [{d: '2026-12-13', p: 10}, {d: '2026-12-13', p: 30}]},
  };
  const P = C.progressOf(qs, recs, set, now), z = {n: 0, now: 0, tmr: 0, later: 0, etc: 0};
  assert.equal(P.rows.length, C.ROUNDS);
  assert.deepEqual(P.rows.slice(0, 4), [{n: 3, now: 3, tmr: 0, later: 0, etc: 0}, {n: 2, now: 0, tmr: 1, later: 1, etc: 0}, {n: 1, now: 0, tmr: 0, later: 1, etc: 0}, z]);
  assert.equal(P.left, 34); // 4문항 × 10 − 채운 6칸
  assert.equal(P.week, 5); // 12-07~12-13에 채운 칸(12-01은 밖)
  assert.equal(P.days, 3); // 공부한 날 12-10·12-12·12-13
  assert.equal(P.today, 2); // 오늘(12-13) 공부한 문항 b·c
  assert.equal(P.examLeft, 48);
  assert.equal(P.need, 1); // 34칸 ÷ 48일 → 올림 1
  assert.equal(P.finish, '2027-01-30'); // 34 ÷ (5/7) = 47.6 → 48일 뒤
  const full = {rd: Array.from({length: 10}, (_, i) => ({d: C.addDays('2026-12-01', i), p: 4320})), nd: 12, ld: '2026-12-12', hist: []};
  const done = C.progressOf([{key: 'a'}], {a: full}, set, now);
  assert.equal(done.left, 0); assert.equal(done.finish, ''); assert.equal(done.need, 0); assert.equal(done.rows[9].n, 1);
  const idle = C.progressOf(qs, {a: {r3: [{d: '2026-11-01', p: 10}], hist: [{d: '2026-11-01', p: 10}]}}, set, now);
  assert.equal(idle.rate, 0); assert.equal(idle.finish, ''); assert.equal(idle.need, Math.ceil(39 / 48)); assert.equal(idle.today, 0);
  const drillOnly = C.progressOf([{key: 'e'}], {e: {hist: [{d: '2026-12-13', drill: 1}]}}, set, now);
  assert.deepEqual([drillOnly.rows[0], drillOnly.today], [{n: 1, now: 0, tmr: 0, later: 0, etc: 1}, 1]); // 반복 묶음 회차만 한 날도 공부한 날
});

test('회독 수: 공부한 날로 하루 한 번만, 옛 기록은 r3·hist를 합쳐 이어 셈, 10회독 넘어도 셈', () => {
  const s = set0(), day = i => T(C.addDays('2026-12-13', i) + 'T09:00');
  // 옛 기록: r3(처음 3일, ○△× 시절 v 포함) + hist(최근만). 같은 날은 하나, 반복 묶음 회차만 한 날도 셈
  const old = {reps: 5, r3: [{d: '2026-12-01', v: 'x'}, {d: '2026-12-03', p: 1440}], hist: [{d: '2026-12-03', p: 1440}, {d: '2026-12-05', drill: 1}, {d: '2026-12-05', p: 60}, {d: '2026-12-07', p: 10}, {d: '2026-12-07', p: 4320}]};
  assert.deepEqual(C.daysOf(old), {rd: [{d: '2026-12-01', p: 10}, {d: '2026-12-03', p: 1440}, {d: '2026-12-05', p: 60}, {d: '2026-12-07', p: 10}], nd: 4, ld: '2026-12-07'});
  assert.equal(C.roundNow(old, '2026-12-07'), 4); assert.equal(C.roundNow(old, '2026-12-08'), 5); assert.equal(C.roundNow(null, '2026-12-08'), 1);
  let r = pick(old, {min: 10}, T('2026-12-08T09:00'), s);
  assert.deepEqual([r.nd, r.ld, r.rd.length, r.rd.at(-1), r.r3], [5, '2026-12-08', 5, {d: '2026-12-08', p: 10}, undefined]);
  r = pick(r, {min: 60}, T('2026-12-08T12:00'), s); assert.deepEqual([r.nd, r.rd.length], [5, 5]); // 같은 날 다시 → 그대로
  r = pick(r, {day: 1}, T('2026-12-09T03:30'), s); assert.equal(r.nd, 5); // 새벽 4시 전은 전날
  // 날마다 한 번씩 12일 → rd는 10칸에서 멈추고 회독 수는 계속
  let q = null;
  for (let i = 0; i < 12; i++) { q = pick(q, {day: 1}, day(i), s); q = pick(q, {min: 10}, day(i) + 3600e3, s); }
  assert.deepEqual([q.nd, q.rd.length, q.ld, C.roundNow(q, C.addDays('2026-12-13', 11)), C.roundNow(q, C.addDays('2026-12-13', 12))], [12, 10, '2026-12-24', 12, 13]);
  // '이전'으로 다시 고르기처럼 고르기 전 기록에서 다시 계산하면 두 번 세지 않음
  const r0 = pick(null, {day: 1}, day(0), s), a = pick(r0, {day: 3}, day(1), s), b = pick(r0, {day: 5}, day(1) + 60e3, s);
  assert.deepEqual([a.nd, b.nd, b.rd.at(-1).p], [2, 2, 7200]);
  // 옛 판 기기가 rd를 모르고 쓴 날은 hist에서 이어 셈
  const stale = Object.assign({}, a, {hist: [...a.hist, {d: C.addDays('2026-12-13', 3), p: 1440}]});
  assert.deepEqual([C.daysOf(stale).nd, C.daysOf(stale).ld, C.daysOf(stale).rd.at(-1)], [3, '2026-12-16', {d: '2026-12-16', p: 1440}]);
  assert.ok(C.studiedOn(a, '2026-12-14') && !C.studiedOn(a, '2026-12-15'));
});

test('빈칸 지문 채우기(제미나이에게 보낼 글): 모든 빈칸이 정답으로', () => {
  const B = QS.filter(q => q.qtype === '단답형(빈칸)');
  assert.ok(B.length >= 50);
  for (const q of B) {
    const f = C.fillPassage(q), n = q.passage.join('').match(/\(\s*[ㄱ-ㅎ]\s*\)/g).length;
    assert.equal(f.length, q.passage.length);
    assert.ok(!/\(\s*[ㄱ-ㅎ]\s*\)/.test(f.join('\n')), q.no + ' ' + f.join(' | '));
    assert.ok(n >= 1);
  }
  assert.deepEqual(C.fillPassage({passage: ['가 ( ㄱ ) 나 ( ㄴ )'], subs: [{answer: [{t: 'ㄱ: 1.5'}, {t: 'ㄴ : 미터'}]}]}), ['가 1.5 나 미터']);
  assert.deepEqual(C.fillPassage(QS.find(q => !q.passage)), []);
});

test('제미나이에게 묻기(2027-01-02): N가지만 쓰면 되는 물음도 모범답안 전체를 설명해 달라고 함', async () => {
  let some = 0, every = 0;
  for (const q of QS) for (let si = 0; si < q.subs.length; si++) for (const md of C.isCommon(q) ? ['규칙형', '지침형'] : [null]) {
    const m = C.subModel(q, si, md), a = C.askAllText(m), d = C.drawAllText(m), R = m.rel.length;
    if (!m.n) { every++; assert.equal(a + d, '', q.no); continue; }
    some++;
    assert.ok(R > m.req, q.no);
    assert.ok(a.startsWith(`\n시험에서는 모범답안 ${R}개 항목 중 ${m.req}가지만 쓰면 돼. `) && a.includes(`${R}개 항목을 하나도 빠뜨리지 말고 모두 설명해 줘.`) && a.endsWith(`외우기 쉬운 ${m.req}가지를 골라 이유와 함께 추천해 줘.`), q.no + a);
    assert.equal(d, `\n- 모범답안 ${R}개 항목을 묶음별로 나눠 빠짐없이 모두 넣어 줘.`);
  }
  assert.ok(some >= 10 && every > some, some + '/' + every);
});

test('골라 보기 N회독 남은 문항: 자동 회독 = 가장 적은 회독 + 1, 회독 적은 것 → 오래 안 본 것 → 회독 순서', () => {
  const qs = [{key: 'a', order: 3}, {key: 'b', order: 1}, {key: 'c', order: 2}, {key: 'd', order: 5}, {key: 'e', order: 4}];
  const day = (...ds) => ({rd: ds.map(d => ({d, p: 1440})), nd: ds.length, ld: ds.at(-1)});
  const recs = {a: day('2026-12-10'), c: day('2026-12-12'), d: day('2026-12-08', '2026-12-11'), e: day('2026-12-09')}; // b는 아직 안 봄
  assert.equal(C.roundAuto(qs, recs), 1);
  assert.deepEqual(C.roundLeft(qs, recs, 1).map(q => q.key), ['b']);
  assert.deepEqual(C.roundLeft(qs, recs, 2).map(q => q.key), ['b', 'e', 'a', 'c']); // 1회독 문항은 마지막으로 본 날이 오래된 것부터
  assert.deepEqual(C.roundLeft(qs, recs, 3).map(q => q.key), ['b', 'e', 'a', 'c', 'd']);
  const same = Object.assign({}, recs, {b: day('2026-12-10')}); // 같은 날 본 a·b는 회독 순서(b 1 → a 3)
  assert.equal(C.roundAuto(qs, same), 2);
  assert.deepEqual(C.roundLeft(qs, same, 2).map(q => q.key), ['e', 'b', 'a', 'c']);
  const old = {a: {hist: [{d: '2026-12-01', p: 10}, {d: '2026-12-03', p: 10}]}}; // 옛 기록(rd 없음)도 날 수로
  assert.deepEqual(C.roundLeft([{key: 'a', order: 1}], old, 3).map(q => q.key), ['a']);
  assert.deepEqual(C.roundLeft([{key: 'a', order: 1}], old, 2), []);
  const ten = {a: {rd: Array.from({length: 10}, (_, i) => ({d: C.addDays('2026-12-01', i), p: 1440})), nd: 11, ld: '2026-12-20'}};
  assert.equal(C.roundAuto([{key: 'a'}], ten), 10); // 10회독을 넘겨도 10까지
  assert.deepEqual(C.roundLeft([{key: 'a'}], ten, 10), []);
  assert.equal(C.roundAuto([], {}), 1);
});

test('AI 채점: 기본 모델 하루 한도면 보조 모델로, 그날은 기본 모델을 건너뜀', async () => {
  const {gradeAiAuto, gradeAi, ptDay} = await import('../src/ai.js');
  const mem = {}, store = {getItem: k => mem[k] ?? null, setItem: (k, v) => { mem[k] = v; }};
  const calls = [];
  const mk = (fail) => async ({model}) => { calls.push(model); const f = fail[model]; if (f) throw f; return {ok: model}; };
  // 1) 기본 모델이 되면 그대로
  let r = await gradeAiAuto({key: 'k', model: 'A', fallback: 'B', prompt: 'p', store, call: mk({})});
  assert.deepEqual([r.used, r.fell, calls.join()], ['A', false, 'A']);
  // 2) 분당 한도(429, PerDay 아님): 이번만 B, 건너뛰기 기록 없음
  calls.length = 0; r = await gradeAiAuto({key: 'k', model: 'A', fallback: 'B', prompt: 'p', store, call: mk({A: {code: 'rate', daily: false}})});
  assert.deepEqual([r.used, r.fell, calls.join(), mem['jd.aiSkip']], ['B', true, 'A,B', undefined]);
  // 3) 하루 한도: B로 채점하고 오늘(태평양 날짜)은 A를 건너뜀
  calls.length = 0; r = await gradeAiAuto({key: 'k', model: 'A', fallback: 'B', prompt: 'p', store, call: mk({A: {code: 'rate', daily: true}})});
  assert.deepEqual([r.used, calls.join(), JSON.parse(mem['jd.aiSkip'])], ['B', 'A,B', {model: 'A', day: ptDay()}]);
  calls.length = 0; r = await gradeAiAuto({key: 'k', model: 'A', fallback: 'B', prompt: 'p', store, call: mk({})});
  assert.deepEqual([r.used, r.fell, calls.join()], ['B', true, 'B']);
  // 4) 날짜가 바뀌면 다시 A
  mem['jd.aiSkip'] = JSON.stringify({model: 'A', day: '2000-01-01'});
  calls.length = 0; r = await gradeAiAuto({key: 'k', model: 'A', fallback: 'B', prompt: 'p', store, call: mk({})});
  assert.equal(calls.join(), 'A');
  // 5) 보조 모델이 비었거나, 잔액 없음(402)·키 오류는 넘어가지 않음
  await assert.rejects(gradeAiAuto({key: 'k', model: 'A', fallback: '', prompt: 'p', store: {getItem: () => null, setItem() {}}, call: mk({A: {code: 'rate', daily: true}})}), e => e.code === 'rate');
  await assert.rejects(gradeAiAuto({key: 'k', model: 'A', fallback: 'B', prompt: 'p', store, call: mk({A: {code: 'pay'}})}), e => e.code === 'pay');
  // 6) 실제 호출: 429 응답 본문의 PerDay로 하루 한도를 가림, 402는 pay
  Object.defineProperty(globalThis, 'navigator', {value: {onLine: true}, configurable: true});
  const of = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response('{"error":{"code":429,"details":[{"violations":[{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}]}]}}', {status: 429});
    await assert.rejects(gradeAi({key: 'k', model: 'gemini-3.8-flash', prompt: 'p'}), e => e.code === 'rate' && e.daily === true);
    globalThis.fetch = async () => new Response('{"error":{"code":429,"details":[{"violations":[{"quotaId":"GenerateRequestsPerMinutePerProjectPerModel-FreeTier"}]}]}}', {status: 429});
    await assert.rejects(gradeAi({key: 'k', model: 'gemini-3.8-flash', prompt: 'p'}), e => e.code === 'rate' && e.daily === false);
    globalThis.fetch = async () => new Response('{}', {status: 402});
    await assert.rejects(gradeAi({key: 'k', model: 'gemini-3.8-flash', prompt: 'p'}), e => e.code === 'pay');
    let body = null; globalThis.fetch = async (u, o) => { body = JSON.parse(o.body); return new Response(JSON.stringify({candidates: [{content: {parts: [{text: '{"items":[]}'}]}}]}), {status: 200}); };
    await gradeAi({key: 'k', model: 'gemini-3.5-flash-lite', prompt: 'p'});
    assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, 'low');
  } finally { globalThis.fetch = of; }
  // 설정: 빈칸은 끔, 없으면 Flash-Lite
  assert.equal(C.normSettings({}).aiFallback, 'gemini-3.5-flash-lite');
  assert.equal(C.normSettings({aiFallback: ' '}).aiFallback, '');
});

test('골라 보기 이어 풀기: 오늘 이미 본 문항은 맨 뒤로, 먼저 본 것부터', () => {
  const td = '2026-12-14', yd = '2026-12-13';
  const recs = {
    a: {hist: [{d: yd, p: 1440}, {d: td, p: 10}], at: 3000},
    b: {hist: [{d: yd, p: 1440}], at: 500},
    c: {hist: [{d: td, p: 10}], at: 1000},
  };
  assert.deepEqual(C.resumeOrder(['a', 'b', 'c', 'd'], recs, td), {keys: ['b', 'd', 'c', 'a'], moved: 2, passed: 0});
  assert.deepEqual(C.resumeOrder(['b', 'd'], recs, td), {keys: ['b', 'd'], moved: 0, passed: 0});
  assert.deepEqual(C.resumeOrder(['a', 'c'], recs, td), {keys: ['c', 'a'], moved: 2, passed: 0}); // 모두 오늘 본 묶음(오늘 본 문항): 먼저 본 것부터
});

test('메모 보기: 글머리표·문단 나누기, 그림 크기 줄이기', () => {
  assert.deepEqual(C.memoBlocks('첫 줄\n둘째 줄\n- 가지 하나\n• 가지 둘\n\n  들여 쓴 줄  \n-5℃ 이하\n* 별표'), [
    {p: '첫 줄\n둘째 줄'}, {ul: ['가지 하나', '가지 둘']}, {p: '  들여 쓴 줄\n-5℃ 이하'}, {ul: ['별표']}]);
  assert.deepEqual(C.memoBlocks(''), []);
  assert.deepEqual(C.memoBlocks('\r\n\r\n·  가운뎃점\r\n'), [{ul: ['가운뎃점']}]);
  assert.deepEqual(C.fitSize(4000, 3000, 2000), {w: 2000, h: 1500});
  assert.deepEqual(C.fitSize(1080, 2340, 2000), {w: 923, h: 2000});
  assert.deepEqual(C.fitSize(800, 600, 2000), {w: 800, h: 600}); // 작은 그림은 키우지 않음
});

test('외우는 법 팁과 내 메모를 물음별로', () => {
  const q2 = {tip: 'A "가" / B "나"', tipq: ['A "가"', ''], subs: [{}, {}]};
  assert.equal(C.tipOf(q2, 0), 'A "가"');
  assert.equal(C.tipOf(q2, 1), '');
  assert.equal(C.tipOf({tip: '전체', subs: [{}, {}]}, 1), '전체'); // 옛 문항 파일
  assert.equal(C.tipOf({tip: '하나', tipq: ['x'], subs: [{}]}, 0), '하나'); // 물음 하나는 그대로
  const old = {kw: ['가'], memo: '예전 메모', side: 'q', pics: [{id: 'p1'}], items: {'항목': '항목 메모'}};
  assert.deepEqual(C.noteSub(old, 0), {kw: ['가'], memo: '예전 메모', side: 'q', pics: [{id: 'p1'}]}); // 예전 메모 = 물음 1
  assert.deepEqual(C.noteSub(old, 1), {kw: [], memo: '', side: 'a', pics: []});
  assert.deepEqual(C.noteSub(undefined, 2), {kw: [], memo: '', side: 'a', pics: []});
  const n = C.withSub(old, 2, {kw: [], memo: '물음 3', side: 'a', pics: [{id: 'p2', w: 1, h: 1}]});
  assert.equal(n.memo, '예전 메모'); assert.equal(n.items['항목'], '항목 메모'); // 다른 칸은 그대로
  assert.equal(C.noteSub(n, 2).memo, '물음 3'); assert.equal(old.subs, undefined); // 원본은 안 바뀜
  assert.deepEqual(C.noteSubsWith(n, 3), [0, 2]);
  assert.deepEqual(C.notePics(n).map(p => p.id), ['p1', 'p2']);
  const n1 = C.withSub(n, 0, {kw: [], memo: '', side: 'a', pics: []});
  assert.deepEqual(C.noteSubsWith(n1, 3), [2]);
  assert.equal(C.noteAny(n1), true);
  assert.equal(C.noteAny({subs: {1: {memo: '  '}}}), false);
  assert.equal(C.noteAny({subs: {1: {memo: '있음'}}}), true);
  assert.equal(C.noteAny({hints: {'0': {m: 'x'}}}), true);
});

test('공통 문항: 지침형이면 공통 항목도 지침 원문 문구, 다른 쪽 문구는 비교, 수치 다름, 항목 메모 열쇠는 그대로', () => {
  const q = Q('A-가설-규-24-01'), a = q.subs[0].common[4]; // 발판과 벽 사이 15cm(규) · 벽면과의 이격거리 20cm(지)
  assert.ok(a.tj && a.numd);
  const r = C.subModel(q, 0, '규칙형'), j = C.subModel(q, 0, '지침형');
  const ri = r.groups[0].items[4], ji = j.groups[0].items[4];
  assert.equal(ri.t, a.t); assert.equal(ri.ol, '지침'); assert.equal(ri.o, a.tj);
  assert.equal(ji.t, a.tj); assert.equal(ji.ol, '규칙'); assert.equal(ji.o, a.t);
  assert.ok(ri.numd && ji.numd); assert.equal(ri.id, ji.id); assert.equal(C.imKey(ri), C.imKey(ji)); assert.equal(C.imKey(ji), a.t.slice(0, 40));
  assert.ok(j.rel.some(it => it.t.startsWith('(목재사다리) 벽면과의 이격거리는 20센티미터'))); // 체크·첫 글자·AI 채점 항목
  assert.ok(!r.rel.some(it => it.t.startsWith('(목재사다리) 벽면과의 이격거리는')));
  assert.ok(!a.n && ri.n === '' && ji.n === ''); // 예전 '지침 표현' 메모는 tj와 겹쳐 데이터에서 뺌
  const t = C.checkTally(q, '지침형', {}, {0: true}); assert.ok(t.missed.includes(a.t.slice(0, 40))); // 놓친 항목 열쇠도 규칙 문구
  const q2 = Q('S-거푸집-지콘-8-01'), it2 = C.subModel(q2, 0, '지침형').groups[0].items[0]; // 두 문구가 같은 항목은 그대로
  assert.equal(it2.t, q2.subs[0].common[0].t); assert.equal(it2.o, ''); assert.equal(it2.numd, false);
  let n = 0; for (const x of QS) if (C.isCommon(x)) for (const s of x.subs) for (const c of s.common || []) if (c.tj) n++;
  assert.equal(n, 61);
});

test('공통 문항 두문자·핵심어: "규칙 …"·"지침 …" 조각도 다른 형이면 뺌', () => {
  const q = Q('A-가설-규-379-01');
  assert.equal(C.mnemOf(q, 0, '규칙형'), '규칙 견울배속'); assert.equal(C.mnemOf(q, 0, '지침형'), '지침 유바배경커살(10%)');
  assert.equal(C.mnemOf(Q('S-가설-규-59-01'), 0, '지침형'), '지침 밑가벽기띠(가새 10m·45°, 벽연결 5m·5m, 기둥 1.8·1.5, 띠장 1.5·2m)'); // 2026-12-16 지침 조각을 넣음(전에는 빈 값)
  assert.equal(C.mnemOf(Q('S-가설-규-59-01'), 0, '규칙형'), '규칙 밑접교벽가');
  assert.equal(C.mnemOf(Q('S-콘크리트-지콘-17-01'), 0, '규칙형'), '공통 5 점감보양편');
  assert.equal(C.mnemOf(Q('A-가설-규-23-01'), 0, '지침형'), '공통 견(외력)경안계(30도·7m) / [지] 정폭목지발장못'); // 예전 표시는 그대로(2026-12-16 공통 두문자 형별 셋팅 값)
});

test('지도(2026-12-17): 문항 파일의 skel로 가지 나무, 가지 아래 문항, 회독 표시', () => {
  assert.equal(C.keyOfNo('S-가설-규-59-01'), '가설-규-59-01');
  assert.ok(Array.isArray(bank.skel), '시험 문항 파일에 skel이 있어야 함');
  const {N, list} = C.skelTree(bank.skel);
  assert.equal(list.length, bank.skel.length);
  const qs = list.filter(n => n.t === 'q');
  assert.equal(qs.length, QS.length);
  assert.deepEqual(new Set(qs.map(n => n.key)), new Set(QS.map(q => q.key)));
  assert.ok(qs.every(n => n.id === 'q:' + n.key && N[n.p] && N[n.p].kids.includes(n.id)));
  const all = C.branchKeys(N, list[0].id);
  assert.equal(all.length, QS.length); assert.equal(new Set(all).size, QS.length);
  for (const c of list.filter(n => n.t === 'c')) assert.deepEqual(new Set(C.branchKeys(N, c.id)), new Set(QS.filter(q => q.ch.n === c.num).map(q => q.key)), c.num + '장');
  // 기출 가지(x)는 풀 문항이 아님, 고아·겹친 가지는 빠짐
  const t = C.skelTree([{id: 'r', t: 'r'}, {id: 's', p: 'r', t: 's'}, {id: 'a', p: 's', t: 'q', no: 'S-x-1'}, {id: 'x1', p: 's', t: 'x'}, {id: 'b', p: 'r', t: 'q', no: 'A-y-2'}, {id: 'o', p: 'zz', t: 'q', no: 'B-z-3'}, {id: 's', p: 'r', t: 's'}]);
  assert.deepEqual(t.list.map(n => n.id), ['r', 's', 'q:x-1', 'x1', 'q:y-2']);
  assert.deepEqual(C.branchKeys(t.N, 'r'), ['x-1', 'y-2']);
  assert.deepEqual(C.branchKeys(t.N, 's'), ['x-1']);
  assert.equal(t.N['q:x-1'].depth, 2);
  // 회독 표시: 안 봄 = 회색, 마지막 고른 시간 = 색(하루 안 빨강·1일 주황·2일 이상 파랑)
  assert.deepEqual(C.mapMark(null), {nd: 0, b: 'none'});
  const r = (p, days) => ({reps: days.length, p, hist: days.map(d => ({d, p}))});
  assert.deepEqual(C.mapMark(r(10, ['2026-12-15'])), {nd: 1, b: 'now'});
  assert.deepEqual(C.mapMark(r(1440, ['2026-12-15', '2026-12-16'])), {nd: 2, b: 'tmr'});
  assert.deepEqual(C.mapMark(r(4320, ['2026-12-14', '2026-12-15', '2026-12-17'])), {nd: 3, b: 'later'});
});

test('빈칸 문항 문장으로 풀기(2026-12-17): 문제 글·줄 정답·자동 규칙·설정', () => {
  const B = QS.filter(C.isBlank);
  assert.equal(B.length, QS.filter(q => q.qtype === '단답형(빈칸)').length);
  assert.ok(B.length >= 60);
  for (const q of B) {
    const n = q.passage.length, st = C.stemOf(q, C.SEN), L = C.senLines(q), m = C.subModel(q, 0, C.SEN);
    assert.match(st, new RegExp((/순서/.test(st) ? n + '단계로' : n + '가지') + ' 쓰시오\\.'), q.no + ' ' + st);
    assert.doesNotMatch(st, /\(\s*\)|들어갈/, q.no);
    assert.equal(L.length, n, q.no);
    const blanks = q.passage.join('\n').match(/\(\s*[ㄱ-ㅎ]\s*\)/g) || [];
    assert.equal(L.reduce((a, x) => a + x.b.length, 0), blanks.length, q.no + ' 빈칸 수');
    for (const x of L) {
      assert.doesNotMatch(x.t, /\(\s*[ㄱ-ㅎ]\s*\)|undefined|null|^○/, q.no);
      assert.equal(x.parts.map(p => p[0]).join(''), x.t);
    }
    assert.equal(m.sen, true); assert.equal(m.req, n); assert.equal(m.rel.length, n); assert.equal(m.n, 0);
    assert.deepEqual(m.rel.map(it => it.t), C.fillPassage(q).map(t => t.replace(/^\s*○\s*/, '')), q.no);
    // 빈칸 풀기는 그대로
    assert.equal(C.stemOf(q, null), q.stem); assert.notEqual(C.subModel(q, 0, null).sen, true);
    const h = C.senHints(q); assert.equal(h.heads.length, n); assert.ok(h.words.length >= 1, q.no);
  }
  // 같은 글자 빈칸이 두 번 나오는 문항도 채움
  const q558 = Q('A-온열-규-558-01'); assert.ok(C.senLines(q558).every(x => x.b.length >= 1));
  // 순서 문항
  assert.match(C.stemOf(Q('S-제도-칙-37-02'), C.SEN), /순서를 3단계로 쓰시오\.$/);
  // 공통 문항·다른 문항은 문장 풀기가 없음
  assert.equal(C.isSen(qA, C.SEN), false); assert.equal(C.stemOf(qA, C.SEN), qA.stem);
  // 자동: 빈칸으로 다 맞힌 날(체크·AI 기록)이 오늘 전에 있으면
  const today = '2026-12-18';
  assert.equal(C.senAuto('auto', null, today), false);
  assert.equal(C.senAuto('auto', {hist: [{d: '2026-12-17', mode: '', got: 5, need: 5}]}, today), true);
  assert.equal(C.senAuto('auto', {hist: [{d: '2026-12-18', mode: '', got: 5, need: 5}]}, today), false); // 같은 날은 다음 회독부터
  assert.equal(C.senAuto('auto', {hist: [{d: '2026-12-17', mode: '', got: 4, need: 5}]}, today), false);
  assert.equal(C.senAuto('auto', {hist: [{d: '2026-12-17', mode: ''}]}, today), false); // 체크 안 한 날은 모름
  assert.equal(C.senAuto('auto', {hist: [{d: '2026-12-17', mode: '문장', got: 5, need: 5}]}, today), false);
  assert.equal(C.senAuto('sen', null, today), true);
  assert.equal(C.senAuto('blank', {hist: [{d: '2026-12-17', mode: '', got: 5, need: 5}]}, today), false);
  // 설정
  assert.equal(set0().blankMode, 'auto'); assert.equal(set0({blankMode: 'sen'}).blankMode, 'sen'); assert.equal(set0({blankMode: 'x'}).blankMode, 'auto');
  // 기록은 같은 문항 하나: 문장으로 푼 날은 hist mode '문장'
  const qb = B[0], r = C.applyPick(null, 1440, {q: qb, now: T('2026-12-18T10:00'), set: set0(), ck: C.checkTally(qb, C.SEN, {}, {0: true}), mode: C.SEN});
  assert.equal(r.hist.at(-1).mode, '문장'); assert.equal(r.hist.at(-1).need, qb.passage.length); assert.equal(r.reps, 1);
});

test('띄어쓰기만 바뀐 문항(2026-12-18): 다시 불러올 때 fp·놓친 항목·항목 메모 열쇠를 새 글로', () => {
  const cp = o => JSON.parse(JSON.stringify(o)), sq = s => s.replace(/\s+/g, '');
  const cut = t => t.replace(/^(.{1,38}?\S) (?=\S)/, '$1'); // 앞 40자 안의 띄어쓰기 하나를 뺌
  const b2 = cp(bank), N = C.flatten(b2), nq = no => N.find(q => q.no === no);
  const fit = t => cut(t) !== t && cut(t).slice(0, 40) !== t.slice(0, 40);
  const used = new Set(), pick = f => { const q = QS.find(x => !used.has(x.no) && f(x)); assert.ok(q, '문항 없음'); used.add(q.no); return q; };
  const qa = pick(q => !C.isCommon(q) && !C.isBlank(q) && q.subs.length === 1 && q.subs[0].answer?.length >= 2 && fit(q.subs[0].answer[0].t));
  const qc = pick(q => C.isCommon(q) && q.subs[0].common?.length && fit(q.subs[0].common[0].t));
  const qr = pick(q => !C.isCommon(q) && !C.isBlank(q) && q.subs[0].answer?.length >= 2);
  const qs = pick(q => !C.isCommon(q) && !C.isBlank(q) && q.subs[0].answer?.length >= 3 && fit(q.subs[0].answer[0].t));
  const qb = pick(q => C.isBlank(q) && (() => { const x = cp(q); x.passage[0] = cut(x.passage[0]); const a = C.senLines(q)[0].t, b = C.senLines(x)[0].t; return a !== b && sq(a) === sq(b) && a.slice(0, 40) !== b.slice(0, 40); })());
  // 새 파일: qa·qc 띄어쓰기만, qb 지문 줄만, qr 글자 바뀜, qs 띄어쓰기 + 항목 하나 뺌
  nq(qa.no).subs[0].answer[0].t = cut(qa.subs[0].answer[0].t);
  nq(qc.no).subs[0].common[0].t = cut(qc.subs[0].common[0].t);
  nq(qb.no).passage[0] = cut(qb.passage[0]);
  nq(qr.no).subs[0].answer[0].t += '가';
  nq(qs.no).subs[0].answer[0].t = cut(qs.subs[0].answer[0].t); nq(qs.no).subs[0].answer.pop();
  const k40 = t => t.slice(0, 40), ka = k40(qa.subs[0].answer[0].t), ka2 = k40(nq(qa.no).subs[0].answer[0].t), kc = k40(qc.subs[0].common[0].t), kc2 = k40(nq(qc.no).subs[0].common[0].t);
  const kb = k40(C.senLines(qb)[0].t), kb2 = k40(C.senLines(nq(qb.no))[0].t);
  const R0 = (q, miss, at) => ({key: q.key, no: q.no, fp: C.fpOf(q), miss, at, reps: 2, hist: []});
  const recs = {[qa.key]: R0(qa, {[ka]: 2, 다른: 1}, 100), [qc.key]: R0(qc, {[kc]: 1}, 5), [qb.key]: R0(qb, {[kb]: 1}, 7), [qr.key]: R0(qr, {[k40(qr.subs[0].answer[0].t)]: 1}, 9), [qs.key]: R0(qs, {}, 3)};
  const notes = {[qa.key]: {key: qa.key, items: {[ka]: '내 항목 메모'}, memo: '그대로', at: 50}, [qc.key]: {key: qc.key, items: {[kc]: '공통 메모', [kc2]: '새 글 메모'}, at: 1}};
  const res = C.spaceMigrate(QS, N, recs, notes), RM = Object.fromEntries(res.recs), NM = Object.fromEntries(res.notes);
  assert.equal(res.spaced, 2); // qa·qc(qb는 정답 글 그대로, qr·qs는 내용·모양이 바뀜)
  assert.equal(RM[qa.key].fp, C.fpOf(nq(qa.no))); assert.notEqual(C.fpOf(qa), C.fpOf(nq(qa.no)));
  assert.deepEqual(RM[qa.key].miss, {[ka2]: 2, 다른: 1}); assert.equal(RM[qa.key].at, 101); assert.equal(RM[qa.key].reps, 2);
  assert.deepEqual(NM[qa.key].items, {[ka2]: '내 항목 메모'}); assert.equal(NM[qa.key].memo, '그대로'); assert.equal(NM[qa.key].at, 51);
  assert.equal(RM[qc.key].fp, C.fpOf(nq(qc.no))); assert.deepEqual(RM[qc.key].miss, {[kc2]: 1});
  assert.deepEqual(NM[qc.key].items, {[kc2]: '공통 메모 / 새 글 메모'}); // 같은 열쇠로 모이면 잇는다
  assert.equal(RM[qb.key].fp, C.fpOf(qb)); assert.deepEqual(RM[qb.key].miss, {[kb2]: 1}); // 문장 줄 열쇠만
  assert.ok(!RM[qr.key] && !RM[qs.key], '내용·모양이 바뀐 문항은 그대로(개정됨)');
  // 옮긴 기록으로 다음에 풀면 놓친 항목이 남고, 옮기지 않은 문항(qr)은 지워진다(예전 규칙)
  const ctx = q => ({q, now: T('2026-12-19T10:00'), set: set0(), ck: null, hint: false, ai: false, mode: ''});
  assert.deepEqual(C.applyPick(RM[qa.key], {day: 1}, ctx(nq(qa.no))).miss, {[ka2]: 2, 다른: 1});
  assert.deepEqual(C.applyPick(recs[qr.key], {day: 1}, ctx(nq(qr.no))).miss, {});
  // 같은 파일을 다시 불러오면 옮길 것 없음
  const again = C.spaceMigrate(QS, C.flatten(cp(bank)), recs, notes);
  assert.equal(again.recs.length + again.notes.length + again.spaced, 0);
});

test('줄 앞 대상 표시만 붙은 빈칸 지문 줄(2026-12-20): 기록 fp는 그대로, 놓친 줄·문장 메모 열쇠를 새 줄로', () => {
  const cp = o => JSON.parse(JSON.stringify(o)), N = C.flatten(cp(bank)), nq = no => N.find(q => q.no === no);
  const qb = QS.find(q => C.isBlank(q) && q.passage.length >= 3 && q.passage.slice(0, 2).every(l => /^○ /.test(l)));
  assert.ok(qb, '빈칸 문항 없음');
  const lab = l => l.replace(/^○ /, '○ (대상) ');
  nq(qb.no).passage[0] = lab(qb.passage[0]); nq(qb.no).passage[1] = lab(qb.passage[1]);
  const k40 = t => t.slice(0, 40), L = C.senLines(qb), L2 = C.senLines(nq(qb.no));
  const k0 = k40(L[0].t), k1 = k40(L[1].t), k2 = k40(L[2].t), n0 = k40(L2[0].t), n1 = k40(L2[1].t);
  assert.ok(n0.startsWith('(대상) ') && n0 !== k0 && k40(L2[2].t) === k2);
  const recs = {[qb.key]: {key: qb.key, no: qb.no, fp: C.fpOf(qb), miss: {[k0]: 1, [k2]: 2}, at: 7, reps: 1, hist: []}};
  const notes = {[qb.key]: {key: qb.key, items: {[k1]: '둘째 줄 메모'}, memo: '그대로', at: 3}};
  const res = C.spaceMigrate(QS, N, recs, notes), RM = Object.fromEntries(res.recs), NM = Object.fromEntries(res.notes);
  assert.equal(res.spaced, 0); assert.equal(C.fpOf(nq(qb.no)), C.fpOf(qb)); // 정답 글 그대로 → 기록 fp 그대로
  assert.deepEqual(RM[qb.key].miss, {[n0]: 1, [k2]: 2}); assert.equal(RM[qb.key].at, 8); assert.equal(RM[qb.key].fp, C.fpOf(qb));
  assert.deepEqual(NM[qb.key].items, {[n1]: '둘째 줄 메모'}); assert.equal(NM[qb.key].memo, '그대로');
  // 표시가 바뀌어도(대상 → 다른 대상) 같은 줄로 옮김
  const N2 = C.flatten(cp(bank)); N2.find(q => q.no === qb.no).passage[0] = qb.passage[0].replace(/^○ /, '○ (다른 대상) ');
  const res2 = C.spaceMigrate(N, N2, {[qb.key]: Object.assign({}, recs[qb.key], {miss: {[n0]: 1}})}, {});
  assert.deepEqual(Object.fromEntries(res2.recs)[qb.key].miss, {[k40(C.senLines(N2.find(q => q.no === qb.no))[0].t)]: 1});
  // 문장 풀기 힌트 첫머리: 대상 표시 + 낱말 둘(띄어 쓴 표시도 표시만으로 끝나지 않게)
  const N3 = C.flatten(cp(bank)), q3 = N3.find(q => q.no === qb.no); q3.passage[0] = qb.passage[0].replace(/^○ /, '○ (이동식 사다리) ');
  assert.equal(C.senHints(q3).heads[0], '(이동식 사다리) ' + C.senHints(qb).heads[0]);
  assert.deepEqual(C.senHints(q3).heads.slice(1), C.senHints(qb).heads.slice(1));
});

test('내 빈칸(2026-12-20): 고른 문구를 내 빈칸으로, 원래 빈칸·내 빈칸과 겹치면 안 됨, 띄어쓰기·대상 표시가 바뀌어도 다시 찾고, 그 줄에 없으면 다른 줄, 없으면 못 찾음', () => {
  const cp = o => JSON.parse(JSON.stringify(o));
  const ok = x => x.parts.length >= 2 && !x.parts[0][1] && /^\S{3,}\s/.test(x.parts[0][0]);
  const qb = QS.find(q => C.isBlank(q) && C.senLines(q).some(ok) && C.senLines(q).length >= 2);
  assert.ok(qb, '빈칸 문항 없음');
  const L = C.senLines(qb), k = L.findIndex(ok), x = L[k], w = x.t.split(/\s/)[0];
  assert.ok(x.parts.some(p => p[1] && /^[ㄱ-ㅎ]$/.test(p[2])), '채운 빈칸 조각에 빈칸 글자');
  const r1 = C.ubAdd(qb, [], k, 0, w.length + 1); // 뒤 빈칸은 뗌
  assert.deepEqual(r1.ub, [{k, t: w, n: 0}]);
  let p = 0, F = null; for (const [t, f] of x.parts) { if (f && !F) F = [p, p + t.length]; p += t.length; }
  assert.equal(C.ubAdd(qb, r1.ub, k, F[0] - 1, F[0] + 1).err, '원래 빈칸과 겹쳐요.');
  assert.equal(C.ubAdd(qb, r1.ub, k, 1, 2).err, '이미 내 빈칸이에요.');
  assert.ok(C.ubAdd(qb, [], k, 3, 3).err && C.ubAdd(qb, [], k, 0, C.UB_MAX + 5).err);
  const P = C.ubPlace(qb, r1.ub);
  assert.deepEqual(P.lines[k], [{i: 0, s: 0, e: w.length, no: 1}]); assert.deepEqual(P.miss, []); assert.deepEqual(P.no, {0: 1});
  const sg = C.ubSegs(x, P.lines[k]);
  assert.equal(sg.map(g => g.t).join(''), x.t); assert.deepEqual(sg[0], {t: w, u: 0, no: 1}); assert.ok(sg.some(g => g.L && g.t === x.parts.find(q => q[1])[0]) && sg.some(g => g.o === w.length));
  // 문제집이 바뀜: 그 낱말 사이에 띄어쓰기, 줄 앞 대상 표시 → 그래도 같은 줄에서 찾음
  const N = C.flatten(cp(bank)), nq = N.find(q => q.no === qb.no);
  nq.passage[k] = nq.passage[k].replace(w, w.slice(0, 1) + ' ' + w.slice(1)).replace(/^○ /, '○ (대상) ');
  const P2 = C.ubPlace(nq, r1.ub), y = P2.lines[k][0];
  assert.ok(y && C.senLines(nq)[k].t.slice(y.s, y.e) === w.slice(0, 1) + ' ' + w.slice(1), JSON.stringify(P2));
  // 번호는 줄·자리 순: 뒤 줄 것을 먼저 만들어도 앞 줄이 ①
  const k2 = L.findIndex((z, j) => j !== k && /\S{2,}/.test(z.parts.find(q => !q[1])?.[0] || ''));
  if (k2 >= 0) {
    const z = L[k2], zi = z.parts.findIndex(q => !q[1]), zo = z.parts.slice(0, zi).reduce((a, q) => a + q[0].length, 0), zs = zo + z.parts[zi][0].search(/\S/);
    const r2 = C.ubAdd(qb, [], k2, zs, zs + 2), r3 = C.ubAdd(qb, r2.ub, k, 0, w.length), P3 = C.ubPlace(qb, r3.ub);
    assert.equal(P3.no[1], k < k2 ? 1 : 2); assert.equal(P3.no[0], k < k2 ? 2 : 1);
  }
  // 그 줄에 없으면 다른 줄에서, 어디에도 없으면 못 찾음
  const other = L.findIndex((z, j) => j !== k && !z.t.replace(/\s+/g, '').includes(w.replace(/\s+/g, '')));
  if (other >= 0) assert.equal(C.ubPlace(qb, [{k: other, t: w, n: 0}]).lines[k].length, 1);
  assert.deepEqual(C.ubPlace(qb, [{k, t: '이 지문에는 없는 문구입니다', n: 0}]).miss, [0]);
  assert.ok(C.noteAny({key: 'x', ub: [{k: 0, t: w, n: 0}]}) && !C.noteAny({key: 'x', ub: []}));
  assert.equal(C.ubNum(1) + C.ubNum(20) + C.ubNum(21), '①⑳(21)');
});

test('내 빈칸 문장마다 모으기(2026-12-22): 줄 순서, 줄 안은 번호 순, 못 찾은 것은 맨 끝', () => {
  const ok = x => x.parts.length >= 2 && !x.parts[0][1] && /^\S{2,}\s+\S{2,}\s/.test(x.parts[0][0]);
  const qb = QS.find(q => C.isBlank(q) && C.senLines(q).filter(ok).length >= 2);
  assert.ok(qb, '알맞은 빈칸 문항 없음');
  const L = C.senLines(qb), [k1, k2] = L.map((x, j) => ok(x) ? j : -1).filter(j => j >= 0);
  const w = j => { const m = /^(\S{2,})\s+(\S{2,})/.exec(L[j].t); return [[0, m[1].length], [m[0].length - m[2].length, m[0].length]]; };
  let ub = [];
  for (const [j, [s, e]] of [[k2, w(k2)[1]], [k1, w(k1)[1]], [k1, w(k1)[0]]]) { const r = C.ubAdd(qb, ub, j, s, e); assert.ok(r.ub, JSON.stringify(r)); ub = r.ub; }
  ub = [...ub, {k: k1, t: '이 지문에는 없는 문구입니다', n: 0}];
  const G = C.ubGroups(qb, ub);
  assert.deepEqual(G.map(g => g.k), [k1, k2, -1]);
  assert.deepEqual(G[0].items.map(x => [x.i, x.no]), [[2, 1], [1, 2]]);
  assert.deepEqual(G[1].items.map(x => [x.i, x.no]), [[0, 3]]);
  assert.deepEqual(G[2].items, [{i: 3, no: 0, t: '이 지문에는 없는 문구입니다'}]);
  assert.equal(G[0].items[0].t, L[k1].t.slice(...w(k1)[0]));
  assert.deepEqual(C.ubGroups(qb, []), []);
});

test('빈칸 문항 문장 메모(2026-12-18): 줄마다 항목, 옛 빈칸 메모는 그 글자가 처음 나오는 줄에 이어 붙임', () => {
  const B = QS.filter(C.isBlank);
  assert.equal(B.length, 60);
  for (const q of B) {
    const L = C.lineItems(q), S = C.subModel(q, 0, C.SEN).rel;
    assert.equal(L.length, q.passage.length, q.no);
    assert.deepEqual(L.map(x => [x.id, x.t]), S.map(x => [x.id, x.t]), q.no); // 문장으로 풀기 정답 줄과 같은 자리·글(놓친 줄 열쇠도 같음)
    const letters = L.flatMap(x => x.old.map(o => o[0]));
    assert.equal(new Set(letters).size, letters.length, q.no + ' 글자는 한 줄에만');
    assert.equal(letters.length, (q.subs[0].answer || []).length, q.no + ' 빈칸 항목마다 한 줄');
  }
  const q = B.find(x => x.passage.length >= 2 && C.lineItems(x)[1].old.length >= 1), L = C.lineItems(q);
  const bk = it => C.imKey(it), aIt = C.subModel(q, 0, null).rel.find(it => it.t.startsWith(L[1].old[0][0] + ':'));
  assert.equal(bk(aIt), L[1].old[0][1]);
  const items = {[bk(aIt)]: '옛 빈칸 메모'};
  assert.equal(C.itemMemo(items, L[1]), '(' + L[1].old[0][0] + ') 옛 빈칸 메모');
  assert.equal(C.itemMemo(items, L[0]), L[0].old.some(o => o[1] === bk(aIt)) ? '(' + L[0].old[0][0] + ') 옛 빈칸 메모' : '');
  items[bk(L[1])] = '문장 메모';
  assert.equal(C.itemMemo(items, L[1]), '문장 메모 / (' + L[1].old[0][0] + ') 옛 빈칸 메모');
  // 빈칸 문항이 아니면 열쇠 그대로
  const qn = QS.find(x => !C.isBlank(x) && !C.isCommon(x)), it = C.subModel(qn, 0, null).rel[0];
  assert.equal(C.itemMemo({[C.imKey(it)]: 'x'}, it), 'x'); assert.equal(C.itemMemo({}, it), ''); assert.deepEqual(C.lineItems(qn), []);
});

test('함께 볼 조문 원문(2026-12-27): 설명 줄마다 원문, 제N조의M·별표 한 호·긴 별표 호 묶음', () => {
  const L = JSON.parse(fs.readFileSync(BASIC, 'utf8')).lko;
  assert.ok(L && Object.keys(L.t).length > 300 && Object.keys(L.q).length > 200, 'lko 칸');
  const no = 'A-건설기계-규-221의3-01', rows = L.q[no], li = rows.find(r => r[1] === '규221의2')[0];
  const got = C.lkoOf(L, no, li);
  assert.ok(got.some(o => o.key === '규221의2' && o.h === '규칙 제221조의2(충돌위험 방지조치)' && o.b.some(x => /후방영상표시장치/.test(x[1]))), JSON.stringify(got.map(o => o.h)));
  assert.ok(!got.some(o => o.key === '규221'), '제221조의2를 제221조로 읽지 않음');
  const q = QS.find(x => x.no === no), free = q.link.findIndex((_, i) => !rows.some(r => r[0] === i));
  if (free >= 0) assert.deepEqual(C.lkoOf(L, no, free), []);
  const h3 = L.t['규별4-3'];
  assert.equal(h3.h, '규칙 별표 4(사전조사 및 작업계획서 내용) 제3호');
  assert.deepEqual(h3.b[0], [0, '3. 차량계 건설기계를 사용하는 작업']);
  const g = Object.values(L.t).find(t => t.g);
  assert.ok(g && g.g.length >= 3 && g.g.every(x => x.h && Array.isArray(x.b)), '긴 별표는 호마다');
  assert.deepEqual(C.lkoOf(null, no, li), []); assert.deepEqual(C.lkoOf(L, 'X-없음', 0), []);
  assert.deepEqual(C.lkoOf({t: {}, q: {[no]: [[0, '없는열쇠']]}}, no, 0), []);
});

test('안 외움(2026-12-28): 표시한 항목은 그대로 보이고 기억함 셈·놓친 항목·N가지·AI 채점에서만 빠짐, 다시 불러와도 이어짐', async () => {
  const k = it => C.imKey(it);
  // 1) 보통 문항: 셀 항목(rel)에서 빠지고 groups·all에는 sk를 달고 남음
  const qn = QS.find(q => !C.isCommon(q) && !C.isBlank(q) && !q.subs[0].n && (q.subs[0].answer || []).length >= 3);
  const m0 = C.subModel(qn, 0, null), it1 = m0.rel[1], s1 = {[k(it1)]: 1}, m1 = C.subModel(qn, 0, null, s1);
  assert.equal(m1.rel.length, m0.rel.length - 1); assert.equal(m1.req, m0.req - 1); assert.equal(m1.nsk, 1); assert.equal(m1.n, 0);
  assert.equal(m1.all.length, m0.rel.length); assert.ok(m1.groups[0].items[1].sk && !m1.rel.some(it => it.id === it1.id));
  assert.equal(m0.nsk, 0); assert.ok(!m0.groups[0].items.some(it => it.sk), '표시 없으면 그대로');
  assert.deepEqual(C.subModel(qn, 0, null, {}).rel.map(it => it.id), m0.rel.map(it => it.id));
  // 셈: 다 체크해도 안 외움 항목은 기억함에 안 들어가고, 안 체크해도 놓친 항목에 안 쌓임
  const all = Object.fromEntries(m0.rel.map(it => [it.id, true]));
  assert.deepEqual(C.checkTally(qn, null, all, {0: true}, s1), {got: m0.req - 1, need: m0.req - 1, missed: []});
  const t0 = C.checkTally(qn, null, {}, {0: true}, s1);
  assert.ok(!t0.missed.includes(k(it1)) && t0.missed.length === m0.rel.length - 1);
  assert.equal(C.checkTally(qn, null, {}, {0: true}).missed.length, m0.rel.length); // 표시가 없으면 예전 그대로
  // 2) N가지만 쓰면 되는 문항: 남은 항목이 N보다 적어질 때만 req가 줄어듦
  const qq = QS.find(q => !C.isCommon(q) && !C.isBlank(q) && q.subs[0].n && C.subModel(q, 0, null).rel.length >= q.subs[0].n + 1);
  assert.ok(qq, 'N가지 문항 없음');
  const mq = C.subModel(qq, 0, null), nN = mq.req, R = mq.rel;
  assert.equal(C.subModel(qq, 0, null, {[k(R[0])]: 1}).req, nN);
  const mA = C.subModel(qq, 0, null, Object.fromEntries(R.slice(0, R.length - nN + 1).map(it => [k(it), 1])));
  assert.equal(mA.req, nN - 1); assert.equal(mA.n, 0);
  // 3) 공통 문항: 공통 항목 표시는 규칙형·지침형(지침 문구로 보여도) 같은 항목
  const qc = QS.find(q => C.isCommon(q) && q.subs[0].common?.some(a => a.tj));
  const ci = qc.subs[0].common.findIndex(a => a.tj), kc = k(C.subModel(qc, 0, '규칙형').groups[0].items[ci]);
  for (const md of ['규칙형', '지침형']) { const m = C.subModel(qc, 0, md, {[kc]: 1}); assert.ok(m.groups[0].items[ci].sk, md); assert.equal(m.nsk, 1, md); }
  // 4) 빈칸 문항: 빈칸으로 풀 때는 빈칸 글자, 문장으로 풀 때는 줄
  const qb = QS.find(q => C.isBlank(q) && q.passage.length >= 2), bi = C.subModel(qb, 0, null).rel[0], L = C.lineItems(qb);
  assert.deepEqual([...C.skipLetters(qb, {[k(bi)]: 1})], [bi.t[0]]);
  assert.equal(C.skipLetters(qb, null).size, 0); assert.equal(C.skipLetters(qn, s1).size, 0);
  const ms = C.subModel(qb, 0, C.SEN, {[k(L[1])]: 1});
  assert.equal(ms.req, L.length - 1); assert.ok(ms.rel.every(it => it.id !== L[1].id) && ms.groups[0].items[1].sk);
  assert.equal(C.skipOf({skip: {[k(bi)]: 1}})[k(bi)], 1); assert.equal(C.skipOf({}), null); assert.equal(C.skipOf({skip: ['x']}), null); assert.equal(C.skipOf(null), null);
  // 5) AI 채점 글: 안 외움 항목은 '안 써도 되는 항목'으로만, 없으면 예전 글 그대로
  const {buildPrompt} = await import('../src/ai.js');
  const P = o => buildPrompt(Object.assign({stem: 'S', label: '', subq: '', items: m1.rel, req: m1.req, n: 0, text: '답', sen: false}, o));
  assert.ok(P({opt: [it1]}).includes('[안 써도 되는 항목]\n') && P({opt: [it1]}).includes('- ' + it1.t));
  assert.ok(!P({}).includes('안 써도') && P({}).includes('\n\n[수험생 답]') && P({opt: []}) === P({}));
  // 6) 문항 파일을 다시 불러와 띄어쓰기만 바뀐 항목은 표시 열쇠도 새 글로
  const cp = o => JSON.parse(JSON.stringify(o)), cut = t => t.replace(/^(.{1,38}?\S) (?=\S)/, '$1');
  const qm = QS.find(q => !C.isCommon(q) && !C.isBlank(q) && q.subs.length === 1 && q.subs[0].answer?.length >= 2 && cut(q.subs[0].answer[0].t).slice(0, 40) !== q.subs[0].answer[0].t.slice(0, 40));
  const N = C.flatten(cp(bank)), nq = N.find(q => q.no === qm.no), t1 = qm.subs[0].answer[0].t;
  nq.subs[0].answer[0].t = cut(t1);
  const res = C.spaceMigrate(QS, N, {}, {[qm.key]: {key: qm.key, skip: {[t1.slice(0, 40)]: 1}, at: 10}}), NM = Object.fromEntries(res.notes);
  assert.deepEqual(NM[qm.key].skip, {[cut(t1).slice(0, 40)]: 1}); assert.equal(NM[qm.key].at, 11); assert.ok(!('items' in NM[qm.key]));
  assert.ok(C.subModel(nq, 0, null, NM[qm.key].skip).groups[0].items[0].sk, '새 글 항목에 표시가 이어짐');
});

test('패스(2026-12-29): 기록은 그대로, 오늘은 남은 복습·새 문항·앞당길 문항 다음(패스한 순서), 새 문항은 그날 몫 안에서, 다음 날·풀면 원래대로', () => {
  const s = set0({newPerDay: 3}), now = T('2026-12-29T09:00'), qs = QS.slice(0, 12);
  const k = i => qs[i].key, recs = {};
  recs[k(0)] = {key: k(0), reps: 1, step: 0, dueAt: now - 1, due: '2026-12-29'};
  recs[k(1)] = {key: k(1), reps: 4, step: -1, iv: 3, due: '2026-12-28'};
  recs[k(2)] = {key: k(2), reps: 4, step: -1, iv: 3, due: '2026-12-29'};
  recs[k(3)] = {key: k(3), reps: 1, step: 1, dueAt: now + 15 * 6e4, due: '2026-12-29'}; // 앞당길 문항
  recs[k(8)] = {key: k(8), reps: 1, step: 2, dueAt: now + 3 * 3600e3, due: '2026-12-29'}; // 아직 때가 안 됨
  const t0 = C.buildToday(qs, recs, s, now, null), nw0 = t0.news.map(q => q.key);
  assert.equal(nw0.length, 3); assert.deepEqual(t0.passed, []);
  const P = (r, t) => Object.assign({reps: 0}, r, {pass: t, at: t}); // ACT.pass가 쓰는 모양
  const r2 = Object.assign({}, recs, {[k(1)]: P(recs[k(1)], now - 4000), [nw0[0]]: P({key: nw0[0]}, now - 3000), [k(3)]: P(recs[k(3)], now - 2000), [k(8)]: P(recs[k(8)], now - 1000)});
  const t1 = C.buildToday(qs, r2, s, now, null);
  assert.deepEqual(t1.stepDue.map(q => q.key), [k(0)]);
  assert.deepEqual(t1.dayDue.map(q => q.key), [k(2)]);
  assert.deepEqual(t1.news.map(q => q.key), nw0.slice(1)); // 그날 몫 3개 안에서 뒤로: 다른 새 문항이 대신 들어오지 않음
  assert.deepEqual(t1.ahead, []);
  assert.deepEqual(t1.later.map(q => q.key), [k(8)]); // 때가 안 된 문항은 패스해도 그때까지 기다림
  assert.deepEqual(t1.passed.map(q => q.key), [k(1), nw0[0], k(3)]); // 패스한 순서
  assert.equal(t1.newToday, 0); assert.ok(C.isNewRec(r2[nw0[0]])); // 패스만 한 새 문항은 새 문항 그대로
  // 낼 순서: 남은 것 → 앞당길 것 → 패스한 것
  const E = {stepDue: [], dayDue: [], news: [], ahead: [], later: []};
  assert.equal(C.pickNext(t1).key, k(0));
  assert.equal(C.pickNext(Object.assign({}, E, {ahead: [qs[5]], passed: [qs[1]]})).key, qs[5].key);
  assert.equal(C.pickNext(Object.assign({}, E, {passed: [qs[1], qs[2]]})).key, k(1));
  assert.equal(C.liveNext(Object.assign({}, E, {passed: [qs[1]]})), null);
  assert.equal(C.pickNext(E), null); // 옛 모양(passed 없음)도
  // 다음 날에는 원래 자리
  const t2 = C.buildToday(qs, r2, s, T('2026-12-30T09:00'), null);
  assert.deepEqual(t2.passed, []); assert.ok(t2.dayDue.some(q => q.key === k(1))); assert.ok(t2.news.some(q => q.key === nw0[0]));
  // 시간을 고르거나 반복 회차를 하면 패스 표시가 지워짐
  assert.equal(pick(P(recs[k(1)], now - 4000), {day: 1}, now, s).pass, undefined);
  assert.equal(C.applyRound(P(recs[k(2)], now - 9), {q: qA, now, set: s, ck: null, mode: ''}).pass, undefined);
  // 하루 시작(4시) 기준
  assert.equal(C.passedOn({pass: T('2026-12-29T03:00')}, '2026-12-28', 4), true);
  assert.equal(C.passedOn({pass: T('2026-12-29T03:00')}, '2026-12-29', 4), false);
  assert.equal(C.passedOn(null, '2026-12-29', 4), false);
  // 골라 보기 이어 풀기: 안 본 것 → 오늘 패스한 것(패스한 순서) → 오늘 본 것. 어제 패스한 것은 제자리
  const td = '2026-12-29', rr = {a: {hist: [{d: td, p: 10}], at: 10}, b: {pass: T('2026-12-29T08:00')}, c: {pass: T('2026-12-29T07:00')}, d: {pass: T('2026-12-28T09:00')}};
  assert.deepEqual(C.resumeOrder(['a', 'b', 'c', 'd', 'e'], rr, td, 4), {keys: ['d', 'e', 'c', 'b', 'a'], moved: 1, passed: 2});
  // N회독 남은 문항: 패스한 문항(날 상관없이, 풀 때까지)은 맨 뒤
  const q3 = [{key: 'x', order: 1}, {key: 'y', order: 2}, {key: 'z', order: 3}];
  assert.deepEqual(C.roundLeft(q3, {x: {pass: 1}}, 1).map(q => q.key), ['y', 'z', 'x']);
});

test('형광펜(2027-01-02): 낱말·구간 칠하기, 겹치면 잇기, 문구로 다시 찾기, 셈·힌트는 그대로, 새 문항 파일에서 이어짐', () => {
  const t = '높이 1.5미터 이상(假設設備)의 작업·작업발판을, 10,000분의 1 작업.';
  const w = s => { const i = t.indexOf(s), r = C.hlWord(t, i); return r && t.slice(...r); };
  assert.equal(w('.5미'), '1.5미터'); assert.equal(w('設設'), '假設設備'); assert.equal(w('000분'), '10,000분의');
  assert.equal(t.slice(...C.hlWord(t, t.indexOf('·'))), '작업'); assert.equal(t.slice(...C.hlWord(t, t.length - 1)), '작업'); assert.equal(C.hlWord(t, -1), null);
  // 둘째 '작업'(작업발판 안)만 칠하면 그 자리만
  const s2 = t.indexOf('작업발판'), L1 = C.hlAdd(t, [], s2, s2 + 2);
  assert.deepEqual(L1, [{t: '작업', n: 1}]); assert.deepEqual(C.hlPlace(t, L1), [{i: 0, s: s2, e: s2 + 2}]);
  // 겹치면 하나로, 앞뒤 빈칸은 뺌, 빈칸뿐이면 null, 떨어진 것은 따로
  const L2 = C.hlAdd(t, L1, s2 + 1, s2 + 4); assert.deepEqual(L2, [{t: '작업발판', n: 0}]);
  const L3 = C.hlAdd(t, L2, 2, 8); assert.equal(L3.length, 2); assert.equal(L3[1].t, '1.5미터'); assert.equal(C.hlAdd(t, [], 2, 3), null);
  // 띄어쓰기가 바뀌어도 찾고, 없어진 문구만 안 보임
  assert.deepEqual(C.hlPlace('높이 1.5 미터 이상의 발판', L3).map(p => p.i), [1]);
  assert.equal(C.hlPlace(t, null).length, 0); assert.equal(C.hlOf({hl: ['x']}), null); assert.equal(C.hlOf(null), null);
  // 실제 정답 글 전부: 아무 데나 칠한 자리가 그대로 돌아옴
  for (const q of QS) for (const s of q.subs) for (const a of [...(s.answer || []), ...(s.common || []), ...(s.extra || [])]) {
    const i = Math.floor(a.t.length / 2), r = C.hlWord(a.t, i);
    if (r) { const p = C.hlPlace(a.t, C.hlAdd(a.t, [], ...r)); assert.deepEqual([p[0].s, p[0].e], r, a.t); }
  }
  // 새 문항 파일: 앞 글자가 바뀌고 항목이 끼어들어도 문구가 든 새 항목으로, 바뀐 것이 없으면 메모를 안 건드림
  const cp = o => JSON.parse(JSON.stringify(o)), qm = QS.find(q => !C.isCommon(q) && !C.isBlank(q) && q.subs[0].answer?.length >= 3 && q.subs[0].answer[1].t.length > 15);
  const N = C.flatten(cp(bank)), nq = N.find(q => q.no === qm.no), a1 = qm.subs[0].answer[1].t, ph = a1.slice(8, 13).trim(), notes = {[qm.key]: {key: qm.key, hl: {[a1.slice(0, 40)]: [{t: ph, n: 0}]}, at: 5}};
  assert.equal(C.spaceMigrate(QS, N, {}, notes).notes.length, 0);
  nq.subs[0].answer[1].t = '고친 글: ' + a1; nq.subs[0].answer.unshift({t: '새로 끼어든 항목'});
  const nn = Object.fromEntries(C.spaceMigrate(QS, N, {}, notes).notes)[qm.key];
  assert.deepEqual(Object.keys(nn.hl), [('고친 글: ' + a1).slice(0, 40)]); assert.equal(nn.at, 6);
  assert.equal(C.hlPlace(nq.subs[0].answer[2].t, nn.hl[('고친 글: ' + a1).slice(0, 40)]).length, 1);
});

test('형광펜 줄이기·조사 빼기(2027-01-02): 칠한 곳 안을 문지르면 줄고, 새 글자까지 문지르면 늘고, 톡은 끝 조사를 뺌', () => {
  const t = '콘크리트 양생작업을 하는 장소', on = (s, e) => C.hlAdd(t, [], s, e), txt = L => L && C.hlPlace(t, L).map(p => t.slice(p.s, p.e));
  const p = t.indexOf('양생'), L = on(p, p + 5); // '양생작업을'
  for (const touch of [false, true]) {
    assert.deepEqual(txt(C.hlDrag(t, L, p, p + 4, touch)), ['양생작업'], '앞을 문지르면 거기만');
    assert.deepEqual(txt(C.hlDrag(t, L, p + 4, p + 5, touch)), ['양생작업'], '끝 글자를 문지르면 지움');
    assert.deepEqual(txt(C.hlDrag(t, L, p + 4, p + 6, touch)), ['양생작업'], '띄어쓰기까지 넘쳐도');
    assert.equal(C.hlDrag(t, L, p, p + 5, touch), null, '모두 문지르면 그대로');
    assert.deepEqual(txt(C.hlDrag(t, L, p, t.length, touch)), ['양생작업을 하는 장소'], '새 글자까지면 늘림');
    assert.deepEqual(txt(C.hlDrag(t, L, 0, p + 2, touch)), ['콘크리트 양생작업을']);
    assert.deepEqual(txt(C.hlDrag(t, [], p, p + 4, touch)), ['양생작업']);
  }
  assert.deepEqual(txt(C.hlDrag(t, L, p + 4, p + 7, true)), ['양생작업'], '손가락은 다음 말 한 글자 넘침까지 봐줌');
  assert.deepEqual(txt(C.hlDrag(t, L, p + 4, p + 7, false)), ['양생작업을 하']);
  assert.deepEqual(txt(C.hlDrag(t, L, p + 1, p + 4, true)), ['양생작업'], '손가락은 첫 글자를 놓쳐도');
  assert.deepEqual(txt(C.hlDrag(t, on(0, p + 5), p, p + 4, false)), ['양생작업'], '가운데를 문지르면 거기만');
  const t2 = '위험한 것을 본다', L2 = C.hlAdd(t2, [], 4, 6); assert.deepEqual(C.hlPlace(t2, C.hlDrag(t2, L2, 5, 6, true)).map(q => t2.slice(q.s, q.e)), ['것']);
  const two = C.hlDrag(t, C.hlAdd(t, L, 0, 4), p + 4, p + 5, true); assert.deepEqual(txt(two), ['콘크리트', '양생작업'], '다른 칠은 그대로');
  // 톡: 조사는 빼고, 조사처럼 끝나는 낱말은 그대로
  const W = C.wordSet(QS), st = w => w.slice(...C.hlStem(w, [0, w.length], W));
  for (const [a, b] of [['작업을', '작업'], ['건설기계를', '건설기계'], ['근로자에게는', '근로자'], ['장소에서', '장소'], ['구조물의', '구조물'], ['기울기가', '기울기'], ['간격은', '간격']]) assert.equal(st(a), b);
  for (const w of ['높이', '흙막이', '전문가', '위험성평가', '경사로', '통로', '결과', '정도', '받을', '있는', '또는', '안전점검회의', '가을', '1.5미터', 'kN']) assert.equal(st(w), w);
});

test('초록 형광펜(2027-01-02): 색마다 따로, 다른 색 위는 겹친 데만 바꿈, 같은 색은 줄이기·잇기, 예전 칠은 노랑', () => {
  const t = '굴착면 높이 2미터 이상 굴착작업을 한다', i = w => t.indexOf(w), S = L => C.hlPlace(t, L).map(p => (p.c || 'y') + ':' + t.slice(p.s, p.e));
  const Y = C.hlAdd(t, [], 0, i(' 이상')); assert.deepEqual(Y, [{t: '굴착면 높이 2미터', n: 0}]); // 노랑은 예전 모양 그대로(c 없음)
  // 가운데만 초록: 앞뒤는 노랑으로 남음, 문질러도 같은 결과
  const m = i('높이'), G = C.hlAdd(t, Y, m, m + 2, 'g');
  assert.deepEqual(S(G), ['y:굴착면', 'g:높이', 'y:2미터']); assert.equal(G.filter(h => 'c' in h).length, 1);
  for (const touch of [false, true]) assert.deepEqual(S(C.hlDrag(t, Y, m, m + 2, touch, 'g')), S(G));
  // 전체를 초록으로(톡으로 색 바꾸기), 도로 노랑으로
  const all = C.hlAdd(t, Y, 0, i(' 이상'), 'g'); assert.deepEqual(S(all), ['g:굴착면 높이 2미터']);
  assert.deepEqual(C.hlAdd(t, all, 0, i(' 이상')), Y);
  // 여러 색에 걸쳐 문지르면 모두 그 색 하나로, 같은 색 안이면 줄이기
  assert.deepEqual(S(C.hlDrag(t, G, 0, i(' 이상'), false, 'g')), ['g:굴착면 높이 2미터']);
  const w = i('굴착작업을'), L = C.hlAdd(t, [], w, w + 5, 'g');
  assert.deepEqual(C.hlDrag(t, L, w + 4, w + 5, true, 'g'), [{t: '굴착작업', n: 0, c: 'g'}]);
  assert.deepEqual(S(C.hlDrag(t, L, w, w + 2, true, '')), ['y:굴착', 'g:작업을'], '다른 색이면 줄이지 않고 그 부분만 바꿈');
  assert.deepEqual(C.hlDrag(t, C.hlAdd(t, [], w, w + 2, 'g'), w, w + 4, false, 'g'), [{t: '굴착작업', n: 0, c: 'g'}]);
  // 실제 정답: 아무 데나 두 색으로 칠해도 글자마다 색이 맞고 겹치지 않음
  let r = 7; const rnd = n => (r = (r * 1103515245 + 12345) % 2147483648) % n;
  for (const q of QS.slice(0, 120)) for (const a of q.subs[0].answer || []) {
    const col = new Array(a.t.length).fill(''); let H = [];
    for (let k = 0; k < 5; k++) { const s = rnd(a.t.length), e = Math.min(a.t.length, s + 1 + rnd(9)), c = rnd(2) ? 'g' : ''; const n = C.hlAdd(a.t, H, s, e, c); if (!n) continue; H = n; for (let x = s; x < e; x++) col[x] = c || 'y'; }
    const got = new Array(a.t.length).fill(''); for (const p of C.hlPlace(a.t, H)) for (let x = p.s; x < p.e; x++) { assert.equal(got[x], ''); got[x] = p.c || 'y'; }
    for (let x = 0; x < a.t.length; x++) if (/\S/.test(a.t[x])) assert.equal(got[x], col[x], a.t + ' @' + x);
  }
});
