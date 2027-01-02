/* 고른 시간·일정·답안 표시 규칙(화면과 저장소에 기대지 않는 순수 함수). 개발 규격 4~6장, 10장(시간 단추). */

export const DEF = {
  examDate: '2027-06-05', newPerDay: 10, dayStart: 4, aheadMin: 20,
  aiKey: '', aiModel: 'gemini-3.8-flash', aiFallback: 'gemini-3.5-flash-lite', lastBackupAt: 0,
  blankMode: 'auto' // 빈칸 문항: auto(빈칸을 다 맞힌 다음 회독부터 문장) · blank(항상 빈칸) · sen(항상 문장), 2026-12-17
};
const num = (v, d, lo, hi) => { const x = Number(v); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };

/** 저장된 설정 문서를 빠진 칸은 기본값으로 채워 돌려준다(저장하지 않는다). */
export function normSettings(s) {
  s = s || {};
  return {
    examDate: /^\d{4}-\d{2}-\d{2}$/.test(s.examDate || '') ? s.examDate : DEF.examDate,
    newPerDay: Math.round(num(s.newPerDay, DEF.newPerDay, 0, 100)),
    dayStart: Math.round(num(s.dayStart, 4, 0, 23)), aheadMin: Math.round(num(s.aheadMin, 20, 0, 60)),
    aiKey: typeof s.aiKey === 'string' ? s.aiKey : '', aiModel: (typeof s.aiModel === 'string' && s.aiModel.trim()) || DEF.aiModel,
    aiFallback: typeof s.aiFallback === 'string' ? s.aiFallback.trim() : DEF.aiFallback,
    lastBackupAt: Number(s.lastBackupAt) || 0,
    blankMode: ['auto', 'blank', 'sen'].includes(s.blankMode) ? s.blankMode : DEF.blankMode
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
    // basic.json의 key(핵심어 힌트)는 kword로 옮기고, key는 기록을 잇는 번호(맨 앞 등급을 뺀 번호)로 쓴다.
    for (const q of c.questions || []) qs.push(Object.assign({}, q, {kword: q.key || '', key: keyOf(q.no), ch: {n: i + 1, title: c.title, part: c.part, gong: c.gong}}));
  });
  return qs;
}

/* ---------- 문항 모델(견본 subModel 이음) ---------- */
export const isCommon = q => q.kind === '공통';
export const otherMode = m => m === '지침형' ? '규칙형' : '지침형';
/** 공통 문항을 반대 형(stem_src가 아닌 형)으로 내는가. */
export const isAlt = (q, mode) => isCommon(q) && !!mode && !!q.stem_src && mode !== q.stem_src;
export const stemOf = (q, mode) => isSen(q, mode) ? senStem(q) : (isAlt(q, mode) && q.alt) ? q.alt : q.stem;
/**
 * 핵심어 힌트를 물음마다 나눈다. basic.json의 key 글은 물음이 여럿이면 '물음1 … / 물음2 …'(사이는 ' / ' 또는 ' · ')로 적혀 있다.
 * 공통 문항은 다른 형의 조각([규]·'규칙 ' 또는 [지]·'지침 '으로 시작)을 뺀다.
 */
/** 공통 문항 힌트에서 다른 형의 조각('[규]'·'규칙 ' 또는 '[지]'·'지침 '으로 시작)을 뺀다. */
const dropOther = (part, mode) => { const re = mode === '지침형' ? /^(\[규\]|규칙\s)/ : /^(\[지\]|지침\s)/; return part.split(/\s+\/\s+/).filter(p => !re.test(p)).join(' / '); };
export function kwordOf(q, si, mode) {
  const t = String(q.kword || '');
  let part = t;
  if (q.subs.length > 1) {
    const re = /(?:^|\s+[\/·]\s+)물음\s*(\d+)\s*/g, idx = []; let m;
    while ((m = re.exec(t))) idx.push({n: +m[1], s: m.index, e: re.lastIndex});
    const hit = idx.find(x => x.n === si + 1);
    if (hit) { const nx = idx.find(x => x.s > hit.s); part = t.slice(hit.e, nx ? nx.s : t.length).trim(); }
    else if (idx.length) part = '';
  }
  if (isCommon(q) && mode) part = dropOther(part, mode);
  return part;
}
/**
 * 두문자 힌트를 물음마다 나눈다. 물음이 여럿인 문항의 mnem 글은 '물음1 … / 물음1·2 … / 물음3 …'처럼 적혀 있고,
 * 표시 뒤부터 다음 표시 앞까지가 그 물음 몫이다(여러 물음에 함께 쓰는 조각은 '물음1·2'). 표시가 없으면 문항 전체를 보인다.
 * 공통 문항은 다른 형의 조각([규]·'규칙 ' 또는 [지]·'지침 '으로 시작)을 뺀다.
 */
export function mnemOf(q, si, mode) {
  const t = String(q.mnem || '');
  let part = t;
  if (q.subs.length > 1) {
    const re = /(?:^|\s+\/\s+)물음\s*(\d+(?:\s*·\s*\d+)*)\s*/g, idx = []; let m;
    while ((m = re.exec(t))) idx.push({ns: m[1].split('·').map(x => +x.trim()), s: m.index, e: re.lastIndex});
    if (idx.length) {
      const head = t.slice(0, idx[0].s).trim(); // 표시 앞 글(있으면 모든 물음 몫)
      part = [head, ...idx.map((x, i) => x.ns.includes(si + 1) ? t.slice(x.e, i + 1 < idx.length ? idx[i + 1].s : t.length).trim() : '')].filter(Boolean).join(' / ');
    }
  }
  if (isCommon(q) && mode) part = dropOther(part, mode);
  return part;
}
/** 내가 고친 힌트를 두는 자리(note 문서의 hints 칸). 물음마다, 공통 문항은 형마다 따로. */
export const hintKey = (q, si, mode) => isCommon(q) ? si + ':' + (mode || '규칙형') : String(si);
export const subQ = (q, si, mode) => { const s = q.subs[si]; return (isAlt(q, mode) && s.alt_q) ? s.alt_q : s.q; };

/**
 * 물음 하나의 정답 모델. skip(note.skip, '안 외움' 표시한 항목 열쇠)을 주면 그 항목에 sk를 달고
 * rel(셀 항목)·req·n에서 뺀다. all = 빼기 전 rel(첫 글자 힌트에서 괄호로 보임), nsk = 뺀 수.
 */
