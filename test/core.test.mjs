// 판정·일정 규칙 단위 시험: TZ=Asia/Seoul node --test test/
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
const run = (rec, v, now, set, extra = {}) => C.applyVerdict(rec, v, Object.assign({q: qA, now, set, t: {got: 1, need: 1}}, extra));

test('하루 시작 4시 기준 날짜', () => {
  assert.equal(C.dayOf(T('2026-12-13T03:59'), 4), '2026-12-12');
  assert.equal(C.dayOf(T('2026-12-13T04:00'), 4), '2026-12-13');
  assert.equal(C.dayStartMs('2026-12-14', 4), T('2026-12-14T04:00'));
  assert.equal(C.diffDays('2026-12-13', '2027-06-05'), 174);
  assert.equal(C.capOf('2026-12-13', '2027-06-05'), 58);
});

test('새 문항: 10분 → 1시간 → 4시간 → 3일, △ 같은 단계, × 처음부터', () => {
  const s = set0(); let now = T('2026-12-13T09:00');
  let r = run(null, 'o', now, s);
  assert.deepEqual([r.step, r.dueAt, r.iv, r.due, r.reps], [0, now + 10 * 6e4, 0, '2026-12-13', 1]);
  now += 10 * 6e4; r = run(r, 'o', now, s); assert.deepEqual([r.step, r.dueAt], [1, now + 60 * 6e4]);
  now += 60 * 6e4; r = run(r, 't', now, s); assert.deepEqual([r.step, r.dueAt], [1, now + 60 * 6e4]);
  now += 60 * 6e4; r = run(r, 'x', now, s); assert.deepEqual([r.step, r.dueAt], [0, now + 10 * 6e4]);
  now += 10 * 6e4; r = run(r, 'o', now, s); assert.equal(r.step, 1);
  now += 60 * 6e4; r = run(r, 'o', now, s); assert.deepEqual([r.step, r.dueAt], [2, now + 240 * 6e4]);
  now += 240 * 6e4; r = run(r, 'o', now, s);
  assert.deepEqual([r.step, r.iv, r.due, r.dueAt], [-1, 3, '2026-12-16', T('2026-12-16T04:00')]);
  assert.equal(r.hist.length, 7); assert.deepEqual(r.r3, [{d: '2026-12-13', v: 'o'}]);
});

test('날 단위: ○ ×2.5, △ ×1.2, ×는 10분 단계부터', () => {
  const s = set0(), now = T('2026-12-16T08:00');
  const rec = {key: qA.key, no: qA.no, reps: 7, iv: 3, step: -1, due: '2026-12-16', hist: [{d: '2026-12-13', v: 'o'}]};
  assert.equal(run(rec, 'o', now, s).iv, 8);           // 7.5 → 8
  assert.equal(run(rec, 't', now, s).iv, 4);           // 3.6 → 4
  const x = run(rec, 'x', now, s); assert.deepEqual([x.step, x.iv, x.dueAt], [0, 0, now + 10 * 6e4]);
  assert.deepEqual(run(rec, 'o', now, s).r3, [{d: '2026-12-13', v: 'o'}, {d: '2026-12-16', v: 'o'}]);
});

test('묶음 배수·문항 배수·간격 고정·시험일 상한', () => {
  const now = T('2026-12-16T08:00');
  const sS = set0({mul: {'grade:A': 0.7}});
  const rec = {reps: 3, iv: 2, step: -1, due: '2026-12-16'};
  assert.equal(run(rec, 'o', now, sS).iv, 4);          // 2×2.5×0.7 = 3.5 → 4
  assert.equal(run({reps: 3, step: 2, iv: 0}, 'o', now, sS).iv, 2); // 졸업 3×0.7 = 2.1 → 2
  assert.equal(run(Object.assign({ivMul: 2}, rec), 'o', now, sS).iv, 7); // 2×2.5×1.4 = 7
  assert.equal(run(Object.assign({fixIv: 5}, rec), 't', now, sS).iv, 5);
  assert.equal(run({reps: 3, step: 2, iv: 0, fixIv: 6}, 'o', now, sS).iv, 6);
  const near = set0({examDate: '2026-12-26'});         // 남은 10일 → 상한 3
  assert.equal(run({reps: 3, iv: 8, step: -1, due: '2026-12-16'}, 'o', now, near).iv, 3);
  assert.equal(C.mulOf(qA, {ivMul: 10}, sS), 3);
});

test('같은 날 반복 없음(steps []): 옛 × 규칙', () => {
  const s = set0({steps: []}); let now = T('2026-12-13T09:00');
  let r = run(null, 'o', now, s); assert.deepEqual([r.step, r.iv, r.due], [-1, 3, '2026-12-16']);
  r = run(null, 'x', now, s); assert.deepEqual([r.iv, r.dueAt, r.due], [0, now, '2026-12-13']);
  now += 6e4; r = run(r, 'o', now, s); assert.deepEqual([r.iv, r.due], [1, '2026-12-14']);
});

