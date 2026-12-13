/* 판정·일정·답안 표시 규칙(화면과 저장소에 기대지 않는 순수 함수). 개발 규격 4~6장. */

export const DEF = {
  examDate: '2027-06-05', newPerDay: 10,
  base: {o1: 3, oMul: 2.5, t1: 1, tMul: 1.2},
  mul: {}, steps: [10, 60, 240], stepsBy: {}, dayStart: 4, aheadMin: 20,
  aiKey: '', aiModel: 'gemini-3.8-flash', lastBackupAt: 0
};
const num = (v, d, lo, hi) => { const x = Number(v); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };
const stepList = v => Array.isArray(v) ? v.map(Number).filter(x => Number.isFinite(x) && x > 0 && x <= 1440).slice(0, 8) : null;

/** 저장된 설정 문서를 빠진 칸은 기본값으로 채워 돌려준다(저장하지 않는다). */
export function normSettings(s) {
  s = s || {};
  const b = s.base || {};
  const stepsBy = {};
  for (const [k, v] of Object.entries(s.stepsBy || {})) { const L = stepList(v); if (L) stepsBy[k] = L; }
  const mul = {};
  for (const [k, v] of Object.entries(s.mul || {})) { const x = Number(v); if (Number.isFinite(x) && x > 0) mul[k] = x; }
  return {
    examDate: /^\d{4}-\d{2}-\d{2}$/.test(s.examDate || '') ? s.examDate : DEF.examDate,
    newPerDay: Math.round(num(s.newPerDay, DEF.newPerDay, 0, 100)),
    base: {o1: num(b.o1, 3, 1, 60), oMul: num(b.oMul, 2.5, 1, 6), t1: num(b.t1, 1, 1, 30), tMul: num(b.tMul, 1.2, 1, 4)},
    mul, steps: stepList(s.steps) ?? DEF.steps.slice(), stepsBy,
    dayStart: Math.round(num(s.dayStart, 4, 0, 23)), aheadMin: Math.round(num(s.aheadMin, 20, 0, 60)),
    aiKey: typeof s.aiKey === 'string' ? s.aiKey : '', aiModel: (typeof s.aiModel === 'string' && s.aiModel.trim()) || DEF.aiModel,
    lastBackupAt: Number(s.lastBackupAt) || 0
  };
}

/* ---------- 날짜 ---------- */
const pad = n => String(n).padStart(2, '0');
export const ymdOf = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parts = s => s.split('-').map(Number);
/** 하루 시작 시각(dayStart시)을 빼고 센 그 시각의 날짜(기기 현지 날짜). toISOString은 쓰지 않는다. */
export const dayOf = (ms, ds) => ymdOf(new Date(ms - ds * 3600000));
/** 그 날짜의 dayStart 시각(밀리초). */
export const dayStartMs = (ymd, ds) => { const [y, m, d] = parts(ymd); return new Date(y, m - 1, d, ds, 0, 0, 0).getTime(); };
export const addDays = (ymd, n) => { const [y, m, d] = parts(ymd); return ymdOf(new Date(y, m - 1, d + n)); };
export const diffDays = (a, b) => { const [y1, m1, d1] = parts(a), [y2, m2, d2] = parts(b); return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000); };
export const daysLeft = (today, exam) => diffDays(today, exam);
/** 간격 상한: ⌊남은 날 ÷ 3⌋, 최소 1. */
export const capOf = (today, exam) => Math.max(1, Math.floor(daysLeft(today, exam) / 3));
export const finalStart = exam => addDays(exam, -30);