export function subModel(q, si, mode, skip) {
  const s = q.subs[si], groups = [];
  let rel, cap;
  if (isSen(q, mode)) { // 빈칸 문항을 문장으로: 지문 줄마다 한 항목(빈칸을 채운 글, 빈칸 자리는 parts로 굵게)
    const L = lineItems(q, si);
    groups.push({tag: 'ans', title: '정답', items: L});
    return skipped({label: s.label, q: '', groups, rel: L, sen: true}, Infinity, skip);
  }
  if (s.common) {
    const side = mode === '지침형' ? 'ji' : 'kyu', other = side === 'ji' ? 'kyu' : 'ji';
    const mk = (arr, g) => (arr || []).map((a, k) => ({id: si + '-' + g + '-' + k, t: a.t, r: a.r, n: a.n || ''}));
    const nm = {kyu: '[규] 기준규칙에만', ji: '[지] 지침에만'};
    // 공통 항목: 지침형이면 지침 원문 문구(tj)가 있으면 그것을 정답으로, 다른 쪽 문구는 o(비교용). k0 = 항목 메모·놓친 항목 열쇠(규칙 문구, 형과 상관없이 같음)
    const C = (s.common || []).map((a, k) => {
      const ji = side === 'ji' && !!a.tj;
      return {id: si + '-c-' + k, t: ji ? a.tj : a.t, k0: a.t, o: a.tj ? (ji ? a.t : a.tj) : '', ol: a.tj ? (ji ? '규칙' : '지침') : '', r: a.r, n: a.n || '', numd: !!a.numd};
    });
    const K = mk(s[side], side[0]), O = mk(s[other], other[0]);
    groups.push({tag: 'com', title: '공통', items: C});
    groups.push({tag: side, title: nm[side], items: K, none: s[side + '_none']});
    groups.push({tag: other, title: nm[other], items: O, dim: true, note: (other === 'ji' ? '지침형' : '규칙형') + '일 때 쓰는 항목'});
    rel = C.concat(K);
    cap = (isAlt(q, mode) && s.alt_n) ? s.alt_n : (s.n || Infinity);
  } else {
    const A = (s.answer || []).map((a, k) => ({id: si + '-a-' + k, t: a.t, r: a.r}));
    const X = (s.extra || []).map((a, k) => ({id: si + '-x-' + k, t: a.t, r: a.r}));
    groups.push({tag: 'ans', title: '정답', items: A});
    if (X.length) groups.push({tag: 'ext', title: '다른 정답', items: X, fold: true});
    rel = s.n ? A.concat(X) : A;
    cap = s.n || Infinity;
  }
  return skipped({label: s.label, q: subQ(q, si, mode), groups, rel}, cap, skip);
}
/** '안 외움' 항목을 빼고 req·n을 정한다. n: 셀 항목보다 적게 써도 될 때 그 수('N가지만 쓰면 됨'), 아니면 0. */
function skipped(m, cap, skip) {
  if (skip) for (const g of m.groups) for (const it of g.items) if (skip[imKey(it)]) it.sk = true;
  const all = m.rel, rel = skip ? all.filter(it => !it.sk) : all, req = Math.min(cap, rel.length);
  return Object.assign(m, {all, rel, req, n: req < rel.length ? req : 0, nsk: all.length - rel.length});
}
/** 항목 메모·놓친 항목·안 외움의 열쇠: 항목 글 앞 40자(공통 항목은 형과 상관없이 규칙 문구). */
export const imKey = it => (it.k0 || it.t).slice(0, 40);
/* ---------- 안 외움(사용자 2026-12-28 23:08 KST 질문 → 계획 → 23:14 '좋아 진행해') ----------
   정답 항목(빈칸 문항은 빈칸, 문장으로 풀 때는 줄)에 '안 외워도 됨' 표시. 지우지 않고 회색으로 보이며 기억함 셈·놓친 항목·AI 채점에서만 빠진다.
   note.skip = {항목 열쇠(imKey): 1}. 열쇠가 항목 메모와 같아 공통 항목은 형과 상관없이 하나이고, 문항 파일을 다시 불러와도 spaceMigrate가 옮긴다. */
export const skipOf = n => (n && n.skip && typeof n.skip === 'object' && !Array.isArray(n.skip)) ? n.skip : null;
/** 빈칸 문항에서 '안 외움'인 빈칸 글자(빈칸 항목 'ㄱ: 답'의 열쇠가 skip에 있으면). 지문 빈칸을 회색으로 그릴 때 쓴다. */
export function skipLetters(q, skip) {
  const out = new Set();
  if (!skip || !isBlank(q)) return out;
  for (const a of q.subs?.[0]?.answer || []) { const m = /^([ㄱ-ㅎ])\s*:/.exec(a.t); if (m && skip[imKey(a)]) out.add(m[1]); }
  return out;
}
/* ---------- 형광펜(사용자 2027-01-02 13:26 KST 질문 → 계획 → 13:29 '진행해') ----------
   단답형·논술형 정답 항목에서 외울 말을 골라 진한 노란색으로. note.hl = {항목 열쇠(imKey): [{t: 문구, n: 그 글에서 몇째로 나온 것(0부터), c: 'g'면 옅은 초록(없으면 노랑)}]}.
   초록은 2027-01-02 13:56 KST 질문 → 계획 → 13:57 '좋아 진행해'.
   자리 대신 문구로 적어 두어 띄어쓰기나 앞뒤 글이 바뀌어도 다시 찾는다. 못 찾은 문구(공통 항목의 다른 형 글 등)는 안 보일 뿐 지우지 않는다.
   셈·놓친 항목·AI 채점·힌트에는 쓰지 않는다. */