test('오늘 반복 묶음: 단계를 건너뛰고 그날 마지막 판정으로 정함', () => {
  const s = set0(); let now = T('2026-12-13T09:00');
  let r = run(null, 'x', now, s, {drill: 1}); assert.deepEqual(r.drillBase, {}); assert.equal(r.drillDay, '2026-12-13');
  assert.deepEqual([r.step, r.due], [0, '2026-12-14']);
  now += 3600e3; r = run(r, 'o', now, s, {drill: 2}); assert.deepEqual([r.step, r.iv, r.due], [-1, 3, '2026-12-16']);
  now += 3600e3; r = run(r, 't', now, s, {drill: 3}); assert.deepEqual([r.iv, r.due], [1, '2026-12-14']);
  assert.deepEqual(r.drillBase, {}); assert.equal(r.hist.at(-1).drill, 3);
  const day = {reps: 5, iv: 4, step: -1, due: '2026-12-13', dueAt: T('2026-12-13T04:00')};
  let d = run(day, 'o', now, s, {drill: 1}); assert.equal(d.iv, 10);         // 날 단위 ○: 4×2.5
  d = run(d, 'x', now + 1, s, {drill: 2}); assert.deepEqual([d.step, d.due], [0, '2026-12-14']);
  d = run(d, 't', now + 2, s, {drill: 3}); assert.equal(d.iv, 5);           // drillBase iv 4 × 1.2 = 4.8 → 5
  const e = run(day, 'x', now, set0({steps: []}), {drill: 1}); assert.deepEqual([e.step, e.iv, e.due], [-1, 1, '2026-12-14']);
});

test('날짜 바꾸기: 분·시간은 단계 그대로, 날짜는 날 단위', () => {
  const s = set0(), now = T('2026-12-13T09:00');
  const rec = {reps: 2, step: 1, iv: 0, due: '2026-12-13'};
  let r = run(rec, 't', now, s, {manual: {min: 240}}); assert.deepEqual([r.step, r.dueAt], [1, now + 240 * 6e4]); assert.equal(r.hist.at(-1).manual, true);
  r = run(rec, 'o', now, s, {manual: {date: '2026-12-20'}}); assert.deepEqual([r.step, r.iv, r.due], [-1, 7, '2026-12-20']);
  r = run(rec, 'o', now, s, {manual: {date: '2027-07-01'}}); assert.equal(r.due, '2027-06-04');
});

test('놓친 항목과 개정됨(fp)', () => {
  const s = set0(), now = T('2026-12-13T09:00');
  let r = run(null, 'x', now, s, {missed: ['가', '나']}); assert.deepEqual(r.miss, {'가': 1, '나': 1}); assert.equal(r.fp, C.fpOf(qA));
  r = run(r, 'x', now + 1, s, {missed: ['가']}); assert.equal(r.miss['가'], 2);
  r = run(Object.assign({}, r, {fp: 'deadbeef'}), 'x', now + 2, s, {missed: ['다']}); assert.deepEqual(r.miss, {'다': 1});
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
    assert.equal(C.tally(q, mode, all, false).v, 'o', q.no); assert.equal(C.tally(q, mode, all, true).v, 't');
    assert.equal(C.tally(q, mode, {}, false).v, 'x');
  }
  assert.ok(n >= 524);
  assert.equal(QS.length, 270);
});

test('오늘 할 것: 단계 → 날 단위 → 새 문항, 하루 새 문항 수, 쉬기, 앞당기기', () => {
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
  assert.ok(t.finalOn); assert.equal(t.finalN, 27);           // 270 ÷ 10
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
  assert.deepEqual(out.map(x => x.due), ['2026-12-13', '2026-12-13', '2026-12-13', '2026-12-14', '2026-12-14', '2026-12-14', '2026-12-15']);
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

test('판정 단추의 다음 시각 글', () => {
  const s = set0(), now = T('2026-12-13T09:00'), ctx = {q: qA, now, set: s, t: {}};
  assert.equal(C.nextLabel(null, 'o', ctx), '10분 뒤');
  assert.equal(C.nextLabel({reps: 1, step: 0}, 'o', ctx), '1시간 뒤');
  assert.equal(C.nextLabel({reps: 1, step: 1}, 'o', ctx), '4시간 뒤');
  assert.equal(C.nextLabel({reps: 1, step: 2}, 'o', ctx), '3일 뒤');
  assert.equal(C.nextLabel({reps: 5, step: -1, iv: 1, due: '2026-12-13'}, 'o', ctx), '3일 뒤');
  assert.equal(C.nextLabel(null, 'x', Object.assign({}, ctx, {set: set0({steps: []})})), '바로 다시');
  assert.equal(C.nextLabel({reps: 5, step: -1, iv: 1, due: '2026-12-13'}, 'x', Object.assign({}, ctx, {drill: 1})), '내일 04:00');
});