/* ---------- 키·지문 ---------- */
export const keyOf = no => String(no).slice(String(no).indexOf('-') + 1);
export function b64u(s) {
  let b = '';
  for (const x of new TextEncoder().encode(s)) b += String.fromCharCode(x);
  return btoa(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function fnv1a(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}
/** 정답 항목 글 전체(지문 fp의 재료). */
export function answerText(q) {
  const out = [];
  for (const s of q.subs || []) for (const f of ['answer', 'extra', 'common', 'kyu', 'ji']) for (const a of s[f] || []) out.push(a.t);
  return out.join('\n');
}
export const fpOf = q => q._fp || (q._fp = fnv1a(answerText(q)));

/** basic.json → 문항 목록(장 정보와 키를 붙임). */
export function flatten(bank) {
  const qs = [];
  (bank.chapters || []).forEach((c, i) => {
    for (const q of c.questions || []) qs.push(Object.assign({}, q, {key: keyOf(q.no), ch: {n: i + 1, title: c.title, part: c.part, gong: c.gong}}));
  });
  return qs;
}

/* ---------- 문항 모델(견본 subModel 이음) ---------- */
export const isCommon = q => q.kind === '공통';
export const otherMode = m => m === '지침형' ? '규칙형' : '지침형';
/** 공통 문항을 반대 형(stem_src가 아닌 형)으로 내는가. */
export const isAlt = (q, mode) => isCommon(q) && !!mode && !!q.stem_src && mode !== q.stem_src;
export const stemOf = (q, mode) => (isAlt(q, mode) && q.alt) ? q.alt : q.stem;
export const subQ = (q, si, mode) => { const s = q.subs[si]; return (isAlt(q, mode) && s.alt_q) ? s.alt_q : s.q; };

export function subModel(q, si, mode) {
  const s = q.subs[si], groups = [];
  let rel, req;
  if (s.common) {
    const side = mode === '지침형' ? 'ji' : 'kyu', other = side === 'ji' ? 'kyu' : 'ji';
    const mk = (arr, g) => (arr || []).map((a, k) => ({id: si + '-' + g + '-' + k, t: a.t, r: a.r, n: a.n || ''}));
    const nm = {kyu: '[규] 기준규칙에만', ji: '[지] 지침에만'};
    const C = mk(s.common, 'c'), K = mk(s[side], side[0]), O = mk(s[other], other[0]);
    groups.push({tag: 'com', title: '공통', items: C});
    groups.push({tag: side, title: nm[side], items: K, none: s[side + '_none']});
    groups.push({tag: other, title: nm[other], items: O, dim: true, note: (other === 'ji' ? '지침형' : '규칙형') + '일 때 쓰는 항목'});
    rel = C.concat(K);
    req = (isAlt(q, mode) && s.alt_n) ? Math.min(s.alt_n, rel.length) : (s.n ? Math.min(s.n, rel.length) : rel.length);
  } else {
    const A = (s.answer || []).map((a, k) => ({id: si + '-a-' + k, t: a.t, r: a.r}));
    const X = (s.extra || []).map((a, k) => ({id: si + '-x-' + k, t: a.t, r: a.r}));
    groups.push({tag: 'ans', title: '정답', items: A});
    if (X.length) groups.push({tag: 'ext', title: '다른 정답', items: X, fold: true});
    rel = s.n ? A.concat(X) : A;
    req = s.n ? Math.min(s.n, rel.length) : rel.length;
  }
  return {label: s.label, q: subQ(q, si, mode), groups, rel, req, n: s.n};
}
export const hitsOf = (checks, m) => m.rel.filter(it => checks[it.id]).length;
/** 물음 전체 판정: r = Σgot ÷ Σneed. 1이면 ○, 0.5 이상 △, 그 밖 ×. 힌트를 썼으면 ○를 △로. */
export function tally(q, mode, checks, hintUsed) {
  let need = 0, got = 0;
  for (let si = 0; si < q.subs.length; si++) { const m = subModel(q, si, mode); need += m.req; got += Math.min(hitsOf(checks, m), m.req); }
  const r = need ? got / need : 0;
  let v = r >= 1 ? 'o' : r >= 0.5 ? 't' : 'x';
  if (hintUsed && v === 'o') v = 't';
  return {need, got, v};
}
/** 체크하지 않은 항목 글 앞 40자(놓친 항목). */
export function missedItems(q, mode, checks) {
  const out = [];
  for (let si = 0; si < q.subs.length; si++) for (const it of subModel(q, si, mode).rel.slice(0, 40)) if (!checks[it.id]) out.push(it.t.slice(0, 40));
  return out;
}

/* ---------- 간격 ---------- */
const groupKeys = q => ['grade:' + q.grade, 'core:' + q.core, 'qtype:' + q.qtype, 'ch:' + (q.ch?.n ?? '')];
/** 묶음 배수(등급·핵심/심화·유형·장)를 모두 곱하고 문항 배수 ivMul을 곱한 값, 0.3~3. */
export function mulOf(q, rec, set) {
  let m = 1;
  for (const k of groupKeys(q)) { const x = set.mul[k]; if (x > 0) m *= x; }
  if (rec?.ivMul > 0) m *= rec.ivMul;
  return Math.min(3, Math.max(0.3, m));
}
/** 같은 날 반복 단계 목록: 문항의 steps → 맞는 stepsBy 가운데 가장 긴 것 → 전체 steps. */
export function stepsOf(q, rec, set) {
  if (Array.isArray(rec?.steps)) return rec.steps;
  let best = null;
  for (const k of groupKeys(q)) { const L = set.stepsBy[k]; if (L && (!best || L.length > best.length)) best = L; }
  return best || set.steps;
}
export const stepOf = r => Number.isInteger(r?.step) ? r.step : -1;
export const dueAtOf = (r, ds) => Number.isFinite(r?.dueAt) ? r.dueAt : r?.due ? dayStartMs(r.due, ds) : 0;
export const isNewRec = r => !r || !r.reps;

function dayIv(prevIv, v, set, mulv, fix, cap) {
  if (fix) return Math.min(fix, cap);
  const b = set.base;
  const raw = v === 'o' ? (prevIv ? prevIv * b.oMul : b.o1) : (prevIv ? prevIv * b.tMul : b.t1);
  return Math.min(Math.max(1, Math.round(raw * mulv)), cap);
}
const firstIv = (v, set, mulv, fix, cap) => Math.min(fix || Math.max(1, Math.round((v === 'o' ? set.base.o1 : set.base.t1) * mulv)), cap);

/**
 * 판정 하나를 적용한 새 기록을 돌려준다(저장은 부르는 쪽).
 * ctx: {q, now, set(normSettings), t: {got, need, hint, ai, mode}, missed: [항목 글],
 *       drill: 회차 번호 또는 null, manual: null | {min} | {date: 'YYYY-MM-DD'}}
 */
export function applyVerdict(rec0, v, ctx) {
  const {q, now, set} = ctx, ds = set.dayStart, today = dayOf(now, ds);
  const r = Object.assign({}, rec0 || {});
  const isNew = isNewRec(rec0), L = stepsOf(q, rec0, set), mulv = mulOf(q, rec0, set);
  const cap = capOf(today, set.examDate), fix = rec0?.fixIv > 0 ? Math.round(rec0.fixIv) : 0;
  let step = isNew ? null : stepOf(rec0), iv = isNew ? 0 : (rec0.iv || 0), dueAt;
  const at = (m) => now + m * 60000;
  const toDay = (n) => { iv = n; step = -1; dueAt = dayStartMs(addDays(today, n), ds); };

  if (ctx.manual) {
    if (ctx.manual.date) {
      let d = ctx.manual.date;
      if (diffDays(d, set.examDate) <= 0) d = addDays(set.examDate, -1);
      if (diffDays(today, d) < 1) d = addDays(today, 1);
      iv = diffDays(today, d); step = -1; dueAt = dayStartMs(d, ds);
    } else {
      dueAt = at(ctx.manual.min);
      if (step === null) step = L.length ? 0 : -1;
    }
  } else if (ctx.drill) {
    if (rec0?.drillDay !== today) {
      r.drillDay = today;
      r.drillBase = isNew ? {} : {due: rec0.due || today, iv: rec0.iv || 0, step: stepOf(rec0), dueAt: dueAtOf(rec0, ds)};
    }
    const b = r.drillBase || {}, fresh = !b.due || b.step >= 0;
    if (v === 'x') {
      if (L.length) { step = 0; iv = 0; dueAt = dayStartMs(addDays(today, 1), ds); }
      else toDay(1);
    } else toDay(fresh ? firstIv(v, set, mulv, fix, cap) : dayIv(b.iv, v, set, mulv, fix, cap));
  } else if (!L.length) {
    if (v === 'x') { iv = 0; step = -1; dueAt = now; }
    else {
      let n = dayIv(isNew ? 0 : rec0.iv, v, set, mulv, fix, cap);
      if (n > 1 && (rec0?.hist || []).some(h => h.d === today && h.v === 'x')) n = 1;
      toDay(n);
    }
  } else if (isNew) { step = 0; iv = 0; dueAt = at(L[0]); }
  else if (step >= 0) {
    const i = Math.min(step, L.length - 1);
    if (v === 'o') { if (i + 1 < L.length) { step = i + 1; dueAt = at(L[i + 1]); } else toDay(firstIv('o', set, mulv, fix, cap)); }
    else if (v === 't') { step = i; dueAt = at(L[i]); }
    else { step = 0; dueAt = at(L[0]); }
    if (step >= 0) iv = 0;
  } else if (v === 'x') { step = 0; iv = 0; dueAt = at(L[0]); }
  else toDay(dayIv(rec0.iv, v, set, mulv, fix, cap));

  const t = ctx.t || {};
  r.key = q.key || keyOf(q.no); r.no = q.no; r.v = v; r.iv = iv; r.step = step; r.dueAt = dueAt; r.due = dayOf(dueAt, ds);
  r.reps = (rec0?.reps || 0) + 1; r.at = now; r.mode = t.mode || '';
  const fp = fpOf(q);
  const miss = (rec0?.fp && rec0.fp !== fp) ? {} : Object.assign({}, rec0?.miss || {});
  for (const k of ctx.missed || []) miss[k] = (miss[k] || 0) + 1;
  r.miss = miss; r.fp = fp;
  const h = {d: today, v, got: t.got ?? 0, need: t.need ?? 0, hint: !!t.hint, ai: !!t.ai, mode: t.mode || ''};
  if (ctx.manual) h.manual = true;
  if (ctx.drill) h.drill = ctx.drill;
  r.hist = [...(rec0?.hist || []), h].slice(-40);
  const r3 = r3Of(rec0).slice();
  if (r3.length < 3 && !r3.some(x => x.d === today)) r3.push({d: today, v});
  r.r3 = r3;
  return r;
}
/** 1·2·3회독 칸: 서로 다른 날짜의 첫 판정 3개. r3이 없는 옛 기록은 hist에서 만든다. */
export function r3Of(rec) {
  if (Array.isArray(rec?.r3)) return rec.r3;
  const out = [];
  for (const h of rec?.hist || []) if (out.length < 3 && !out.some(x => x.d === h.d)) out.push({d: h.d, v: h.v});
  return out;
}
/** 판정 단추에 보일 다음 시각 글(미리 계산). */
export function nextLabel(rec0, v, ctx) {
  const r = applyVerdict(rec0, v, Object.assign({}, ctx, {missed: []}));
  const {now, set} = ctx, today = dayOf(now, set.dayStart);
  if (r.step >= 0 || r.iv === 0) {
    const m = Math.max(0, Math.round((r.dueAt - now) / 60000));
    if (r.due !== today && r.step < 0) return '내일';
    if (m < 60) return m <= 0 ? '바로 다시' : m + '분 뒤';
    if (r.due !== today) return '내일 ' + hm(r.dueAt);
    return (m % 60 ? (m / 60).toFixed(1).replace(/\.0$/, '') : m / 60) + '시간 뒤';
  }
  return r.iv === 1 ? '내일' : r.iv + '일 뒤';
}
export const hm = ms => { const d = new Date(ms); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };

/* ---------- 오늘 할 것 ---------- */
/** 오늘 반복 묶음이 오늘 것이면 돌려준다(날이 바뀐 묶음은 없는 것으로 본다). */
export const drillOf = (drill, today) => (drill && drill.day === today && Array.isArray(drill.keys) && drill.round <= drill.rounds) ? drill : null;
const firstDay = r => r3Of(r)[0]?.d || r?.hist?.[0]?.d || '';

/**
 * 오늘 공부 목록. qs: flatten 결과, recs: {키: 기록}.
 * 돌려주는 것: stepDue(단계 문항, 때가 됨), dayDue(날 단위 복습·막판 회독), news(오늘 낼 새 문항),
 * ahead(앞당겨 낼 단계 문항), nextAt(오늘 안 다음 시각), newToday, finalOn
 */
export function buildToday(qs, recs, set, now, drill) {
  const ds = set.dayStart, today = dayOf(now, ds), tomorrow0 = dayStartMs(addDays(today, 1), ds);
  const dr = drillOf(drill, today), excl = new Set(dr ? dr.keys : []);
  const fs = finalStart(set.examDate), finalOn = diffDays(fs, today) >= 0;
  const stepDue = [], dayDue = [], news = [], ahead = [], later = [];
  let newToday = 0;
  for (const q of qs) {
    const r = recs[q.key];
    if (firstDay(r) === today) newToday++;
    if (excl.has(q.key)) continue;
    if (isNewRec(r)) { if (!r?.pause) news.push(q); continue; }
    if (r.pause && !finalOn) continue;
    const da = dueAtOf(r, ds), st = stepOf(r);
    if (da <= now) (st >= 0 ? stepDue : dayDue).push(q);
    else if (st >= 0 && da <= now + set.aheadMin * 60000) ahead.push(q);
    else if (da < tomorrow0) later.push(q);
  }
  const by = (...f) => (a, b) => { for (const g of f) { const x = g(a), y = g(b); if (x < y) return -1; if (x > y) return 1; } return 0; };
  const DA = q => dueAtOf(recs[q.key], ds), DU = q => recs[q.key]?.due || '', OR = q => q.order ?? 9999;
  stepDue.sort(by(DA, OR)); dayDue.sort(by(DU, DA, OR)); ahead.sort(by(DA, OR)); news.sort(by(OR));
  let finalN = 0;
  if (finalOn) {
    const inDue = new Set([...stepDue, ...dayDue, ...ahead].map(q => q.key));
    const cand = qs.filter(q => !excl.has(q.key) && !(recs[q.key]?.hist || []).some(h => h.d >= fs && h.d < today)).sort(by(OR));
    const quota = Math.ceil(cand.length / Math.max(1, daysLeft(today, set.examDate)));
    const pick = cand.slice(0, quota).filter(q => !inDue.has(q.key) && !(recs[q.key]?.hist || []).some(h => h.d === today));
    finalN = pick.length;
    const pk = new Set(pick.map(q => q.key));
    for (let i = news.length - 1; i >= 0; i--) if (pk.has(news[i].key)) news.splice(i, 1);
    dayDue.push(...pick);
  }
  const newLeft = Math.max(0, set.newPerDay - newToday);
  const nexts = [...ahead, ...later].map(DA);
  return {today, stepDue, dayDue, news: news.slice(0, newLeft), newAll: news.length, ahead, later, nextAt: nexts.length ? Math.min(...nexts) : 0, newToday, finalOn, finalN, drill: dr};
}
/** 낼 순서: 단계 문항 → 날 단위 복습 → 새 문항 → 앞당길 단계 문항. */
export const pickNext = t => t.stepDue[0] || t.dayDue[0] || t.news[0] || t.ahead[0] || null;

/** 오늘 반복 묶음: 한 문항 판정 뒤의 묶음 문서(null이면 지운다). */
export function drillAfter(drill, key, now) {
  const d = Object.assign({}, drill, {done: [...new Set([...(drill.done || []), key])], at: now});
  if (d.keys.every(k => d.done.includes(k))) {
    d.round += 1; d.done = []; d.nextAt = now + d.gapMin * 60000;
    if (d.round > d.rounds) return null;
  }
  return d;
}
export const drillNextKey = d => d.keys.find(k => !(d.done || []).includes(k)) || null;

/** 밀린 복습 나누기: due가 오늘보다 이른 날 단위 문항을 N일에 고르게 나눈다. 돌려주는 것: [{key, due, dueAt}] */
export function spreadOverdue(qs, recs, set, now, nDays) {
  const ds = set.dayStart, today = dayOf(now, ds), N = Math.max(1, Math.min(30, Math.round(nDays) || 3));
  const L = qs.filter(q => { const r = recs[q.key]; return !isNewRec(r) && !r.pause && stepOf(r) < 0 && r.due && r.due < today; })
    .sort((a, b) => (recs[a.key].due < recs[b.key].due ? -1 : recs[a.key].due > recs[b.key].due ? 1 : (a.order ?? 0) - (b.order ?? 0)));
  const per = Math.ceil(L.length / N), out = [];
  L.forEach((q, i) => { const due = addDays(today, Math.floor(i / per)); out.push({key: q.key, due, dueAt: dayStartMs(due, ds)}); });
  return out;
}

/* ---------- 타이핑 답안 색 표시 ---------- */
const PARTICLES = ['에서', '으로', '을', '를', '이', '가', '은', '는', '의', '에', '로', '와', '과', '및'];
const PUNCT_END = /[\s.,·:;!?)\]}"'”’…~\-]+$/u, PUNCT_START = /^[(\[{"'“‘]+/u;
/** 공백·줄바꿈으로 나눈 낱말과 글자 위치. */
export function splitWords(text) {
  const out = [], re = /\S+/g; let m;
  while ((m = re.exec(text))) out.push({s: m.index, e: m.index + m[0].length, w: m[0]});
  return out;
}
/** 비교용으로 낱말 끝 조사와 문장부호를 뗀다. */
export function stripWord(w) {
  let s = w.replace(PUNCT_END, '').replace(PUNCT_START, '');
  for (const p of PARTICLES) if (s.length > p.length && s.endsWith(p)) { s = s.slice(0, -p.length); break; }
  return s.replace(PUNCT_END, '');
}
const squash = s => s.replace(/\s+/g, '').toLowerCase();
/** 자동 표시: [[시작, 끝, 'o'|'x']]. */
export function autoMarks(text, ansTexts) {
  const A = squash(ansTexts.join(' ')), out = [];
  for (const {s, e, w} of splitWords(text)) {
    const x = stripWord(w).toLowerCase();
    if (x.length >= 2 && A.includes(x)) out.push([s, e, 'o']);
    else if (/\d/.test(x) && !A.includes(x)) out.push([s, e, 'x']);
  }
  return out;
}
/**
 * AI segs를 내 답안에 맞춘다. 공백을 모두 뺀 두 글이 다르면 null(버림).
 * keep: 손으로 고친 낱말의 시작 위치 → 그 상태('' 포함), 그대로 둔다.
 */