export const hlOf = n => (n && n.hl && typeof n.hl === 'object' && !Array.isArray(n.hl)) ? n.hl : null;
/** 글 t에서 문구 ph가 나오는 자리 [s, e) 목록(띄어쓰기 무시, 겹치는 자리도 셈). */
function hlFinds(t, ph) {
  const out = [];
  if (!String(ph ?? '').replace(/\s+/g, '')) return out;
  const re = ubRe(ph);
  let m;
  while ((m = re.exec(t))) { out.push([m.index, m.index + m[0].length]); re.lastIndex = m.index + 1; }
  return out;
}
const hlC = h => h?.c === 'g' ? {c: 'g'} : {};
const hlItem = (t, s, e, c) => { const ph = t.slice(s, e); return {t: ph, n: Math.max(0, hlFinds(t, ph).findIndex(f => f[0] === s)), ...hlC({c})}; };
/** 글 t에서 칠할 자리 [{i: list 번호, s, e, c: 초록이면 'g'}](앞에서부터). 적어 둔 몇째 자리가 없으면 다른 자리, 이미 칠한 곳과 겹치면 다음 자리. */
export function hlPlace(t, list) {
  const P = [];
  (Array.isArray(list) ? list : []).forEach((h, i) => {
    const f = hlFinds(t, h?.t), c = f[h?.n] ? [f[h.n], ...f] : f, r = c.find(([s, e]) => !P.some(p => s < p.e && p.s < e));
    if (r) P.push({i, s: r[0], e: r[1], ...hlC(h)});
  });
  return P.sort((a, b) => a.s - b.s);
}
/** 글 t의 [s, e)를 색 c('' 노랑, 'g' 초록)로 칠한 새 목록. 같은 색과 겹치면 하나로 잇고, 다른 색과 겹치면 겹친 데만 이 색으로 바꾼다(나머지는 그 색 그대로). 빈칸뿐이면 null. */
export function hlAdd(t, list, s, e, c = '') {
  const hit = hlPlace(t, list).filter(p => s < p.e && p.s < e);
  for (const p of hit) if ((p.c || '') === c) { s = Math.min(s, p.s); e = Math.max(e, p.e); }
  while (s < e && /\s/.test(t[s])) s++;
  while (e > s && /\s/.test(t[e - 1])) e--;
  if (s >= e) return null;
  const drop = new Set(), rest = [];
  for (const p of hit) {
    if (!(s < p.e && p.s < e)) continue; // 앞뒤 빈칸을 빼고 나니 안 겹침
    drop.add(p.i);
    for (let [a, b] of [[p.s, s], [e, p.e]]) { while (a < b && /\s/.test(t[a])) a++; while (b > a && /\s/.test(t[b - 1])) b--; if (a < b) rest.push(hlItem(t, a, b, p.c)); }
  }
  return [...(list || []).filter((_, i) => !drop.has(i)), ...rest, hlItem(t, s, e, c)];
}
/** 글 t의 i째 글자가 든 낱말 [s, e). 띄어쓰기·가운뎃점·괄호·쉼표에서 끊고, 숫자 사이의 , / : ~ 는 잇는다. 낱말이 없으면 null. */
export function hlWord(t, i) {
  const cut = k => /[\s·ㆍ‧∙、()[\]{}「」『』“”‘’"';?!…]/.test(t[k]) || (/[,/:~]/.test(t[k]) && !(/\d/.test(t[k - 1] || '') && /\d/.test(t[k + 1] || '')));
  if (!(i >= 0 && i < t.length)) return null;
  if (cut(i)) { if (i > 0 && !cut(i - 1)) i--; else if (i + 1 < t.length && !cut(i + 1)) i++; else return null; }
  let s = i, e = i + 1;
  while (s > 0 && !cut(s - 1)) s--;
  while (e < t.length && !cut(e)) e++;
  while (e - 1 > s && t[e - 1] === '.') e--;
  return [s, e];
}
/**
 * 글 t의 [s, e)를 문지른 뒤의 목록(사용자 2027-01-02 13:45 KST '줄이려고 문지르면 안줄어들어'). 바뀔 것이 없으면 null.
 * 새로 칠할 글자가 있으면 hlAdd. 칠한 한 곳 안만 문지르면 줄이기: 끝까지 문지르면 그만큼 지우고(작업[을] → 작업), 아니면 문지른 데만 남긴다([작업]을 → 작업).
 * 다른 색 위를 문지르면 줄이기가 아니라 그 부분의 색 바꾸기(hlAdd).
 * touch: 손가락은 첫 글자를 놓치기 쉬워 낱말 머리에 맞추고, 끝을 지우다 띄어쓰기 너머 한 글자까지 넘친 것은 안 센다.
 */
export function hlDrag(t, list, s, e, touch, c = '') {
  const hit = hlPlace(t, list).filter(p => (p.c || '') === c && s < p.e && p.s < e), p = hit[0];
  const snap = x => { const w = touch ? hlWord(t, x) : null; return w && x - w[0] === 1 ? w[0] : x; };
  if (hit.length !== 1 || t.slice(s, p.s).trim()) return hlAdd(t, list, snap(s), e, c);
  const over = t.slice(p.e, e);
  if (over.trim() && !(touch && s > p.s && /^\s/.test(over) && over.trim().length < 2)) return hlAdd(t, list, snap(s), e, c);
  const tail = e >= p.e;
  let a = tail ? p.s : Math.max(p.s, snap(s)), b = tail ? s : e;
  while (a < b && /\s/.test(t[a])) a++;
  while (b > a && /\s/.test(t[b - 1])) b--;
  if (b <= a || (a === p.s && b === p.e)) return null;
  return list.map((x, i) => i === p.i ? hlItem(t, a, b, c) : x);
}
/* 톡 눌러 칠할 때 낱말 끝 조사 빼기. 늘 조사인 것은 바로, 낱말 끝일 수도 있는 것(높이·전문가·경사로)은 뺀 말이 문항 글에 따로 나올 때만. */
const JOSA = /(?:으로부터|로부터|으로써|으로서|에서는|에서의|에서도|에게는|에는|에서|에게|으로|까지|부터|에)$/, JOSA1 = /[은는이가의과와]$/;
const NOJOSA = new Set(['마을', '가을', '전문가']), VERB = /[있없않받같맞높낮넓좁깊했였았었겠졌됐갔왔놓넣얻읽찾잃닫막묶끊남넘]$/;
/** 문항 글에 따로 떨어져 나오거나 '를'이 붙어 나온 말 모음(조사를 떼도 되는지 볼 때). */
export function wordSet(qs) {
  const W = new Set(), add = t => { for (const w of String(t || '').split(/[^가-힣A-Za-z0-9]+/)) if (w.length > 1) { W.add(w); if (w.length > 2 && w.endsWith('를')) W.add(w.slice(0, -1)); } };
  for (const q of qs || []) { add(q.stem); (q.passage || []).forEach(add); for (const s of q.subs || []) { add(s.q); for (const f of ANS_F) for (const a of s[f] || []) add(a.t); } }
  return W;
}
/** 낱말 [s, e)에서 끝 조사를 뺀 [s, e). words: wordSet 결과. */
export function hlStem(t, [s, e], words) {
  const w = t.slice(s, e), cut = n => [s, e - n], m = JOSA.exec(w);
  if (NOJOSA.has(w) || !/[가-힣]$/.test(w)) return [s, e];
  if (w.length > 1 && w.endsWith('를')) return cut(1);
  if (w.length > 1 && w.endsWith('을') && !VERB.test(w.slice(0, -1))) return cut(1);
  if (m && w.length - m[0].length > 1) return cut(m[0].length);
  if (JOSA1.test(w) && w.length > 2 && words?.has(w.slice(0, -1))) return cut(1);
  return [s, e];
}
/** 새 문항 파일: 열쇠(글 앞 40자)가 없어진 칠을, 새로 생긴 항목 가운데 그 문구가 가장 많이 든 항목으로 옮긴다. 바뀐 것이 없으면 null. */
function hlMove(hl, oq, nq) {
  if (!hl) return null;
  const items = q => (q.subs || []).flatMap(s => ANS_F.flatMap(f => (s?.[f] || []).map(a => a.t))), ot = new Set(items(oq).map(t => t.slice(0, 40)));
  const nt = items(nq), nk = new Set(nt.map(t => t.slice(0, 40))), cand = nt.filter(t => !ot.has(t.slice(0, 40)));
  const out = Object.assign({}, hl);
  let ch = false;
  for (const k of Object.keys(hl)) {
    if (nk.has(k) || !ot.has(k)) continue;
    let best = null, bn = 0;
    for (const t of cand) { const c = hlPlace(t, hl[k]).length; if (c > bn && !out[t.slice(0, 40)]) { best = t; bn = c; } }
    if (best) { out[best.slice(0, 40)] = hl[k]; delete out[k]; ch = true; }
  }
  return ch ? out : null;
}
/* ---------- 체크(선택) ---------- */
export const hitsOf = (checks, m) => m.rel.filter(it => checks[it.id]).length;
/**
 * 체크한 물음만 센 기억함과 놓친 항목(앞 40자). ck: {물음 번호: true}(항목을 눌렀거나 AI 채점한 물음).
 * 체크한 물음이 없으면 null: 고른 시간만 기록하고 놓친 항목은 세지 않는다. skip: '안 외움' 항목은 셈과 놓친 항목에서 뺀다.
 */
export function checkTally(q, mode, checks, ck, skip) {
  let need = 0, got = 0;
  const missed = [];
  for (let si = 0; si < q.subs.length; si++) {
    if (!ck?.[si]) continue;
    const m = subModel(q, si, mode, skip);
    need += m.req; got += Math.min(hitsOf(checks, m), m.req);
    for (const it of m.rel.slice(0, 40)) if (!checks[it.id]) missed.push(imKey(it));
  }
  return need ? {got, need, missed} : null;
}

/* ---------- 고른 시간(2026-12-13 사용자 결정: ○△× 판정 없이, 다시 볼 시간을 고르는 것이 곧 평가) ---------- */
/** 0 = 분·시간 단위(오늘 다시, dueAt 시각부터), -1 = 날 단위(due 날 하루 시작 시각부터). */
export const stepOf = r => Number.isInteger(r?.step) ? r.step : -1;
export const dueAtOf = (r, ds) => Number.isFinite(r?.dueAt) ? r.dueAt : r?.due ? dayStartMs(r.due, ds) : 0;
export const isNewRec = r => !r || !r.reps;
const LEGACY_P = {x: 10, t: 1440, o: 4320}; // ○△× 시절 기록(v)을 세 묶음으로 볼 때만 씀
/** 기록 한 줄(hist·r3·답안·끝 화면)의 고른 시간(분). 없으면 null. */
export const pOf = h => h == null ? null : Number.isFinite(h.p) ? h.p : (LEGACY_P[h.v] ?? null);
/** 세 묶음: now 오늘 다시(1일 미만), tmr 내일(1일), later 그 뒤(2일 이상). */
export const bucketOf = p => p == null ? '' : p < 1440 ? 'now' : p < 2880 ? 'tmr' : 'later';
export const BUCKET = {now: '오늘 다시', tmr: '내일', later: '그 뒤'};
/** 고른 시간 글: 10분, 1시간, 1.5시간, 1일, 5일, 1주, 2주. */
export function pickLabel(p) {
  if (p == null) return '';
  if (p < 60) return p + '분';
  if (p < 1440) return (p % 60 ? (p / 60).toFixed(1).replace(/\.0$/, '') : p / 60) + '시간';
  const d = Math.round(p / 1440);
  return d === 7 ? '1주' : d === 14 ? '2주' : d + '일';
}
function histEntry(today, ctx) {
  const h = {d: today, hint: !!ctx.hint, ai: !!ctx.ai, mode: ctx.mode || ''};
  if (ctx.ck) { h.got = ctx.ck.got; h.need = ctx.ck.need; }
  if (ctx.drill) h.drill = ctx.drill;
  return h;
}
function baseRec(rec0, ctx) {
  const {q, now} = ctx, r = Object.assign({}, rec0 || {});
  for (const k of ['v', 'drillDay', 'drillBase', 'fixIv', 'ivMul', 'steps']) delete r[k]; // 옛 판정·간격 칸
  delete r.pass; // 패스 표시는 그 문항을 풀면 없어짐(2026-12-29)
  r.key = q.key || keyOf(q.no); r.no = q.no; r.at = now; r.mode = ctx.mode || '';
  const fp = fpOf(q);
  const miss = (rec0?.fp && rec0.fp !== fp) ? {} : Object.assign({}, rec0?.miss || {});
  for (const k of ctx.ck?.missed || []) miss[k] = (miss[k] || 0) + 1;
  r.miss = miss; r.fp = fp;
  return r;
}
/**
 * 고른 시간을 적용한 새 기록(저장은 부르는 쪽).
 * pick: {min: 분} | {day: 날 수} | {date: 'YYYY-MM-DD'}. 1일(1440분) 이상인 분은 날로 바꾼다.
 * ctx: {q, now, set(normSettings), ck: checkTally 결과 또는 null, hint, ai, mode, drill: 회차 번호 또는 null}
 * 분·시간은 지금부터, 날은 그날 하루 시작 시각부터. 시험일 전날을 넘기지 않고, 날은 적어도 내일.
 */
export function applyPick(rec0, pick, ctx) {
  const {now, set} = ctx, ds = set.dayStart, today = dayOf(now, ds), r = baseRec(rec0, ctx);
  if (pick.min >= 1440) pick = {day: Math.round(pick.min / 1440)};
  let p;
  if (pick.min > 0) { p = Math.round(pick.min); r.step = 0; r.iv = 0; r.dueAt = now + p * 60000; }
  else {
    let d = pick.date || addDays(today, Math.max(1, Math.round(pick.day || 1)));
    if (diffDays(d, set.examDate) <= 0) d = addDays(set.examDate, -1);
    if (diffDays(today, d) < 1) d = addDays(today, 1);
    r.step = -1; r.iv = diffDays(today, d); r.dueAt = dayStartMs(d, ds); p = r.iv * 1440;
  }
  r.due = dayOf(r.dueAt, ds); r.p = p; r.reps = (rec0?.reps || 0) + 1;
  const h = histEntry(today, ctx); h.p = p;
  r.hist = [...(rec0?.hist || []), h].slice(-40);
  markDay(r, rec0, today, p);
  return r;
}
/** 오늘 반복 묶음의 마지막이 아닌 회차: 공부한 기록만 남기고 일정(due·dueAt·reps)은 그대로 둔다. */
export function applyRound(rec0, ctx) {
  const r = baseRec(rec0, ctx), today = dayOf(ctx.now, ctx.set.dayStart);
  r.hist = [...(rec0?.hist || []), histEntry(today, ctx)].slice(-40);
  markDay(r, rec0, today, null);
  return r;
}
/**
 * 골라 보기 묶음 순서(사용자 요청 2026-12-14: 나갔다 다시 풀면 이어서). 오늘(하루 시작 기준) 이미 본 문항은 맨 뒤로 보내고,
 * 그 안에서는 먼저 본 것부터(기록 at). 나머지는 고른 순서 그대로. moved = 뒤로 보낸 수.
 */
export function resumeOrder(keys, recs, today, ds = 0) {
  const seen = k => (recs[k]?.hist || []).some(h => h.d === today), pas = k => !seen(k) && passedOn(recs[k], today, ds);
  const rest = keys.filter(k => !seen(k) && !pas(k)), done = keys.filter(seen).sort((x, y) => (recs[x]?.at || 0) - (recs[y]?.at || 0));
  const passed = keys.filter(pas).sort((x, y) => recs[x].pass - recs[y].pass); // 오늘 패스한 문항(2026-12-29): 안 본 것 다음, 본 것 앞
  return {keys: [...rest, ...passed, ...done], moved: done.length, passed: passed.length};
}
/* ---------- 회독(사용자 결정 2026-12-17: 공부한 날로 하루 한 번만 세고, 현황은 10회독까지) ---------- */
export const ROUNDS = 10;
/**
 * 공부한 날: rd = 처음 ROUNDS일의 {d, p}(p = 그날 처음 고른 시간, 반복 묶음 회차만 한 날은 null),
 * nd = 공부한 날 수(= 회독 수), ld = 마지막으로 공부한 날(하루 시작 기준). 시간을 고르거나 반복 묶음 회차를 하면 그날 공부한 것.
 * 옛 기록(rd 없음)은 r3(처음 3일)과 hist(최근 40번)의 날짜를 합쳐 센다. 새 기록이라도 옛 판 기기가 쓴 날은 hist에서 ld 뒤 날짜로 채운다.
 */
export function daysOf(rec) {
  const H = rec?.hist || [];
  const firstP = d => { for (const h of H) if (h.d === d && pOf(h) != null) return pOf(h); return null; };
  if (Array.isArray(rec?.rd)) {
    const rd = rec.rd.map(x => ({d: x.d, p: x.p ?? null}));
    let nd = Math.max(rec.nd || 0, rd.length), ld = rec.ld || rd.at(-1)?.d || '';
    for (const d of [...new Set(H.map(h => h.d))].filter(d => d && d > ld).sort()) { nd++; if (rd.length < ROUNDS) rd.push({d, p: firstP(d)}); ld = d; }
    return {rd, nd, ld};
  }
  const m = new Map();
  for (const x of Array.isArray(rec?.r3) ? rec.r3 : []) if (x?.d && !m.has(x.d)) m.set(x.d, pOf(x));
  for (const h of H) {
    if (!h?.d) continue;
    const p = pOf(h);
    if (!m.has(h.d)) m.set(h.d, p); else if (m.get(h.d) == null && p != null) m.set(h.d, p);
  }
  const ds = [...m.keys()].sort();
  return {rd: ds.slice(0, ROUNDS).map(d => ({d, p: m.get(d)})), nd: ds.length, ld: ds.at(-1) || ''};
}
/** 기록에 그날 공부를 더한다: 새 날이면 회독 수 +1(같은 날은 몇 번을 봐도 한 번), 그날 첫 시간은 처음 고른 것. 옛 r3 칸은 rd로 바뀌어 지운다. */
function markDay(r, rec0, today, p) {
  const D = daysOf(rec0), rd = D.rd;
  let {nd, ld} = D;
  if (!ld || today > ld) { nd++; ld = today; if (rd.length < ROUNDS) rd.push({d: today, p}); }
  else { const e = rd.find(x => x.d === today); if (e && e.p == null && p != null) e.p = p; }
  r.rd = rd; r.nd = nd; r.ld = ld; delete r.r3;
}
/** 지금 보는 문항이 몇 회독째인지: 오늘 이미 공부했으면 공부한 날 수, 아니면 하나 더(새 문항은 1). */
export function roundNow(rec, today) { const D = daysOf(rec); return D.ld === today ? D.nd : D.nd + 1; }
/** 'N가지만 쓰면 되는' 물음을 제미나이에게 물을 때 붙이는 글(사용자 2027-01-02 15:45 KST 'N가지만 쓰면 돼'라고만 하니 아무거나 N개만 설명함 → 계획 → 15:59 '좋아 진행해').
 *  시험에서 쓸 개수와 공부할 개수(전부)를 나눠 적는다. m은 subModel 결과. 다 써야 하는 물음이면 ''. AI 채점 글(buildPrompt)에는 쓰지 않는다. */
export const askAllText = m => m.n ? `\n시험에서는 모범답안 ${m.rel.length}개 항목 중 ${m.req}가지만 쓰면 돼. 하지만 지금은 공부용이니 ${m.req}가지만 고르지 말고 ${m.rel.length}개 항목을 하나도 빠뜨리지 말고 모두 설명해 줘.`
  + ` 비슷한 항목끼리 묶어 주고, 마지막에 외우기 쉬운 ${m.req}가지를 골라 이유와 함께 추천해 줘.` : '';
/** 같은 물음의 그림 규칙 한 줄. */
export const drawAllText = m => m.n ? `\n- 모범답안 ${m.rel.length}개 항목을 묶음별로 나눠 빠짐없이 모두 넣어 줘.` : '';
/** 빈칸 지문을 정답으로 채운 줄(제미나이에게 보낼 글). 빈칸 문항이 아니면 []. */
/** 빈칸 정답 {ㄱ: '답', …}(정답 항목 'ㄱ: 답'에서). */
export function blankAns(q) {
  const ans = {};
  for (const a of q?.subs?.[0]?.answer || []) { const m = /^([ㄱ-ㅎ])\s*:\s*(.*)$/.exec(a.t); if (m) ans[m[1]] = m[2]; }
  return ans;
}
export function fillPassage(q) {
  if (!Array.isArray(q?.passage)) return [];
  const ans = blankAns(q);
  return q.passage.map(line => line.replace(/\(\s*([ㄱ-ㅎ])\s*\)/g, (x, L) => ans[L] != null ? ans[L] : x));
}

/* ---------- 빈칸 문항 '문장으로 풀기'(사용자 2026-12-17 22:58 KST 제작 지시) ----------
 * 빈칸만 외우면 같은 조문이 나열·논술형으로 나올 때 문장을 못 쓸 수 있어, 지문을 가리고 주제와 줄 수만 보고 문장으로 쓴다.
 * mode 값 '문장'으로 나타낸다(빈칸 문항은 공통 문항이 아니라 규칙형·지침형 mode를 쓰지 않음). 기록은 같은 문항 하나(hist mode '문장'). */
export const SEN = '문장';
export const isBlank = q => !!q && q.qtype === '단답형(빈칸)' && Array.isArray(q.passage) && q.passage.length > 0;
export const isSen = (q, mode) => mode === SEN && isBlank(q);
/** 지문 줄마다 빈칸을 채운 글 t, 조각 parts [[글, 빈칸 자리였나]], 채운 말 b. 줄 앞 '○ '는 뺀다(①·가.·1.은 둠). */
export function senLines(q) {
  if (!isBlank(q)) return [];
  const ans = blankAns(q);
  return q.passage.map(line => {
    const src = String(line).replace(/^\s*○\s*/, ''), parts = [], b = [], re = /\(\s*([ㄱ-ㅎ])\s*\)/g;
    let pos = 0, m;
    while ((m = re.exec(src))) {
      if (m.index > pos) parts.push([src.slice(pos, m.index), false]);
      const v = ans[m[1]];
      if (v != null) { parts.push([v, true, m[1]]); b.push(v); } else parts.push([m[0], false]); // 셋째 칸 = 빈칸 글자(내 빈칸 그리기에 씀)
      pos = re.lastIndex;
    }
    if (pos < src.length) parts.push([src.slice(pos), false]);
    return {t: parts.map(x => x[0]).join(''), parts, b};
  });
}
/** 문장 풀기 문제 글: '…에 관한 내용이다. ( )에 들어갈 알맞은 말을 쓰시오.' → '…에 관한 내용을 N가지 쓰시오.'(순서는 'N단계로'). */
/**
 * 빈칸 문항의 문장(줄) 항목: 문장으로 풀기의 정답 줄이자 문장 메모 자리(빈칸으로 풀 때도, 사용자 2026-12-18 '제작해').
 * {id si-l-k, t 빈칸을 채운 줄, parts, b, old}. old = 이 줄에 처음 나오는 빈칸 글자와 그 빈칸 항목('ㄱ: 답')의
 * 옛 항목 메모 열쇠 [[글자, 열쇠]]. 예전에는 항목 메모가 빈칸마다였어서, 그 메모를 이 줄에 붙여 보인다.
 */
export function lineItems(q, si = 0) {
  if (!isBlank(q)) return [];
  const ok = {}, seen = new Set();
  for (const a of q.subs?.[0]?.answer || []) { const m = /^([ㄱ-ㅎ])\s*:/.exec(a.t); if (m && !ok[m[1]]) ok[m[1]] = imKey(a); }
  return senLines(q).map((x, k) => {
    const old = [];
    for (const m of String(q.passage[k]).matchAll(/\(\s*([ㄱ-ㅎ])\s*\)/g)) if (ok[m[1]] && !seen.has(m[1])) { seen.add(m[1]); old.push([m[1], ok[m[1]]]); }
    return {id: si + '-l-' + k, t: x.t, parts: x.parts, b: x.b, r: '', old};
  });
}
/** 항목 메모 글. 문장 항목(old가 있음)은 문장 메모에 그 줄의 옛 빈칸 메모를 '(ㄱ) …'로 이어 붙인다(고쳐 저장하면 문장 메모 하나가 됨). */
export function itemMemo(items, it) {
  const v = items?.[imKey(it)] || '';
  if (!it?.old?.length) return v;
  return [v, ...it.old.filter(([, k]) => items?.[k]).map(([L, k]) => '(' + L + ') ' + items[k])].filter(Boolean).join(' / ');
}
export function senStem(q) {
  const n = (q.passage || []).length, s = String(q.stem || '');
  const m = /(\S+)이다\.\s*\(\s*\)\s*에\s*들어갈[^.]*?쓰시오\.\s*/.exec(s);
  if (!m) return (q.topic ? q.topic + '에 관한 내용을 ' : '내용을 ') + n + '가지 쓰시오.';
  const w = m[1], c = w.charCodeAt(w.length - 1), jong = c >= 0xAC00 && c <= 0xD7A3 && (c - 0xAC00) % 28 !== 0;
  const rest = s.slice(m.index + m[0].length).trim();
  return s.slice(0, m.index) + w + (jong ? '을 ' : '를 ') + n + (/순서$/.test(w) ? '단계로' : '가지') + ' 쓰시오.' + (rest ? ' ' + rest : '');
}
/** 빈칸 문항을 문장으로 낼까. pref: 'sen' 항상 · 'blank' 안 함 · 'auto' 빈칸으로 다 맞힌 날(체크·AI 채점 기록)이 오늘 전에 있으면(다음 회독부터). */
export function senAuto(pref, rec, today) {
  if (pref === 'sen') return true;
  if (pref === 'blank') return false;
  return (rec?.hist || []).some(h => h && h.mode !== SEN && h.need > 0 && h.got >= h.need && h.d && h.d < today);
}
/** 줄 앞 대상 표시를 뗀 글(해체 문항 '(팽창제) …'과 같은 꼴, 빈칸 11문항 2026-12-20). 문장 줄은 빈칸을 채운 글이라 '( ㄱ )'는 없다. */
const unlab = s => String(s ?? '').replace(/^\s*\([^()]{1,20}\)\s*/, '');
/** 문장 풀기 힌트: 줄마다 첫머리(대상 표시가 있으면 그 표시 + 머리표와 낱말 둘), 빈칸이던 말(줄 순서, 겹치면 한 번). */
export function senHints(q) {
  const L = senLines(q), seen = new Set(), words = [];
  for (const x of L) for (const w of x.b) if (!seen.has(w)) { seen.add(w); words.push(w); }
  const heads = L.map(x => { const t = unlab(x.t), lab = x.t.slice(0, x.t.length - t.length), w = t.split(/\s+/).filter(Boolean), k = /^([①-⑳]|[가-힣]\.|\d+\.)$/.test(w[0] || '') ? 3 : 2; return lab + w.slice(0, k).join(' ') + (w.length > k ? '…' : ''); });
  return {heads, words};
}
/* ---------- 내 빈칸(사용자 2026-12-20 23:54 KST '제작진행해줘') ----------
   빈칸 문항 지문에서 고른 문구를 내 빈칸으로. note.ub = [{k: 줄 번호(0부터), t: 문구, n: 그 줄에서 몇째로 나온 것(0부터)}].
   문제집 데이터·정답 항목·기록(fp·체크·AI 채점)은 그대로이고, 눌러서 떠올려 보는 용도. 띄어쓰기는 무시하고 찾고, 그 줄에 없으면 다른 줄에서 찾는다. */
export const UB_MAX = 80;
const fillRanges = parts => { let p = 0; const r = []; for (const [t, f] of parts || []) { if (f) r.push([p, p + t.length]); p += t.length; } return r; };
const ubRe = t => new RegExp([...String(t).replace(/\s+/g, '')].map(ch => ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*'), 'g');
/** 줄 x(senLines 한 줄)에서 문구 t가 나오는 자리 [s, e) 목록(원래 빈칸과 겹치는 것은 뺌). */
function ubFinds(x, t) {
  const out = [];
  if (!x || !String(t ?? '').replace(/\s+/g, '')) return out;
  const F = fillRanges(x.parts), re = ubRe(t);
  let m;
  while ((m = re.exec(x.t))) { const s = m.index, e = s + m[0].length; if (!F.some(([a, b]) => s < b && a < e)) out.push([s, e]); }
  return out;
}
/** 내 빈칸 자리: {lines: 줄마다 [{i, s, e, no}], miss: 못 찾은 ub 번호, no: {ub 번호: 보이는 번호}}. 보이는 번호는 줄·자리 순으로 1부터. 겹치면 먼저 놓인 것이 이김. */
export function ubPlace(q, ub) {
  const L = senLines(q), lines = L.map(() => []), miss = [], no = {};
  (ub || []).forEach((u, i) => {
    const tryLine = (k, pref) => { const f = ubFinds(L[k], u?.t), c = pref != null && f[pref] ? [f[pref], ...f] : f; for (const [s, e] of c) if (!lines[k].some(y => s < y.e && y.s < e)) return [s, e]; return null; };
    let k = Number.isInteger(u?.k) && L[u.k] ? u.k : -1, hit = k >= 0 ? tryLine(k, u.n || 0) : null;
    for (let j = 0; !hit && j < L.length; j++) if (j !== k) { hit = tryLine(j, null); if (hit) k = j; }
    if (hit) lines[k].push({i, s: hit[0], e: hit[1]}); else miss.push(i);
  });
  let c = 0;
  lines.forEach(a => { a.sort((x, y) => x.s - y.s); a.forEach(x => { x.no = ++c; no[x.i] = c; }); });
  return {lines, miss, no};
}
/** 내 빈칸을 문장(줄)마다 모은다: [{k, items: [{i, no, t}]}], 줄 순서·줄 안은 번호 순, 못 찾은 것은 맨 끝 k = -1(no 0).
 *  메모 창 목록과 보기 화면을 문장마다 한 줄로 줄여 보이는 데 씀(사용자 2026-12-22 '좋아 진행해'). */
export function ubGroups(q, ub) {
  const U = ub || [], P = ubPlace(q, U), out = [];
  P.lines.forEach((a, k) => { if (a.length) out.push({k, items: a.map(x => ({i: x.i, no: x.no, t: U[x.i].t}))}); });
  if (P.miss.length) out.push({k: -1, items: P.miss.map(i => ({i, no: 0, t: U[i]?.t ?? ''}))});
  return out;
}
/** 채운 줄 k의 자리 [s, e)를 내 빈칸으로 더한 새 목록 {ub}, 안 되면 {err}. 앞뒤 빈칸은 뗀다. */
export function ubAdd(q, ub, k, s, e) {
  const x = senLines(q)[k];
  if (!x) return {err: '문장을 찾지 못했어요.'};
  s = Math.max(0, s | 0); e = Math.min(x.t.length, e | 0);
  while (s < e && /\s/.test(x.t[s])) s++;
  while (e > s && /\s/.test(x.t[e - 1])) e--;
  if (e <= s) return {err: '빈칸으로 만들 글자를 골라 주세요.'};
  if (e - s > UB_MAX) return {err: '한 번에 ' + UB_MAX + '자까지 고를 수 있어요.'};
  if (fillRanges(x.parts).some(([a, b]) => s < b && a < e)) return {err: '원래 빈칸과 겹쳐요.'};
  if (ubPlace(q, ub).lines[k].some(y => s < y.e && y.s < e)) return {err: '이미 내 빈칸이에요.'};
  const t = x.t.slice(s, e), n = ubFinds(x, t).findIndex(([a]) => a === s);
  return {ub: [...(ub || []), {k, t, n: Math.max(0, n)}]};
}
/** 지문 한 줄(senLines 한 줄)을 그릴 조각으로: {t, o}(그냥 글, o = 채운 줄 글 안 자리) · {t, L}(원래 빈칸) · {t, u, no}(내 빈칸). 조각을 이으면 줄 글. */
export function ubSegs(x, places) {
  const out = [], P = places || [];
  let o = 0, run = '', ro = 0;
  const flush = () => {
    if (!run) return;
    const end = ro + run.length;
    let p = ro;
    for (const y of P) {
      if (y.e <= ro || y.s >= end) continue;
      if (y.s > p) out.push({t: x.t.slice(p, y.s), o: p});
      out.push({t: x.t.slice(y.s, y.e), u: y.i, no: y.no}); p = y.e;
    }
    if (p < end) out.push({t: x.t.slice(p, end), o: p});
    run = '';
  };
  for (const [t, f, L] of x.parts || []) { if (f) { flush(); out.push({t, L}); } else { if (!run) ro = o; run += t; } o += t.length; }
  flush();
  return out;
}
/** 내 빈칸 보이는 번호: ①~⑳, 그 뒤는 (21). */
export const ubNum = n => n >= 1 && n <= 20 ? String.fromCharCode(0x245F + n) : '(' + n + ')';
/** 골라 보기 'N회독 남은 문항'(사용자 2026-12-17 19:10 KST)의 자동 회독: 가장 적은 회독 수 + 1(ROUNDS까지). */
export function roundAuto(qs, recs) {
  let m = Infinity;
  for (const q of qs) { m = Math.min(m, daysOf(recs[q.key]).nd); if (!m) break; }
  return Math.min(ROUNDS, (m === Infinity ? 0 : m) + 1);
}
/** N회독을 아직 안 한 문항(공부한 날 수 < n): 회독이 적은 것 → 마지막으로 본 날이 오래된 것 → 회독 순서(order). */
export function roundLeft(qs, recs, n) {
  const D = new Map();
  for (const q of qs) { const x = daysOf(recs[q.key]); if (x.nd < n) D.set(q, x); }
  const cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  const P = q => recs[q.key]?.pass ? 1 : 0; // 패스한 문항은 맨 뒤(2026-12-29): 다음에 같은 문항부터 다시 나오지 않게
  return [...D.keys()].sort((a, b) => { const x = D.get(a), y = D.get(b); return P(a) - P(b) || x.nd - y.nd || cmp(x.ld, y.ld) || (a.order ?? 9999) - (b.order ?? 9999); });
}
/** 오늘 공부한 문항인가(시간을 골랐거나 반복 묶음 회차를 함). */
export const studiedOn = (rec, day) => (rec?.hist || []).some(h => h.d === day);
/** 마지막으로 공부한 날에 처음 고른 시간(분). 헷갈렸던 문항·약한 장에 쓴다. */
export function dayFirstPick(rec) {
  const H = (rec?.hist || []).filter(h => pOf(h) != null);
  if (!H.length) return null;
  const d = H[H.length - 1].d;
  return pOf(H.find(h => h.d === d));
}
/**
 * 회독 진도(오늘 화면): 회독마다(문항을 공부한 1~10번째 날) 그날 처음 고른 시간 묶음별 문항 수(etc = 반복 묶음 회차만 한 날),
 * 최근 7일(오늘 포함) 동안 채운 회독 칸으로 잰 속도, 10회독 끝 예상일, 시험 전날까지 끝내는 데 필요한 하루 문항 수, 오늘 공부한 문항 수.
 */
export function progressOf(qs, recs, set, nowMs) {
  const td = dayOf(nowMs, set.dayStart), from = addDays(td, -6), total = qs.length;
  const rows = Array.from({length: ROUNDS}, () => ({n: 0, now: 0, tmr: 0, later: 0, etc: 0})), days = new Set();
  let filled = 0, week = 0, today = 0;
  for (const q of qs) {
    const rec = recs[q.key], D = daysOf(rec);
    D.rd.forEach((x, i) => { const b = bucketOf(pOf(x)); rows[i].n++; rows[i][b || 'etc']++; filled++; if (x.d >= from && x.d <= td) week++; });
    for (const h of rec?.hist || []) if (h.d >= from && h.d <= td) days.add(h.d);
    if (D.ld === td) today++;
  }
  const left = total * ROUNDS - filled, rate = week / 7, examLeft = diffDays(td, set.examDate);
  const need = left && examLeft > 0 ? Math.ceil(left / examLeft) : 0; // 오늘부터 시험 전날까지
  const finish = left && rate > 0 ? addDays(td, Math.ceil(left / rate)) : '';
  return {total, rows, filled, left, week, rate, days: days.size, need, finish, examLeft, today};
}
export const hm = ms => { const d = new Date(ms); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };

/* ---------- 문항 파일을 다시 불러올 때 띄어쓰기만 바뀐 글(사용자 2026-12-18 '앱도 같이 고치기') ----------
 * 정답 글이 바뀌면 기록의 fp가 달라져 '개정됨'이 붙고 다음에 풀 때 놓친 항목을 지운다. 항목 메모·놓친 항목은 글 앞 40자로 찾는다.
 * 띄어쓰기만 바뀐 글은 같은 글로 보고, 불러오기 전 문항과 견주어 fp와 그 열쇠들을 새 글로 옮긴다.
 * 빈칸 지문 줄은 줄 앞 대상 표시 '(통나무비계) '만 붙거나 바뀐 것도 같은 줄로 본다(사용자 2026-12-20 '11개 모두 진행해'). */
const sq = s => String(s ?? '').replace(/\s+/g, '');
const ANS_F = ['answer', 'extra', 'common', 'kyu', 'ji'];
/** 두 문항의 정답 항목 글을 자리끼리 짝짓는다. same: 물음·칸·항목 수가 같고 모든 짝이 띄어쓰기만 다름. */
function ansPairs(oq, nq) {
  const os = oq.subs || [], ns = nq.subs || [], pairs = [];
  let same = os.length === ns.length;
  os.forEach((s, si) => {
    for (const f of ANS_F) {
      const a = s?.[f] || [], b = ns[si]?.[f] || [];
      if (a.length !== b.length) { same = false; continue; }
      a.forEach((x, k) => { pairs.push([x.t, b[k].t]); if (sq(x.t) !== sq(b[k].t)) same = false; });
    }
  });
  return {pairs, same};
}
/** 열쇠 바꾸기(km: 옛 열쇠 → 새 열쇠). 같은 열쇠로 모이면 수는 더하고 글은 잇는다. 바뀐 것이 없으면 null. */
function rekey(o, km) {
  if (!o || typeof o !== 'object') return null;
  let ch = false;
  const out = {};
  for (const [k, v] of Object.entries(o)) {
    const k2 = km[k] || k;
    if (k2 !== k) ch = true;
    if (!(k2 in out)) out[k2] = v;
    else if (typeof v === 'number' && typeof out[k2] === 'number') out[k2] += v;
    else if (v && v !== out[k2]) out[k2] = out[k2] ? out[k2] + ' / ' + v : v;
  }
  return ch ? out : null;
}
/**
 * 지금 문항(oqs)과 새 파일 문항(nqs, 둘 다 flatten한 것)을 견주어 옮길 기록·메모 문서.
 * recs·notes: 열쇠 → 문서. 반환 {recs: [[열쇠, 문서]], notes: [[열쇠, 문서]], spaced: 정답 글이 띄어쓰기만 바뀐 문항 수}.
 * 기록의 fp는 지금 문항 것과 같을 때만 옮긴다(이미 '개정됨'인 기록은 그대로). 저장 시각(at)은 1만 늦춘다
 * (같은 문서는 늦은 쪽이 남는 규칙을 지나면서, 마지막으로 고친 때는 그대로).
 */
export function spaceMigrate(oqs, nqs, recs, notes) {
  const om = {};
  for (const q of oqs || []) om[q.key] = q;
  const R = [], N = [];
  let spaced = 0;
  for (const nq of nqs || []) {
    const oq = om[nq.key];
    if (!oq) continue;
    const {pairs, same} = ansPairs(oq, nq), ol = senLines(oq), nl = senLines(nq), lp = [];
    if (ol.length === nl.length) ol.forEach((x, k) => lp.push([x.t, nl[k].t])); // 문장으로 풀기의 줄(놓친 줄·문장 메모 열쇠)
    const km = {}, put = (a, b) => { const ka = String(a).slice(0, 40), kb = String(b).slice(0, 40); if (ka !== kb) km[ka] = kb; };
    for (const [a, b] of pairs) if (a !== b && sq(a) === sq(b)) put(a, b);
    for (const [a, b] of lp) if (a !== b && sq(unlab(a)) === sq(unlab(b))) put(a, b); // 띄어쓰기만, 또는 줄 앞 대상 표시만 다른 줄
    const ofp = fpOf(oq), nfp = fpOf(nq), sp = ofp !== nfp && same;
    if (sp) spaced++;
    const r = recs?.[nq.key];
    if (r) {
      const miss = rekey(r.miss, km), mv = sp && r.fp === ofp;
      if (miss || mv) R.push([nq.key, Object.assign({}, r, miss ? {miss} : {}, mv ? {fp: nfp} : {}, {at: (r.at || 0) + 1})]);
    }
    const n = notes?.[nq.key], items = rekey(n?.items, km), skip = rekey(skipOf(n), km), hl = hlMove(hlOf(n), oq, nq);
    if (items || skip || hl) N.push([nq.key, Object.assign({}, n, items ? {items} : {}, skip ? {skip} : {}, hl ? {hl} : {}, {at: (n.at || 0) + 1})]);
  }
  return {recs: R, notes: N, spaced};
}

/* ---------- 오늘 할 것 ---------- */
/** 오늘 반복 묶음이 오늘 것이면 돌려준다(날이 바뀐 묶음은 없는 것으로 본다). */
export const drillOf = (drill, today) => (drill && drill.day === today && Array.isArray(drill.keys) && drill.round <= drill.rounds) ? drill : null;
const firstDay = r => daysOf(r).rd[0]?.d || '';

/**
 * 오늘 공부 목록. qs: flatten 결과, recs: {키: 기록}.
 * 돌려주는 것: stepDue(분·시간 단위로 고른 문항, 때가 됨), dayDue(날 단위 복습·막판 회독), news(오늘 낼 새 문항),
 * ahead(앞당겨 낼 분·시간 단위 문항), nextAt(오늘 안 다음 시각), newToday, finalOn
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
  const newLeft = Math.max(0, set.newPerDay - newToday), nw = news.slice(0, newLeft);
  // 오늘 패스한 문항(2026-12-29 사용자 결정): 기록은 그대로 두고 남은 복습·새 문항·앞당길 문항을 다 본 뒤 패스한 순서대로.
  // 새 문항은 그날 몫(nw) 안에서만 뒤로 가서 다른 새 문항이 대신 늘지 않는다. 아직 때가 안 된 문항(later)은 그대로 기다린다.
  const passed = [];
  for (const L of [stepDue, dayDue, nw, ahead]) for (let i = L.length - 1; i >= 0; i--) if (passedOn(recs[L[i].key], today, ds)) passed.push(...L.splice(i, 1));
  passed.sort(by(q => recs[q.key].pass, OR));
  const nexts = [...ahead, ...later].map(DA);
  return {today, stepDue, dayDue, news: nw, newAll: news.length, ahead, later, passed, nextAt: nexts.length ? Math.min(...nexts) : 0, newToday, finalOn, finalN, drill: dr};
}
/** 그날(하루 시작 기준) 패스한 문항인가. pass = 패스를 누른 시각(ms), 시간을 고르면 지워진다. */
export const passedOn = (r, day, ds) => !!(r?.pass && dayOf(r.pass, ds) === day);
/** 낼 순서: 때가 된 분·시간 단위 문항 → 날 단위 복습 → 새 문항 → 앞당길 분·시간 단위 문항 → 오늘 패스한 문항. */
export const liveNext = t => t.stepDue[0] || t.dayDue[0] || t.news[0] || t.ahead[0] || null;
export const pickNext = t => liveNext(t) || t.passed?.[0] || null;

/** 오늘 반복 묶음: 한 문항을 마친 뒤의 묶음 문서(null이면 지운다). */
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
/** 밀린 복습을 나눌 날 수: 1~30일, 오늘부터 시험일 전날까지만. */
export function spreadDays(set, now, nDays) {
  const left = diffDays(dayOf(now, set.dayStart), set.examDate);
  return Math.max(1, Math.min(30, Math.round(nDays) || 3, left));
}
export function spreadOverdue(qs, recs, set, now, nDays) {
  const ds = set.dayStart, today = dayOf(now, ds), N = spreadDays(set, now, nDays);
  const L = qs.filter(q => { const r = recs[q.key]; return !isNewRec(r) && !r.pause && stepOf(r) < 0 && r.due && r.due < today; })
    .sort((a, b) => (recs[a.key].due < recs[b.key].due ? -1 : recs[a.key].due > recs[b.key].due ? 1 : (a.order ?? 0) - (b.order ?? 0)));
  const out = []; // 고르게: i번째는 floor(i × N / 개수)일 뒤
  L.forEach((q, i) => { const due = addDays(today, Math.floor(i * N / L.length)); out.push({key: q.key, due, dueAt: dayStartMs(due, ds)}); });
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
const MARKS = new Set(['o', 'x', 'q']); // 복원한 백업에 다른 값이 있어도 화면 class에는 이 셋만 쓴다
export const markAt = (marks, s) => { const m = (marks || []).find(x => x[0] === s)?.[2]; return MARKS.has(m) ? m : ''; };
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
  // at: 늦은 쪽만 남기는 규칙이 답안 문서에도 걸리게 한다(가장 늦은 답안 시각)
  return {key, no, list, at: Math.max(doc0?.at || 0, ...entries.map(e => e.at || 0))};
}
/** 물음마다 가장 최근 답안. */
export function lastAnswers(doc) {
  const out = {};
  for (const a of doc?.list || []) if (!out[a.si] || a.at >= out[a.si].at) out[a.si] = a;
  return out;
}
export const hasWrong = doc => Object.values(lastAnswers(doc)).some(a => (a.marks || []).some(m => m[2] === 'x'));

/* ---------- 내 메모 보기·그림 ---------- */
/** 그림을 긴 변 max 안으로 줄인 크기(작으면 그대로, 키우지 않음). */
export function fitSize(w, h, max) {
  const m = Math.max(w, h), s = m > max ? max / m : 1;
  return {w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s))};
}
/**
 * 메모 글을 보기 화면용 덩어리로 나눈다. '- '·'• '·'· '·'* '로 시작한 줄이 이어지면 글머리표 목록 {ul: [...]},
 * 나머지는 빈 줄로 나눈 문단 {p: '줄\n줄'}(줄바꿈과 앞 칸 띄움은 그대로). '-5℃'처럼 기호 뒤에 띄움이 없으면 글머리표가 아니다.
 */
/** '함께 볼 조문' 설명 줄(li)에 붙일 원문(문항 파일 lko 칸, 2026-12-27). [{key, h, n?, b?, g?}], 없으면 []. */
export function lkoOf(lko, no, li) {
  const rows = lko?.q?.[no];
  if (!Array.isArray(rows)) return [];
  return rows.filter(r => Array.isArray(r) && r[0] === li && lko.t?.[r[1]]).map(r => ({key: r[1], ...lko.t[r[1]]}));
}
export function memoBlocks(t) {
  const out = []; let p = null, ul = null;
  for (const raw of String(t || '').replace(/\r\n?/g, '\n').split('\n')) {
    const m = raw.match(/^\s*[-•·*]\s+(.*\S)\s*$/);
    if (m) { p = null; if (!ul) { ul = []; out.push({ul}); } ul.push(m[1]); continue; }
    ul = null;
    const line = raw.replace(/\s+$/, '');
    if (!line) { p = null; continue; }
    if (p) p.p += '\n' + line; else { p = {p: line}; out.push(p); }
  }
  return out;
}

/* ---------- 외우는 법 팁과 내 메모를 물음별로 (2026-12-14 사용자 요청) ---------- */
/** 외우는 법 팁: 물음이 여럿이면 그 물음 몫(문항 파일의 tipq, ''이면 맞는 조각 없음). 옛 문항 파일이면 문항 전체 팁. */
export function tipOf(q, si) {
  if ((q.subs || []).length > 1 && Array.isArray(q.tipq) && q.tipq.length === q.subs.length) return String(q.tipq[si] || '');
  return String(q.tip || '');
}
/** 물음 하나의 내 메모 {kw, memo, side, pics}. 물음 1(si 0)은 예전처럼 문서 맨 위 칸, 물음 2부터는 subs[si].
 *  그래서 예전에 쓴 메모는 옮기지 않아도 물음 1의 메모가 된다. 항목 메모(items)는 항목마다라 따로 둔다. */
export function noteSub(n, si) {
  const s = !n ? {} : si ? (n.subs?.[si] || {}) : n;
  return {kw: Array.isArray(s.kw) ? s.kw : [], memo: typeof s.memo === 'string' ? s.memo : '', side: s.side === 'q' ? 'q' : 'a', pics: Array.isArray(s.pics) ? s.pics.filter(p => p?.id) : []};
}
/** 물음 메모에 보일 것(키워드·글·그림)이 있나. */
export const subHasNote = s => !!s && ((s.kw || []).length > 0 || !!String(s.memo || '').trim() || (s.pics || []).length > 0);
/** 메모가 있는 물음 번호(0부터, 물음 cnt개 중). */
export const noteSubsWith = (n, cnt) => Array.from({length: cnt}, (_, i) => i).filter(i => subHasNote(noteSub(n, i)));
/** 물음 si의 메모 칸만 바꾼 새 문서(다른 물음·항목 메모·고친 힌트는 그대로). */
export function withSub(n0, si, v) {
  const f = {kw: v.kw, memo: v.memo, side: v.side, pics: v.pics};
  if (!si) return Object.assign({}, n0, f);
  return Object.assign({}, n0, {subs: Object.assign({}, n0?.subs || {}, {[si]: f})});
}
/** 문서의 모든 그림(물음 1 + 물음 2부터). 백업·그림 장 수에 쓴다. */
export const notePics = n => [...(n?.pics || []), ...Object.values(n?.subs || {}).flatMap(s => s?.pics || [])].filter(p => p?.id);
/** 어느 물음이든 내 메모·항목 메모·고친 힌트가 있나(골라 보기 '내 메모' 묶음). */
export const noteAny = n => !!n && (subHasNote(noteSub(n, 0)) || Object.keys(n.subs || {}).some(k => subHasNote(noteSub(n, +k))) || Object.values(n.items || {}).some(Boolean) || Object.keys(n.hints || {}).length > 0 || (n.ub || []).length > 0);

/* ---------- 지도(07번 '건설안전 뼈대 지도'를 앱 안으로, 2026-12-17 사용자 '만들어') ---------- */
/** 문항 번호(등급 포함)의 앱 열쇠(등급 뺀 번호). 기록과 같은 열쇠라 등급이 바뀌어도 이어진다. */
export const keyOfNo = no => { const s = String(no || ''); return s.slice(s.indexOf('-') + 1); };
/**
 * 지도 배치(skel: 한 줄에 한 가지, 부모가 먼저, 형제 순서 = 공사·조문 순서)를 나무로 만든다.
 * 문항 가지 id는 'q:' + 열쇠로 바꿔(등급이 바뀌어도 보던 자리가 이어지게) key를 단다. 부모가 없는 가지는 버린다.
 * 가지마다 kids(배열 순서), depth, side(1 오른쪽·-1 왼쪽, 아래로 물려받음), ci(묶음 색, 아래로 물려받음).
 */
export function skelTree(arr) {
  const N = {}, list = [], ren = {};
  for (const n0 of Array.isArray(arr) ? arr : []) {
    if (!n0 || typeof n0.id !== 'string' || !n0.t) continue;
    const n = Object.assign({}, n0, {kids: []});
    if (n.t === 'q') { n.key = keyOfNo(n.no); ren[n0.id] = n.id = 'q:' + n.key; }
    if (n.p && ren[n.p]) n.p = ren[n.p];
    if ((n.p && !N[n.p]) || N[n.id]) continue;
    const p = N[n.p];
    if (p) p.kids.push(n.id);
    n.depth = p ? p.depth + 1 : 0;
    n.side = n.side || (p ? p.side : 0);
    n.ci = n.ci || (p ? p.ci : 0);
    N[n.id] = n; list.push(n);
  }
  return {N, list};
}
/** 가지 아래 문항 열쇠(지도 순서, 기출 가지는 빠짐). */
export function branchKeys(N, id) {
  const out = [], walk = n => { if (!n) return; if (n.t === 'q') out.push(n.key); for (const k of n.kids) walk(N[k]); };
  walk(N[id]);
  return out;
}
/** 지도 가지의 회독 표시: nd = 공부한 날 수, b = 마지막으로 고른 시간 구분(later 2일 이상·tmr 1일·now 하루 안·none 안 봄). */
export function mapMark(rec) {
  if (isNewRec(rec)) return {nd: 0, b: 'none'};
  return {nd: daysOf(rec).nd, b: bucketOf(Number.isFinite(rec.p) ? rec.p : null) || 'etc'};
}