export function marksFromSegs(text, segs, keep) {
  if (!Array.isArray(segs)) return null;
  const joined = segs.map(x => String(x?.t ?? '')).join('');
  if (joined.replace(/\s/g, '') !== text.replace(/\s/g, '')) return null;
  const st = [];
  for (const x of segs) { const t = String(x?.t ?? ''); for (let i = 0; i < t.length; i++) if (!/\s/.test(t[i])) st.push(x.s); }
  const ch = new Array(text.length); let k = 0;
  for (let i = 0; i < text.length; i++) if (!/\s/.test(text[i])) ch[i] = st[k++];
  const out = [];
  for (const {s, e} of splitWords(text)) {
    if (keep && Object.prototype.hasOwnProperty.call(keep, s)) { if (keep[s]) out.push([s, e, keep[s]]); continue; }
    const z = ch.slice(s, e);
    if (z.includes('wrong')) out.push([s, e, 'x']); else if (z.includes('ok')) out.push([s, e, 'o']);
  }
  return out;
}
/** 낱말 하나 손으로 바꾸기: 없음(또는 o) → x → q → 없음. */
export const cycleMark = st => st === 'x' ? 'q' : st === 'q' ? '' : 'x';
export const markAt = (marks, s) => (marks || []).find(m => m[0] === s)?.[2] || '';
export function setMark(marks, s, e, st) {
  const out = (marks || []).filter(m => m[0] !== s);
  if (st) out.push([s, e, st]);
  return out.sort((a, b) => a[0] - b[0]);
}
/** 내 답안 문서에 이번 답안들을 더한다: 물음마다 최근 10개, 200,000바이트 넘으면 오래된 것부터. */
export function addAnswers(doc0, entries, key, no) {
  let list = [...(doc0?.list || []), ...entries];
  const bySi = {};
  for (let i = list.length - 1; i >= 0; i--) { const si = list[i].si; bySi[si] = (bySi[si] || 0) + 1; if (bySi[si] > 10) list.splice(i, 1); }
  const size = l => new TextEncoder().encode(JSON.stringify({key, no, list: l})).length;
  while (list.length > 1 && size(list) > 200000) list.shift();
  return {key, no, list};
}
/** 물음마다 가장 최근 답안. */
export function lastAnswers(doc) {
  const out = {};
  for (const a of doc?.list || []) if (!out[a.si] || a.at >= out[a.si].at) out[a.si] = a;
  return out;
}
export const hasWrong = doc => Object.values(lastAnswers(doc)).some(a => (a.marks || []).some(m => m[2] === 'x'));
