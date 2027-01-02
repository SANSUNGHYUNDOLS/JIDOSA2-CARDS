// 1차 판 통과 기준 자동 시험(개발 규격 7장). Firebase 에뮬레이터를 먼저 띄운다:
//   npx firebase emulators:start --only auth,firestore --project demo-jidosa2
// 그다음: node tools/build.mjs && node test/e2e.mjs
import fs from 'node:fs';
import path from 'node:path';
import {serve, resetEmu, makeUser, device, newPage, sleep, waitFor, text, BASIC, ROOT, listDocs, docObj} from './lib.mjs';

const OUT = path.join(ROOT, 'test/out'), URL0 = 'http://127.0.0.1:5173/';
const NQ = JSON.parse(fs.readFileSync(BASIC, 'utf8')).chapters.reduce((a, c) => a + c.questions.length, 0); // 문항 수(문항 파일에서)
const errs = [], R = [], CALC = [];
const assert = (c, m) => { if (!c) throw new Error(m); };
const ONLY = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null; // 고친 시험만 돌릴 때: ONLY=1,3,4,35
async function step(name, fn) {
  if (ONLY && !ONLY.has(name.split('.')[0])) return;
  const t0 = Date.now();
  try { const note = await fn(); R.push({name, ok: true, note: note || ''}); console.log('통과', name, note || '', (Date.now() - t0) + 'ms'); }
  catch (e) { R.push({name, ok: false, note: String(e?.message || e).slice(0, 500)}); console.log('실패', name, e); if (SHOT) { await SHOT.screenshot({path: OUT + '/fail-' + R.length + '.png'}).catch(() => {}); console.log('화면', await SHOT.evaluate(() => ({hash: location.hash, view: window.__jd?.S.view, sheet: window.__jd?.S.sheet, card: window.__jd?.S.card?.key, memoBtns: [...document.querySelectorAll('[data-act=memo]')].map(b => JSON.stringify(b.getBoundingClientRect())), top: document.elementFromPoint(380, 30)?.outerHTML.slice(0, 200)})).catch(() => '')); } }
}
let SHOT = null;
const cardReady = page => waitFor(page, () => window.__jd.S.view === 'card' && window.__jd.S.card && !window.__jd.S.card.revealed && document.querySelector('.stem') && !document.getElementById('bar').hidden && document.querySelector('#bar [data-act=rev]'));
const J = (page, fn, ...a) => page.evaluate(fn, ...a);
const go = (page, h) => J(page, h => { location.hash = h; }, h);
async function login(page, email, pw) {
  await page.goto(URL0, {waitUntil: 'load'});
  await waitFor(page, () => document.querySelector('#lform'));
  await page.type('#lem', email); await page.type('#lpw', pw);
  await page.click('#lform button');
  await waitFor(page, () => window.__jd?.st.user && window.__jd.store.allReady(), null, 20000);
}
const bankReady = page => waitFor(page, n => window.__jd?.st.qs?.length === n, NQ, 40000);
async function importBank(page) {
  await go(page, '#settings');
  await waitFor(page, () => document.querySelector('[data-act=bankPick]'));
  const [fc] = await Promise.all([page.waitForFileChooser(), page.click('[data-act=bankPick]')]);
  await fc.accept([BASIC]);
  await bankReady(page);
}
const today = page => J(page, () => window.__jd.C.dayOf(window.CLAUDE_STUB_NOW(), window.__jd.S.set.dayStart));
const rec = (page, k) => J(page, k => window.__jd.st.recs[k] || null, k);
/** 정답 아래 시간 단추(키보드 1~7과 같은 순서). */
const PL = ['10분', '30분', '1시간', '4시간', '1일', '3일', '5일'];
const pickSel = l => { const i = PL.indexOf(l); if (i < 0) throw new Error('시간 단추 없음 ' + l); return `[data-act=pick][data-i="${i}"]`; };
/** 고정된 아래 막대에 가리지 않게 가운데로 옮긴 뒤 누른다(사람이 화면을 올려 누르는 것과 같음). */
async function tap(page, x) { const h = typeof x === 'string' ? await page.waitForSelector(x) : x; await h.evaluate(e => { e.scrollIntoView({block: 'center', inline: 'nearest', behavior: 'instant'}); }); await h.click(); } // 크롬 158부터 scrollIntoView·scrollTo가 Promise를 돌려줘, 그대로 돌려주면 끝나지 않는 때가 있어 기다리지 않음(2026-12-17)
/** 오늘 화면처럼 데이터가 오면 다시 그려지는 곳의 단추: 다시 그려져 떨어지면 잠깐 뒤 다시 누른다. */
async function press(page, sel) { for (let i = 0; ; i++) { try { await (await page.waitForSelector(sel)).click(); return; } catch (e) { if (i > 5 || !/detached|not clickable/.test(e.message)) throw e; await sleep(150); } } }
async function open(page, key) { await J(page, k => window.__jd.card.openOne(k), key); await waitFor(page, k => window.__jd.S.card?.key === k, key); await cardReady(page); }
/** 화면에 보이는 정답 항목만(접힌 '다른 정답' 칸 안은 뺌). 크롬 158은 접힌 칸 안 항목에도 자리를 줘서, 누르면 그 자리에 보이는
 *  다른 단추(예: '그림으로 설명 요청')가 눌려 새 탭이 열리고 시험 페이지가 멈췄다(2026-12-17). */
async function shownItems(page) { const out = []; for (const h of await page.$$('.ans button.it')) if (await h.evaluate(e => !e.closest('details:not([open])'))) out.push(h); return out; }
/** 정답을 열고 각 물음에서 n개(또는 'all')를 체크한 뒤 시간 단추 v(예: '10분', '1일')를 누른다. */
async function solve(page, key, v, n = 'all', opt = {}) {
  await open(page, key);
  const subs = await J(page, k => window.__jd.st.qmap[k].subs.length, key);
  for (let si = 0; si < subs; si++) {
    if (opt.type) { await page.waitForSelector('#ta'); await page.type('#ta', opt.type[si] ?? opt.type[0]); }
    if (opt.peek) { const b = await page.$('.bl'); if (b) await tap(page, b); }
    await page.click('[data-act=rev]');
    await page.waitForSelector('.ans');
    const its = await shownItems(page);
    const k = n === 'all' ? its.length : Math.min(n, its.length);
    for (const b of its.slice(0, k)) await tap(page, b);
    if (si < subs - 1) { await page.click('[data-act=nx]'); await waitFor(page, s => window.__jd.S.card.si === s && !window.__jd.S.card.revealed, si + 1); }
  }
  const before = (await rec(page, key))?.reps || 0;
  if (v) { await page.click(pickSel(v)); await waitFor(page, ([k, b]) => (window.__jd.st.recs[k]?.reps || 0) > b, [key, before]); }
}
/** 화면 밖으로 나간 요소(가로 스크롤 상자 안은 뺌). body가 overflow-x:clip이라 scrollWidth만으로는 못 잡는다. */
const overflow = page => J(page, () => {
  const W = window.innerWidth, out = [];
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect(); if (!r.width || !r.height || r.right <= W + 1) continue;
    let p = el.parentElement, inner = false;
    while (p && p !== document.body) { const o = getComputedStyle(p).overflowX; if (/auto|scroll|hidden|clip/.test(o)) { inner = true; break; } p = p.parentElement; }
    if (!inner && getComputedStyle(el).position !== 'fixed') out.push(el.tagName.toLowerCase() + '.' + [...el.classList].join('.') + ' ' + Math.round(r.right));
  }
  return out.slice(0, 5);
});
const C0 = r => !r || !r.reps; // 아직 새 문항(reps 없음)
const canon = o => Array.isArray(o) ? o.map(canon) : (o && typeof o === 'object') ? Object.fromEntries(Object.keys(o).sort().map(k => [k, canon(o[k])])) : o;
const advance = (page, min) => J(page, m => { localStorage.setItem('jd.testOffset', String(Number(localStorage.getItem('jd.testOffset') || 0) + m * 60000)); }, min);

await resetEmu();
const UID = await makeUser('me@test.kr', 'pw123456');
const UID2 = await makeUser('empty@test.kr', 'pw123456');
const srv = await serve();
const bank = JSON.parse(fs.readFileSync(BASIC, 'utf8'));
const QS = []; bank.chapters.forEach((c, i) => c.questions.forEach(q => QS.push(Object.assign({}, q, {key: q.no.slice(q.no.indexOf('-') + 1), chn: i + 1}))));
const pickQ = (f, skip = []) => QS.find(q => f(q) && !skip.includes(q.key));
const used = [];
const take = f => { const q = pickQ(f, used); used.push(q.key); return q; };
const qDan = take(q => q.qtype === '단답형' && q.kind !== '공통' && q.subs.length === 1);
const qCom = take(q => q.kind === '공통');
const qBlank = take(q => q.qtype === '단답형(빈칸)');
const qEssay = take(q => q.qtype === '논술형' && q.subs.length >= 2);

const A = await device('A'), pA = await newPage(A, errs, 'A'); SHOT = pA;

await step('1. 로그인과 문항 불러오기(가상 기기 A)', async () => {
  await login(pA, 'me@test.kr', 'pw123456');
  await waitFor(pA, () => /문항 파일을 불러와/.test(document.body.textContent));
  await importBank(pA);
  await go(pA, '#today');
  await waitFor(pA, () => document.querySelector('.go:not([disabled])'));
  const t = (await text(pA, '.today')).replace(/\s+/g, ' ');
  await pA.screenshot({path: OUT + '/e1-today-412.png'});
  return t;
});

await step('2. ' + NQ + '문항 카드가 모두 열리고 undefined·null·빈 정답이 없음, 핵심어·두문자 힌트와 외우는 법 팁은 물음마다(공통은 두 형 모두), 공통 항목은 형에 맞는 문구와 비교 줄', async () => {
  const bad = await J(pA, () => {
    const {st, card, S} = window.__jd, out = []; let n = 0, nm = 0, nt = 0, nj = 0;
    for (const q of st.qs) for (const mode of (q.kind === '공통' ? ['규칙형', '지침형'] : [null])) {
      card.openOne(q.key); if (mode) S.card.mode = mode; card.renderCard();
      for (let si = 0; si < q.subs.length; si++) {
        S.card.hint = 3; card.renderCard(); // 힌트 3단계까지 열어 핵심어가 이 물음 것만인지 본다
        const hk = [...document.querySelectorAll('.hint p')].find(p => p.querySelector('b')?.textContent === '핵심어');
        if (!hk || /물음\s*\d/.test(hk.textContent) || hk.textContent === '핵심어없음') out.push(q.no + ' ' + (mode || '') + ' 물음' + si + ' 핵심어 힌트');
        const mn = [...document.querySelectorAll('.hint p')].find(p => p.querySelector('b')?.textContent === '두문자');
        if (!mn || /물음\s*\d/.test(mn.textContent)) out.push(q.no + ' ' + (mode || '') + ' 물음' + si + ' 두문자 힌트');
        if (mn && !/두문자가 없어요/.test(mn.textContent)) nm++;
        const pre = document.getElementById('app').innerText;
        card.reveal(); n++;
        const t = document.getElementById('app').innerText + ' ' + document.getElementById('bar').innerText;
        if (/undefined|null|NaN|\[object/.test(pre + t)) out.push(q.no + ' ' + (mode || '') + ' 물음' + si + ' 이상한 글');
        if (!document.querySelectorAll('.ans .it').length) out.push(q.no + ' 물음' + si + ' 정답 항목 없음');
        if ([...document.querySelectorAll('.ans .it .tx')].some(e => !e.textContent.trim())) out.push(q.no + ' 빈 정답');
        if (!document.querySelector('.stem').textContent.trim()) out.push(q.no + ' 빈 문제 글');
        // 외우는 법 팁: 이 물음 몫만, 물음이 여럿이고 몫이 전체와 다르면 접은 '문항 전체 팁 보기'
        const multi = q.subs.length > 1 && Array.isArray(q.tipq), tq = multi ? q.tipq[si] : q.tip;
        const wu = [...document.querySelectorAll('.more > details')].find(d => d.querySelector('summary')?.textContent === '외우는 법');
        const ps = wu ? [...wu.querySelectorAll(':scope > .db > p')].map(p => p.textContent) : [], all = wu?.querySelector('details.tipall');
        if (tq && !ps.includes(tq)) out.push(q.no + ' 물음' + si + ' 팁이 안 보임');
        if (multi && tq !== q.tip && (ps.includes(q.tip) || all?.querySelector('p')?.textContent !== q.tip)) out.push(q.no + ' 물음' + si + ' 문항 전체 팁');
        if ((!multi || tq === q.tip) && all) out.push(q.no + ' 물음' + si + ' 쓸데없는 전체 팁 접기');
        if (multi && tq !== q.tip) nt++;
        // 공통 문항: 지침형이면 지침 원문 문구가 정답, 다른 쪽 문구는 비교 줄, 수치 다름 표시
        if (mode) for (const a of q.subs[si].common || []) if (a.tj) {
          const want = mode === '지침형' ? a.tj : a.t, oth = mode === '지침형' ? a.t : a.tj;
          const hit = [...document.querySelectorAll('.ans .grp.com .it .tx')].find(e => e.textContent.startsWith(want)); // 앞부분이 같은 항목이 있어 글 전체로 찾음
          if (!hit) { out.push(q.no + ' ' + mode + ' 물음' + si + ' 형에 맞는 공통 문구 없음'); continue; }
          const o = hit.querySelector('em.oth');
          if (!o || o.querySelector('b')?.textContent !== (mode === '지침형' ? '규칙' : '지침') || !o.textContent.includes(oth)) out.push(q.no + ' ' + mode + ' 물음' + si + ' 비교 문구');
          if (!!a.numd !== !!hit.querySelector('b.numd')) out.push(q.no + ' ' + mode + ' 물음' + si + ' 수치 다름 표시');
          nj++;
        }
        if (si < q.subs.length - 1) card.nextSub();
      }
    }
    S.sess = null; S.card = null;
    return {out, n, nm, nt, nj};
  });
  assert(!bad.out.length, bad.out.slice(0, 10).join(' / '));
  assert(bad.nj === 122, '지침 문구 항목 화면 ' + bad.nj + '개(122개여야 함)');
  return '물음 화면 ' + bad.n + '개 확인, 두문자가 있는 물음 화면 ' + bad.nm + '개, 물음 몫 팁과 문항 전체 팁 접기 ' + bad.nt + '개, 공통 항목 두 형 문구 ' + bad.nj + '개';
});

await step('3. 4유형(단답·공통·빈칸·논술)을 풀고 시간을 고르면 저장되고 새로 고쳐도 남음, 오늘 화면 회독 막대·문항 지도에 반영', async () => {
  await solve(pA, qDan.key, '3일');
  await solve(pA, qCom.key, '1일', 1);
  await solve(pA, qBlank.key, '5일', 'all', {peek: true});
  await solve(pA, qEssay.key, '10분', 1);
  await sleep(1500);
  const docs = (await listDocs(UID, 'rec')).map(docObj);
  for (const q of [qDan, qCom, qBlank, qEssay]) assert(docs.some(d => d.key === q.key && d.reps === 1), q.no + ' 저장 안 됨');
  await pA.reload({waitUntil: 'load'});
  await waitFor(pA, n => window.__jd?.store.allReady() && window.__jd.st.qs?.length === n, NQ, 20000);
  const got = await J(pA, ks => ks.map(k => { const r = window.__jd.st.recs[k]; return [r?.nd, r?.rd?.length, r?.r3].join(); }), [qDan.key, qCom.key, qBlank.key, qEssay.key]);
  assert(got.every(x => x === '1,1,'), '새로 고친 뒤 기록(회독 1) ' + got);
  // 같은 날 다시 열면 카드 위 회독 칩은 그대로 1회독
  await open(pA, qDan.key); const chip = await J(pA, () => document.querySelector('.meta .chip.rnd')?.textContent);
  assert(chip === '1회독', '회독 칩 ' + chip);
  await go(pA, '#today'); await waitFor(pA, () => document.querySelector('.qmap .pgc'));
  const pv = await J(pA, () => { const g = [...document.querySelectorAll('.pgs > .pgr')], c = [...g[0].children]; return {rows: g.length, h: c.map(e => e.innerText).join(' ').replace(/\s+/g, ' '), seg: [...c[1].children].map(s => s.className),
    sq: [0, 1, 2, 3].map(k => document.querySelectorAll('.qmap .pgc .q' + k).length), pace: document.querySelector('.pace')?.innerText || '', done: document.querySelector('.today .done')?.innerText.replace(/\s+/g, ' '), left: document.querySelector('.today div:nth-child(2) span')?.textContent}; });
  assert(pv.rows === 10 && new RegExp('1회독 ?1% ?4/' + NQ).test(pv.h) && pv.seg.join() === 's-later,s-tmr,s-now' && pv.sq.join() === (NQ - 4) + ',4,0,0' && /하루 평균/.test(pv.pace) && /10회독/.test(pv.pace), '회독 현황 ' + JSON.stringify(pv));
  assert(pv.done === '4 오늘 푼' && pv.left === '남은 공부', '오늘 푼 문항 ' + JSON.stringify(pv));
  const c = await rec(pA, qCom.key);
  return `공통 문항 mode=${c.mode}, 단답 step=${(await rec(pA, qDan.key)).step}`;
});

const B = await device('B', {width: 800}), pB = await newPage(B, errs, 'B');
await step('4. 가상 기기 B: 기록·메모·답안이 다른 기기에 나타남', async () => {
  await login(pB, 'me@test.kr', 'pw123456');
  await bankReady(pB);
  await waitFor(pB, k => window.__jd.st.recs[k]?.reps === 1, qDan.key);
  await open(pB, qDan.key);
  await pB.click('[data-act=memo]'); await pB.waitForSelector('#mkw');
  const kw = qDan.subs[0].answer[0].t.split(/[\s:·,]+/).filter(w => w.length >= 2)[0];
  await pB.type('#mkw', kw + ', 시험키워드'); await pB.type('#mmemo', 'B에서 쓴 메모');
  await pB.click('[data-act=memoSide][data-v=q]'); await pB.click('[data-act=memoSave]');
  await pB.waitForSelector('[data-act=memoEdit]'); // 저장하면 보기 화면
  await waitFor(pA, k => window.__jd.st.notes[k]?.memo === 'B에서 쓴 메모', qDan.key, 15000);
  await go(pB, '#today'); await press(pB, '[data-act=solve][data-v=type]');
  const ans = qCom; // 판정한 문항 하나 더(공통, 규칙형/지침형)
  const t1 = 'B답안 ' + (qBlank.subs[0].answer[0].t.replace(/^[ㄱ-ㅎ]\s*:\s*/, '')) + ' 99m 이상';
  await solve(pB, qBlank.key, null, 'all', {type: [t1]});
  const marks = await J(pB, () => [...document.querySelectorAll('.mytx .mk')].map(e => e.className));
  assert(marks.some(c => / o$/.test(c)) && marks.some(c => / x$/.test(c)), '자동 표시 ' + marks.join(','));
  const first = await pB.$('.mytx button.mk'); await tap(pB, first); await tap(pB, first); // 없음/o → x → q
  const cls = await J(pB, () => document.querySelector('.mytx button.mk').className);
  assert(/ q$/.test(cls), '손 고치기 ' + cls);
  await pB.click(pickSel('1일'));
  await waitFor(pA, k => (window.__jd.st.ans[k]?.list || []).length === 1, qBlank.key, 15000);
  const a = await J(pA, k => window.__jd.st.ans[k].list[0], qBlank.key);
  assert(a.marks.some(m => m[2] === 'q') && a.marks.some(m => m[2] === 'x'), '저장된 표시 ' + JSON.stringify(a.marks));
  return '키워드 ' + kw + ' · 답안 표시 ' + JSON.stringify(a.marks);
});

const qOff = take(q => q.qtype === '단답형' && q.kind !== '공통' && q.subs.length === 1);
await step('5. 한쪽을 오프라인으로 두고 시간을 고른 뒤 다시 연결하면 다른 쪽에 반영', async () => {
  await pA.setOfflineMode(true); await sleep(800);
  await solve(pA, qOff.key, '10분', 0);
  await sleep(500);
  const strip = await text(pA, '#net');
  assert(/오프라인/.test(strip) && /올릴 것/.test(strip), '띠 ' + strip);
  await sleep(1500);
  assert(!(await rec(pB, qOff.key)), 'B에 벌써 있음');
  await pA.setOfflineMode(false);
  await waitFor(pB, k => window.__jd.st.recs[k]?.reps === 1, qOff.key, 40000);
  await waitFor(pA, () => document.getElementById('net').hidden, null, 20000);
  return '오프라인 띠: ' + strip;
});

await step('6. 오프라인으로 새로 연 앱도 공부 화면이 뜸', async () => {
  const p2 = await newPage(A, errs, 'A2');
  await p2.setOfflineMode(true);
  await p2.goto(URL0 + '#today', {waitUntil: 'load'});
  await waitFor(p2, n => window.__jd?.st.qs?.length === n && document.querySelector('.today'), NQ, 25000);
  const t = (await text(p2, '.today')).replace(/\s+/g, ' ');
  await p2.screenshot({path: OUT + '/e6-offline-open.png'});
  await p2.close();
  return t;
});

await step('7. 폭 360·700·1280에서 가로 스크롤 없음, 배치 바뀜, 보던 카드·체크·답안 유지, 어두운 화면', async () => {
  const notes = [];
  for (const h of ['#today', '#pick', '#settings']) for (const w of [360, 700, 1280]) {
    await pA.setViewport({width: w, height: 900}); await go(pA, h); await sleep(250);
    const ov = await overflow(pA); assert(!ov.length, h + ' ' + w + 'px 화면 밖 ' + ov.join(', '));
  }
  await pA.setViewport({width: 412, height: 900});
  await go(pA, '#today'); await press(pA, '[data-act=solve][data-v=type]');
  const qW = take(q => q.qtype === '논술형' && q.subs.length >= 2);
  await open(pA, qW.key); await pA.waitForSelector('#ta'); await pA.type('#ta', '폭 시험 답안 123');
  for (const w of [360, 700, 1280]) {
    await pA.setViewport({width: w, height: 900}); await sleep(250);
    const s = await J(pA, () => ({v: document.querySelector('#ta')?.value, cols: getComputedStyle(document.querySelector('.cols')).gridTemplateColumns, fs: getComputedStyle(document.documentElement).fontSize}));
    assert(s.v === '폭 시험 답안 123', w + 'px 답안 사라짐');
    const ov = await overflow(pA); assert(!ov.length, w + 'px 카드 화면 밖 ' + ov.join(', '));
    if (w === 1280) assert(s.cols.split(' ').length === 2, '1280px 두 칸 아님 ' + s.cols); else assert(!/ /.test(s.cols.trim()) || s.cols === 'none', w + 'px 한 칸 아님 ' + s.cols);
    notes.push(w + 'px 글자 ' + s.fs + (w === 1280 ? ' 두 칸' : ' 한 칸'));
    await pA.screenshot({path: OUT + `/e7-card-${w}.png`});
  }
  await pA.click('[data-act=rev]'); await pA.waitForSelector('.ans button.it');
  await tap(pA, await pA.$('.ans button.it'));
  for (const w of [360, 700, 1280]) { await pA.setViewport({width: w, height: 900}); await sleep(200); assert((await pA.$$('.ans .it.on')).length === 1, w + 'px 체크 사라짐'); }
  await pA.screenshot({path: OUT + '/e7-card-1280-ans.png'});
  await pA.emulateMediaFeatures([{name: 'prefers-color-scheme', value: 'dark'}]); await sleep(200);
  const cr = await J(pA, () => {
    const rgb = s => s.match(/[\d.]+/g).slice(0, 3).map(Number), L = c => { const v = c.map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
    const a = L(rgb(getComputedStyle(document.body).color)), b = L(rgb(getComputedStyle(document.body).backgroundColor));
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
  assert(cr >= 7, '어두운 화면 대비 ' + cr);
  await pA.screenshot({path: OUT + '/e7-dark-1280.png'});
  await pA.setViewport({width: 412, height: 900}); await pA.screenshot({path: OUT + '/e7-dark-412.png'});
  await pA.emulateMediaFeatures([{name: 'prefers-color-scheme', value: 'light'}]);
  await go(pA, '#today'); await press(pA, '[data-act=solve][data-v=recall]');
  return notes.join(', ') + ', 어두운 화면 대비 ' + cr.toFixed(1) + ':1';
});

await step('8. 시간 단추(좁으면 두 줄·넓으면 한 줄)·더보기(1주·직접 넣기)·잠시 쉬기·밀린 복습 나누기, 설정·일정 창에 간격 칸 없음', async () => {
  const td = await today(pA), add = (d, n) => J(pA, ([d, n]) => window.__jd.C.addDays(d, n), [d, n]);
  await go(pA, '#settings'); await pA.waitForSelector('[data-act=bankPick]');
  assert(!(await pA.$('[data-chg=mul],[data-chg=steps],[data-chg=stepsBy]')) && !/복습 간격 기본값|같은 날 반복 단계/.test(await J(pA, () => document.body.textContent)), '설정에 간격 칸이 남음');
  // 남은 설정은 그대로 저장됨(11번 백업·복원에서 설정 문서도 견줌)
  await J(pA, () => { const el = document.querySelector('[data-chg=set][data-k=newPerDay]'); el.value = '12'; el.dispatchEvent(new Event('change', {bubbles: true})); });
  await waitFor(pA, () => window.__jd.S.set.newPerDay === 12);
  const one = () => take(q => q.qtype === '단답형' && q.kind !== '공통' && q.subs.length === 1);
  const D1 = one(), D2 = one(), D3 = one(), A2 = take(q => q.grade === 'A' && q.kind !== '공통' && q.subs.length === 1);
  // 360px: 위 줄 1일·3일·5일·더보기, 아래(엄지 쪽) 줄 10분·30분·1시간·4시간 / 700px: 한 줄
  await solve(pA, D1.key, null);
  for (const w of [360, 700]) {
    await pA.setViewport({width: w, height: 900}); await sleep(250);
    const L = await J(pA, () => [...document.querySelectorAll('#bar .tbtn')].map(b => ({t: b.textContent, y: Math.round(b.getBoundingClientRect().top)})));
    const y = t => L.find(x => x.t === t).y;
    if (w === 360) assert(y('10분') > y('1일') && y('10분') === y('4시간') && y('1일') === y('더보기'), '360px 두 줄 아님 ' + JSON.stringify(L));
    else assert(new Set(L.map(x => x.y)).size === 1, '700px 한 줄 아님 ' + JSON.stringify(L));
    assert(!/[○△×]/.test(await J(pA, () => document.getElementById('bar').textContent)), w + 'px 아래 막대에 ○△×가 보임');
    const ov = await overflow(pA); assert(!ov.length, w + 'px 화면 밖 ' + ov.join(', '));
    await pA.screenshot({path: OUT + `/e8-bar-${w}.png`});
  }
  await pA.setViewport({width: 412, height: 900}); await sleep(200);
  await pA.click(pickSel('3일')); await waitFor(pA, k => window.__jd.st.recs[k]?.reps === 1, D1.key);
  let r = await rec(pA, D1.key);
  assert(r.due === await add(td, 3) && r.iv === 3 && r.step === -1 && r.p === 4320 && r.v === undefined, '3일 ' + JSON.stringify([r.due, r.iv, r.step, r.p, r.v]));
  CALC.push(`3일 단추: step -1, iv 3, due ${r.due}(하루 시작 시각부터), ○△× 칸 없음`);
  await solve(pA, D2.key, null); await pA.click('[data-act=moreSheet]'); await press(pA, '[data-act=pickDay][data-day="7"]');
  await waitFor(pA, k => window.__jd.st.recs[k]?.reps === 1, D2.key);
  r = await rec(pA, D2.key); assert(r.due === await add(td, 7) && r.p === 10080, '1주 ' + r.due);
  CALC.push(`더보기 1주: due ${r.due}`);
  await solve(pA, D3.key, null); await pA.click('[data-act=moreSheet]'); await pA.waitForSelector('#dnum');
  await J(pA, () => { document.querySelector('#dnum').value = '90'; document.querySelector('#dunit').value = 'min'; }); await pA.click('[data-act=pickNum]');
  await waitFor(pA, k => window.__jd.st.recs[k]?.reps === 1, D3.key);
  r = await rec(pA, D3.key); const t0 = await J(pA, () => window.CLAUDE_STUB_NOW());
  assert(r.step === 0 && Math.abs(r.dueAt - t0 - 90 * 60000) < 5000, '직접 90분 ' + JSON.stringify([r.step, r.dueAt - t0]));
  CALC.push('더보기 직접 넣기 90분: step 0, 90분 뒤');
  // 잠시 쉬기(이 문항 일정 창에는 잠시 쉬기만 남음)
  const seed = (k, no, o) => J(pA, ([k, no, o]) => window.__jd.store.putDoc('rec', k, Object.assign({key: k, no, reps: 3, step: -1, at: window.CLAUDE_STUB_NOW(), hist: [{d: '2026-12-01', p: 4320}]}, o)), [k, no, o]);
  await seed(A2.key, A2.no, {iv: 2, due: td});
  await open(pA, A2.key); await pA.click('[data-act=sched]'); await pA.waitForSelector('[data-act=schP]');
  assert(!(await pA.$('#sfix,#smul,#sstep')), '일정 창에 간격 칸이 남음');
  await press(pA, '[data-act=schP][data-v="1"]'); await pA.click('[data-act=schSave]');
  await waitFor(pA, k => window.__jd.st.recs[k]?.pause === true, A2.key);
  const inToday = await J(pA, k => { const {C, st, S} = window.__jd, t = C.buildToday(st.qs, st.recs, S.set, window.CLAUDE_STUB_NOW(), st.drill); return [...t.stepDue, ...t.dayDue, ...t.news, ...t.ahead].some(q => q.key === k); }, A2.key);
  assert(!inToday, '쉬는 문항이 오늘 할 것에 있음');
  CALC.push('잠시 쉬기: due가 오늘인 문항이 오늘 할 것에서 빠짐');
  // 밀린 복습 나누기: due가 지난 6문항 → 3일
  const ov = []; for (let i = 0; i < 6; i++) ov.push(take(q => q.kind !== '공통'));
  for (let i = 0; i < 6; i++) await seed(ov[i].key, ov[i].no, {iv: 3, due: '2026-12-0' + (i + 1)});
  await go(pA, '#today'); await waitFor(pA, () => /밀린 복습 \d+개/.test(document.body.textContent));
  const ovTxt = (await J(pA, () => document.body.textContent.match(/밀린 복습 \d+개/)[0]));
  await press(pA, '[data-act=spread]'); await pA.waitForSelector('#spn'); await J(pA, () => { document.querySelector('#spn').value = '3'; }); await pA.click('[data-act=spreadGo]');
  await waitFor(pA, ks => ks.every(k => window.__jd.st.recs[k].due >= window.__jd.C.dayOf(window.CLAUDE_STUB_NOW(), window.__jd.S.set.dayStart)), ov.map(q => q.key));
  const dues = await J(pA, ks => ks.map(k => window.__jd.st.recs[k].due), ov.map(q => q.key));
  const cnt = {}; for (const d of dues) cnt[d] = (cnt[d] || 0) + 1;
  assert(Object.keys(cnt).length === 3, '나눈 날 ' + JSON.stringify(cnt));
  CALC.push(`밀린 복습 나누기(${ovTxt} 중 시험용 6개 포함) 3일: ${JSON.stringify(cnt)}`);
  return CALC.length + '가지 계산 확인';
});

await step('9. 내 키워드가 정답 글에서 칠해지고 메모가 새로 고쳐도 남음, 힌트 고치기(메모 유지·다른 기기·원래대로)', async () => {
  await pA.reload({waitUntil: 'load'}); await bankReady(pA);
  await open(pA, qDan.key);
  const pre = await J(pA, () => document.querySelector('.side .memo')?.textContent || '');
  assert(/B에서 쓴 메모/.test(pre), '문제와 함께 메모가 안 보임');
  await pA.click('[data-act=rev]'); await pA.waitForSelector('.ans');
  const marks = await J(pA, () => [...document.querySelectorAll('.ans mark')].map(m => m.textContent));
  assert(marks.length >= 1, '칠한 곳 없음');
  const n = (await listDocs(UID, 'note')).length; assert(n >= 1, '메모 문서 없음');
  // 힌트 고치기: 외우는 법의 단추 → 두문자만 고쳐 저장 → '고침'과 원래 것, 메모·다른 칸은 그대로
  const HW = '내두문자 시험';
  await tap(pA, '.more [data-act=hintEdit]'); await pA.waitForSelector('#hm');
  await J(pA, v => { document.getElementById('hm').value = v; }, HW); await tap(pA, '[data-act=hintSave]');
  await waitFor(pA, ([k, v]) => window.__jd.st.notes[k]?.hints?.['0']?.m === v, [qDan.key, HW]);
  const more = await J(pA, () => document.querySelector('.more')?.innerText || '');
  assert(more.includes(HW) && /고침/.test(more) && /원래/.test(more), '외우는 법에 고친 두문자가 안 보임: ' + more.slice(0, 120));
  const nd = await J(pA, k => window.__jd.st.notes[k], qDan.key);
  assert(nd.memo === 'B에서 쓴 메모' && nd.kw.length >= 1 && !nd.hints['0'].k && !nd.hints['0'].f, '힌트를 고치다 메모나 다른 칸이 바뀜');
  await tap(pA, '[data-act=memo]'); await tap(pA, '[data-act=memoEdit]'); await pA.waitForSelector('#mmemo'); await tap(pA, '[data-act=memoSave]'); // 메모를 다시 저장해도 고친 힌트는 남음
  await tap(pA, '[data-act=memoClose]'); await waitFor(pA, () => !window.__jd.S.sheet);
  await new Promise(r => setTimeout(r, 300));
  assert(await J(pA, ([k, v]) => window.__jd.st.notes[k]?.hints?.['0']?.m === v, [qDan.key, HW]), '메모 저장이 고친 힌트를 지움');
  await waitFor(pB, ([k, v]) => window.__jd.st.notes[k]?.hints?.['0']?.m === v, [qDan.key, HW], 15000);
  await open(pB, qDan.key); await tap(pB, '[data-act=hint]');
  const hb = await J(pB, () => document.querySelector('.hint')?.innerText || '');
  assert(hb.includes(HW) && /고침/.test(hb), 'B 힌트 상자에 고친 두문자가 안 보임');
  await tap(pA, '.more [data-act=hintEdit]'); await tap(pA, '[data-act=hintReset]');
  await waitFor(pA, k => !window.__jd.st.notes[k]?.hints?.['0'], qDan.key);
  await waitFor(pB, k => !window.__jd.st.notes[k]?.hints?.['0'], qDan.key, 15000);
  assert(await J(pA, k => window.__jd.st.notes[k]?.memo === 'B에서 쓴 메모', qDan.key), '원래대로가 메모를 지움');
  return '칠한 낱말 ' + [...new Set(marks)].join(', ') + ' · 고친 두문자가 B에 보이고 원래대로 돌아감';
});

await step('10. 지난 내 답안(색 표시)이 다음에 정답을 열 때 보임, 다시 풀기(정답 가리고 다시, 기록은 다시 푼 결과)', async () => {
  await open(pA, qBlank.key);
  await pA.click('[data-act=rev]'); await pA.waitForSelector('.past');
  const cls = await J(pA, () => [...document.querySelectorAll('.past .mk')].map(e => e.className.trim()));
  assert(cls.some(c => /q$/.test(c)) && cls.some(c => /x$/.test(c)), '지난 답안 색 ' + cls);
  await pA.screenshot({path: OUT + '/e10-past.png', fullPage: true});
  // 다시 풀기: 처음에는 항목 하나만 체크 → 정답 가리고 다시 → 모두 체크 → 1일. 기록(got·놓친 항목)은 다시 푼 결과
  const qR = take(q => q.qtype === '단답형' && q.kind !== '공통' && q.subs.length === 1 && (q.subs[0].answer || []).length >= 3);
  await open(pA, qR.key); await tap(pA, '#bar [data-act=rev]'); await pA.waitForSelector('.ans button.it');
  await J(pA, () => document.querySelector('.ans button.it').click());
  await tap(pA, '#bar [data-act=retry]');
  assert(await J(pA, () => !window.__jd.S.card.revealed && !document.querySelector('.ans') && !!document.querySelector('#bar [data-act=rev]')), '다시 풀기 뒤에도 정답이 보임');
  await tap(pA, '#bar [data-act=rev]'); await pA.waitForSelector('.ans button.it');
  await J(pA, () => { const n = document.querySelectorAll('.ans button.it').length; for (let i = 0; i < n; i++) document.querySelectorAll('.ans button.it')[i].click(); });
  const head = await J(pA, () => document.getElementById('bcnt')?.textContent || '');
  await tap(pA, '#bar [data-act=pick][data-i="4"]');
  await waitFor(pA, k => window.__jd.st.recs[k]?.reps === 1 && window.__jd.store.pending() === 0, qR.key);
  await sleep(500); // 저장이 끝나 다시 그려진 뒤 다음 단계로
  const rr = await rec(pA, qR.key), h = rr.hist[rr.hist.length - 1];
  assert(h.got === h.need && h.need >= 3 && /^기억함 (\d+)\/\1 · 다시 1번\(처음 1\/\1\)/.test(head) && Object.keys(rr.miss || {}).length === 0, '다시 풀기 기록 ' + JSON.stringify([h.got, h.need, head, rr.miss]));
  return '지난 답안 표시 ' + cls.filter(c => / (o|x|q)$/.test(c)).length + '곳 · 다시 풀기 "' + head + '" → 기록 ' + h.got + '/' + h.need;
});

let backupFile = '';
await step('11. 백업 파일을 내려받아 빈 계정에 복원하면 기록·메모·답안·설정이 같음', async () => {
  const dl = OUT + '/dl'; fs.rmSync(dl, {recursive: true, force: true}); fs.mkdirSync(dl, {recursive: true});
  const cdp = await A.target().createCDPSession(); await cdp.send('Browser.setDownloadBehavior', {behavior: 'allow', downloadPath: dl});
  await go(pA, '#settings'); await press(pA, '[data-act=backup]');
  await pA.waitForSelector('[data-act=bkYes]');
  for (let i = 0; i < 50 && !fs.readdirSync(dl).some(f => /^jidosa2_backup_\d{12}\.json$/.test(f)); i++) await sleep(200);
  backupFile = path.join(dl, fs.readdirSync(dl).find(f => /^jidosa2_backup_\d{12}\.json$/.test(f)));
  await press(pA, '[data-act=bkYes]'); await waitFor(pA, () => window.__jd.S.set.lastBackupAt > 0);
  const bk = JSON.parse(fs.readFileSync(backupFile, 'utf8'));
  assert(bk.app_version && bk.created_ms && !JSON.stringify(bk).includes('aiKey'), '백업 머리 또는 API 키');
  const C1 = await device('C'), pC = await newPage(C1, errs, 'C');
  await login(pC, 'empty@test.kr', 'pw123456');
  await go(pC, '#settings'); await pC.waitForSelector('[data-act=restPick]');
  const [fc] = await Promise.all([pC.waitForFileChooser(), pC.click('[data-act=restPick]')]); await fc.accept([backupFile]);
  await pC.waitForSelector('[data-act=restGo]');
  const cmp = (await text(pC, '.cmp')).replace(/\s+/g, ' ');
  await pC.click('[data-act=restGo]');
  await sleep(3000);
  const strip = o => { const x = JSON.parse(JSON.stringify(o)); delete x.at; delete x.aiKey; return x; };
  for (const col of ['rec', 'note', 'ans']) {
    const got = Object.fromEntries((await listDocs(UID2, col)).map(d => [d.name.split('/').pop(), strip(docObj(d))]));
    for (const [id, o] of Object.entries(bk[col])) assert(JSON.stringify(canon(got[id])) === JSON.stringify(canon(strip(o))), col + ' ' + id + ' 다름 ' + JSON.stringify(canon(got[id])).slice(0, 200) + ' / ' + JSON.stringify(canon(strip(o))).slice(0, 200));
  }
  const s2 = (await listDocs(UID2, 'app')).map(d => [d.name.split('/').pop(), strip(docObj(d))]);
  assert(JSON.stringify(canon(Object.fromEntries(s2).settings)) === JSON.stringify(canon(strip(bk.app.settings))), '설정 다름');
  await C1.close();
  return `기록 ${Object.keys(bk.rec).length}·메모 ${Object.keys(bk.note).length}·답안 ${Object.keys(bk.ans).length}·설정 같음 / 확인 창: ${cmp}`;
});

await step('12. AI 채점: 키가 없으면 단추 없음, 흉내 응답으로 체크·segs 색, 실패해도 멈추지 않음', async () => {
  await go(pA, '#today'); await press(pA, '[data-act=solve][data-v=type]');
  const q1 = take(q => q.qtype === '단답형' && q.kind !== '공통' && q.subs.length === 1 && (q.subs[0].answer || []).length >= 3);
  await open(pA, q1.key); await pA.waitForSelector('#ta');
  assert(!(await pA.$('[data-act=aig]')), '키 없이 AI 단추가 보임');
  await go(pA, '#settings'); await pA.waitForSelector('#aikey'); await pA.type('#aikey', 'test-key'); await J(pA, () => document.activeElement.blur());
  await waitFor(pA, () => window.__jd.S.set.aiKey === 'test-key');
  const ans = 'AI시험 ' + q1.subs[0].answer[0].t + ' 77m';
  await J(pA, (ans) => {
    window.__aiCalls = [];
    window.__aiMode = 'ok';
    const of = window.fetch.bind(window);
    window.fetch = (u, o) => {
      if (!String(u).includes('generativelanguage.googleapis.com')) return of(u, o);
      window.__aiCalls.push({u: String(u), key: o.headers['x-goog-api-key'], body: JSON.parse(o.body)});
      if (window.__aiMode === 'fail') return Promise.resolve(new Response('{"error":{"code":500}}', {status: 500}));
      if (window.__aiMode === 'daily' && String(u).includes('/models/gemini-3.8-flash:')) return Promise.resolve(new Response('{"error":{"code":429,"details":[{"violations":[{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}]}]}}', {status: 429}));
      const res = {items: [{id: '0-a-0', s: 'hit', why: ''}, {id: '0-a-1', s: 'part', why: '수치 틀림'}, {id: '0-a-2', s: 'miss', why: '빠짐'}],
        wrong: ['77m는 정답에 없음'], comment: '흉내 총평', segs: [{t: ans.slice(0, ans.length - 4), s: 'ok'}, {t: ' 77m', s: 'wrong'}]};
      return Promise.resolve(new Response(JSON.stringify({candidates: [{content: {parts: [{text: JSON.stringify(res)}]}}]}), {status: 200, headers: {'Content-Type': 'application/json'}}));
    };
  }, ans);
  await open(pA, q1.key); await pA.waitForSelector('#ta'); await pA.type('#ta', ans);
  await pA.click('[data-act=aig]');
  await pA.waitForSelector('.ans');
  const r = await J(pA, () => ({on: document.querySelectorAll('.ans .it.on').length, part: !!document.querySelector('.tx em.ai.part'), x: [...document.querySelectorAll('.mytx .mk.x')].map(e => e.textContent), o: document.querySelectorAll('.mytx .mk.o').length, head: document.querySelector('.my h3').textContent, call: window.__aiCalls[0]}));
  assert(r.on === 1 && r.part && r.x.includes('77m') && r.o >= 1 && /AI 표시/.test(r.head), JSON.stringify(r).slice(0, 300));
  assert(r.call.key === 'test-key' && r.call.body.generationConfig.responseMimeType === 'application/json' && /segs/.test(r.call.body.contents[0].parts[0].text), '요청 모양');
  await pA.screenshot({path: OUT + '/e12-ai.png', fullPage: true});
  // 하루 한도: 기본 모델 429(PerDay) → 같은 키로 보조 모델(Flash-Lite)이 채점, 그다음은 보조 모델만 부름
  await J(pA, () => { window.__aiMode = 'daily'; localStorage.removeItem('jd.aiSkip'); });
  const qd = take(q => q.qtype === '단답형' && q.kind !== '공통' && q.subs.length === 1);
  await open(pA, qd.key); await pA.waitForSelector('#ta'); await pA.type('#ta', '하루 한도 시험 답');
  const n0 = await J(pA, () => window.__aiCalls.length);
  await pA.click('[data-act=aig]'); await pA.waitForSelector('.ans');
  const fb = await J(pA, (n0) => ({note: document.querySelector('.aifell')?.textContent || '', models: window.__aiCalls.slice(n0).map(c => c.u.split('/models/')[1].split(':')[0])}), n0);
  assert(/gemini-3\.5-flash-lite로 채점/.test(fb.note) && fb.models.join() === 'gemini-3.8-flash,gemini-3.5-flash-lite', JSON.stringify(fb));
  const qd2 = take(q => q.qtype === '단답형' && q.kind !== '공통' && q.subs.length === 1);
  await open(pA, qd2.key); await pA.waitForSelector('#ta'); await pA.type('#ta', '하루 한도 다음 답');
  const n1 = await J(pA, () => window.__aiCalls.length);
  await pA.click('[data-act=aig]'); await pA.waitForSelector('.ans');
  const fb2 = await J(pA, (n1) => window.__aiCalls.slice(n1).map(c => c.u.split('/models/')[1].split(':')[0]).join(), n1);
  assert(fb2 === 'gemini-3.5-flash-lite', '그다음도 기본 모델을 부름: ' + fb2);
  // 제미나이에게 묻기: 문제·모범답안·내 답을 복사하고 제미나이를 엶(정답을 연 뒤). 글 끝에 '그림'이라고 보내면 그릴 규칙
  const ask = await J(pA, async () => {
    let copied = '', opened = '';
    Object.defineProperty(navigator, 'clipboard', {value: {writeText: async t => { copied = t; }}, configurable: true});
    const wo = window.open; window.open = u => { opened = u; return null; };
    document.querySelector('[data-act=askGem]').click();
    await new Promise(r => setTimeout(r, 300));
    window.open = wo;
    return {copied, opened};
  });
  assert(/\[문제\]\n/.test(ask.copied) && /\[모범답안\]\n- /.test(ask.copied) && /\[내 답\]\n하루 한도 다음 답\n\n\[그림은 나중에\]\n이번에는 그림 없이 글로만 설명해 줘\. 내가 이 대화에서 '그림'이라고 보내면/.test(ask.copied)
    && /\n- 모범답안에 없는 수치나 내용은 지어내지 마\.\n- 그림 아래에 [^\n]*$/.test(ask.copied) && !/설명 뒤에는/.test(ask.copied) && ask.opened === 'https://gemini.google.com/app', JSON.stringify(ask).slice(0, 300));
  // 그림까지 한 번에(묻기 오른쪽): 같은 글에 '설명 뒤에 그림도'와 그림 규칙을 붙임(내 답도 보냄), 빈칸 문항은 채운 지문도
  const draw = async () => J(pA, async () => {
    let copied = '', opened = '';
    Object.defineProperty(navigator, 'clipboard', {value: {writeText: async t => { copied = t; }}, configurable: true});
    const wo = window.open; window.open = u => { opened = u; return null; };
    const btns = [...document.querySelectorAll('.askg button')].map(b => b.dataset.act).join();
    document.querySelector('[data-act=askBoth]').click();
    await new Promise(r => setTimeout(r, 300));
    window.open = wo;
    return {copied, opened, btns};
  });
  const dr = await draw();
  assert(dr.btns === 'askGem,askBoth' && /^1\. 산업안전지도사 2차\(건설안전\) 공부 중이야\. 아래 문제의 모범답안과 내 답을 견줘서[^\n]*외우기 쉬운 방법도 글로 알려 줘\.(\n시험에서는 모범답안 \d+개 항목 중 \d+가지만 쓰면 돼\. [^\n]*모두 설명해 줘\. [^\n]*추천해 줘\.)?\n\n2\. 1번 글 설명을 끝까지 다 쓴 다음, 모범답안 내용을 한눈에 이해할 수 있게 그림\(도해\) 1장을 그려 줘\. 1번 설명 없이 그림만 보내면 안 돼\.\n- 현장 모습/.test(dr.copied)
    && /\n- 그림 아래에 [^\n]*\n\n\[문제\]\n/.test(dr.copied) && /\[모범답안\]\n- /.test(dr.copied)
    && /\[내 답\]\n하루 한도 다음 답\n\n그림만 보냈다면, 내가 '설명'이라고 보낼 때 1번대로 글로 설명해 줘\.$/.test(dr.copied)
    && !/그림은 나중에|\[그림\]|\[지문/.test(dr.copied) && dr.opened === 'https://gemini.google.com/app', '그림까지 한 번에 ' + JSON.stringify(dr).slice(0, 300));
  // 화면을 나눠 쓰면(터치 기기에서 앱 창이 화면 폭의 90% 미만, 2026-12-20) 글만 복사하고 제미나이는 안 엶, 안내는 '옆 제미나이'. 전체 화면 터치는 지금처럼 엶
  const sp = await J(pA, async () => {
    let copied = '', opened = '';
    Object.defineProperty(navigator, 'clipboard', {value: {writeText: async t => { copied = t; }}, configurable: true});
    const wo = window.open, mm = window.matchMedia, sw = Object.getOwnPropertyDescriptor(Screen.prototype, 'width');
    window.open = u => { opened = u; return null; };
    window.matchMedia = q => /pointer:\s*coarse/.test(q) ? {matches: true, media: q, addEventListener() {}, removeEventListener() {}} : mm.call(window, q);
    const tap = async w => { copied = ''; opened = ''; Object.defineProperty(Screen.prototype, 'width', {get: () => w, configurable: true}); document.querySelector('[data-act=askBoth]').click(); await new Promise(r => setTimeout(r, 300)); return {n: copied.length, opened, toast: document.getElementById('toast')?.textContent || ''}; };
    const split = await tap(Math.ceil(innerWidth / 0.8)), full = await tap(innerWidth), bar = await tap(Math.ceil(innerWidth / 0.94)); // 앱 80%(좌우 나누기) · 전체 화면 · 폰 가로 옆 막대(94%)
    window.open = wo; window.matchMedia = mm; Object.defineProperty(Screen.prototype, 'width', sw);
    return {split, full, bar, small: document.querySelector('.askg small')?.textContent || ''};
  });
  assert(sp.split.n > 100 && sp.split.opened === '' && /복사했어요\. 옆 제미나이 입력 칸에 붙여 넣어 주세요\./.test(sp.split.toast) && sp.bar.opened === 'https://gemini.google.com/app'
    && sp.full.n > 100 && sp.full.opened === 'https://gemini.google.com/app' && !/옆 제미나이/.test(sp.full.toast) && /화면을 나눠 쓰면 복사만 해요/.test(sp.small), '나눈 화면 ' + JSON.stringify(sp).slice(0, 400));
  const qB = take(q => q.qtype === '단답형(빈칸)');
  await open(pA, qB.key); await pA.click('[data-act=rev]'); await pA.waitForSelector('.ans');
  const db = await draw(), ps = (db.copied.split('[지문(빈칸을 채운 것)]\n')[1] || '').split('\n\n[모범답안]')[0];
  assert(ps && !/\(\s*[ㄱ-ㅎ]\s*\)/.test(ps) && ps.split('\n').length === qB.passage.length, '빈칸 지문 ' + db.copied.slice(0, 400));
  await J(pA, () => { window.__aiMode = 'fail'; });
  const q2 = take(q => q.qtype === '단답형' && q.kind !== '공통' && q.subs.length === 1);
  await open(pA, q2.key); await pA.waitForSelector('#ta'); await pA.type('#ta', '실패 시험 답');
  await pA.click('[data-act=aig]');
  await waitFor(pA, () => /지금 쓸 수 없어요/.test(document.querySelector('.aimsg')?.textContent || ''));
  await pA.click('[data-act=rev]'); await pA.waitForSelector('.ans');
  await go(pA, '#settings'); await pA.waitForSelector('#aikey'); await J(pA, () => { const i = document.querySelector('#aikey'); i.value = ''; i.dispatchEvent(new Event('change', {bubbles: true})); });
  await waitFor(pA, () => window.__jd.S.set.aiKey === '');
  return '모델 ' + r.call.u.split('/models/')[1].split(':')[0] + ', 하루 한도 때 Flash-Lite로 넘어감, 제미나이에게 묻기·그림까지 한 번에 복사·열기, 실패 때 안내 후 정답 보기 됨';
});

await step('13. 데이터는 글자로만 들어가고(innerHTML에 그대로 넣지 않음), 앱을 열 때 Firestore에 쓰지 않음', async () => {
  const q = take(q => q.kind !== '공통');
  await open(pA, q.key); await tap(pA, '[data-act=memo]'); await pA.waitForSelector('#mmemo');
  await pA.type('#mmemo', '<img src=x onerror="window.__xss=1">'); await pA.type('#mkw', '<b>굵게</b>');
  await pA.click('[data-act=memoSide][data-v=q]'); await pA.click('[data-act=memoSave]');
  await sleep(500);
  const x = await J(pA, () => ({xss: window.__xss, t: document.querySelector('.side .memo')?.textContent || '', img: !!document.querySelector('.side .memo img')}));
  assert(!x.xss && !x.img && x.t.includes('<img'), 'XSS ' + JSON.stringify(x));
  const v = await J(pA, () => ({t: document.getElementById('sheet').textContent, img: document.querySelectorAll('#sheet img').length, b: document.querySelectorAll('#sheet .kws b').length}));
  assert(v.t.includes('<img') && v.t.includes('<b>굵게</b>') && !v.img && !v.b, '보기 화면 XSS ' + JSON.stringify(v));
  await go(pA, '#today'); await sleep(1500);
  const snap = async () => { const o = {}; for (const c of ['rec', 'note', 'ans', 'app', 'bank']) for (const d of await listDocs(UID, c)) o[d.name] = d.updateTime; return o; };
  const before = await snap();
  await pA.reload({waitUntil: 'load'}); await bankReady(pA); await sleep(5000);
  const after = await snap();
  assert(JSON.stringify(before) === JSON.stringify(after), '앱을 열 때 쓴 문서가 있음');
  return '문서 ' + Object.keys(after).length + '개의 updateTime이 그대로';
});

await step('14. 시험 시계: 고른 시간(10분·30분·1시간·4시간) 뒤에 다시 나옴, 1일은 내일 하루 시작부터, 반복 묶음은 마지막 회차에서 시간', async () => {
  const log = [];
  const due = k => J(pA, k => { const {C, st, S} = window.__jd, t = C.buildToday(st.qs, st.recs, S.set, window.CLAUDE_STUB_NOW(), st.drill); return {step: t.stepDue.some(q => q.key === k), ahead: t.ahead.some(q => q.key === k)}; }, k);
  const N1 = take(q => q.grade === 'A' && q.kind !== '공통' && q.subs.length === 1);
  let prev = '10분'; await solve(pA, N1.key, prev, 0);
  let r = await rec(pA, N1.key); assert(r.step === 0 && r.p === 10, '첫 10분 ' + JSON.stringify([r.step, r.p]));
  for (const [min, next] of [[10, '30분'], [30, '1시간'], [60, '4시간'], [240, '1일']]) {
    await advance(pA, min - 1); assert(!(await due(N1.key)).step, prev + ' 전에 나옴');
    await advance(pA, 1); assert((await due(N1.key)).step, prev + ' 뒤에 안 나옴');
    await solve(pA, N1.key, next, 0);
    log.push(prev + ' 뒤 다시 나옴 → ' + next);
    prev = next;
  }
  r = await rec(pA, N1.key); const td = await today(pA);
  const ds0 = await J(pA, d => window.__jd.C.dayStartMs(d, window.__jd.S.set.dayStart), r.due);
  assert(r.step === -1 && r.iv === 1 && r.due === await J(pA, d => window.__jd.C.addDays(d, 1), td) && r.dueAt === ds0, '1일 ' + JSON.stringify([r.step, r.iv, r.due]));
  assert(r.rd[0].p === 10 && r.nd === 1 && r.rd.length === 1 && r.hist.length === 5 && r.hist.every(h => !('v' in h)), 'rd·hist ' + JSON.stringify([r.rd, r.nd, r.hist.length]));
  log.push('1일 → 내일 ' + r.due + ' 하루 시작부터, 1회독 칸은 그날 처음 고른 10분');
  // 오늘 반복 묶음: 2문항, 2회, 60분 → 1회차는 '다음'만(일정 그대로), 2회차에서 시간
  const M1 = take(q => q.grade === 'A' && q.kind !== '공통' && q.subs.length === 1), M2 = take(q => q.grade === 'A' && q.kind !== '공통' && q.subs.length === 1);
  await J(pA, ks => { const n = window.CLAUDE_STUB_NOW(), {C, S, store} = window.__jd; return store.putApp('drill', {day: C.dayOf(n, S.set.dayStart), keys: ks, rounds: 2, gapMin: 60, round: 1, done: [], nextAt: n, at: n}); }, [M1.key, M2.key]);
  await go(pA, '#today'); await press(pA, '[data-act=drillGo]');
  const drillCard = async (v, n) => {
    await cardReady(pA); const k = await J(pA, () => window.__jd.S.card.key);
    await pA.click('[data-act=rev]'); await pA.waitForSelector('.ans');
    const its = await shownItems(pA); for (const b of its.slice(0, n === 'all' ? its.length : n)) await tap(pA, b);
    const b0 = ((await rec(pA, k))?.hist || []).length;
    if (v) await pA.click(pickSel(v)); else { assert(!(await pA.$('#bar [data-act=pick]')), '1회차에 시간 단추가 보임'); await pA.click('[data-act=drillNext]'); }
    await waitFor(pA, ([k, b]) => (window.__jd.st.recs[k]?.hist || []).length > b, [k, b0]); return k;
  };
  assert(await drillCard(null, 'all') === M1.key, '1회차 순서');
  assert(await drillCard(null, 0) === M2.key, '1회차 순서 2');
  assert(C0(await rec(pA, M1.key)), 'M1 1회차 뒤 새 문항 그대로가 아님');
  await waitFor(pA, () => /2회차는 \d{1,2}:\d\d부터/.test(document.body.textContent));
  await go(pA, '#today'); await waitFor(pA, () => /2회차 \d{1,2}:\d\d부터/.test(document.body.textContent));
  log.push('1회차 끝 → 오늘 화면 "' + (await J(pA, () => (document.body.textContent.match(/2회차 \d{1,2}:\d\d부터/) || [''])[0])) + '"');
  await advance(pA, 61); await J(pA, () => window.__jd.render());
  await press(pA, '[data-act=drillGo]');
  await drillCard('1일', 1); await drillCard('3일', 'all');
  await waitFor(pA, () => !window.__jd.st.drill);
  const r1 = await rec(pA, M1.key), r2 = await rec(pA, M2.key), td2 = await today(pA);
  assert(r1.iv === 1 && r1.step === -1 && r1.reps === 1 && r1.hist.map(h => h.drill).join() === '1,2', 'M1 ' + JSON.stringify([r1.iv, r1.step, r1.reps, r1.hist.map(h => h.drill)]));
  assert(r2.iv === 3 && r2.step === -1 && r2.due === await J(pA, d => window.__jd.C.addDays(d, 3), td2), 'M2 ' + JSON.stringify([r2.iv, r2.step, r2.due]));
  log.push('반복 묶음 2회: 1회차는 다음만(새 문항 그대로), 2회차 1일 → 내일, 3일 → 3일 뒤, 묶음 문서 지움');
  CALC.push(...log);
  return log.join(' / ');
});

await step('15. 골라 보기: 오늘·어제·그제 본 문항 묶음(개수 표시, 고른 문항으로 풀기)', async () => {
  // 어제 본 기록 하나를 화면 쪽 기록에만 덧붙여(저장하지 않음) 어제 묶음이 비지 않게 한다.
  const k0 = await J(pA, () => {
    const {st, C, S} = window.__jd, td = C.dayOf(window.CLAUDE_STUB_NOW(), S.set.dayStart);
    const k = Object.keys(st.recs).find(x => (st.recs[x]?.hist || []).length && !(st.recs[x].hist || []).some(h => h.d === C.addDays(td, -1)));
    window.__keep = st.recs[k]; st.recs[k] = Object.assign({}, st.recs[k], {hist: [...st.recs[k].hist, {d: C.addDays(td, -1), p: 1440}]});
    return k;
  });
  await go(pA, '#today'); await go(pA, '#pick'); await pA.waitForSelector('[data-act=pp][data-v=d1]');
  const want = await J(pA, () => { const {st, C, S} = window.__jd, td = C.dayOf(window.CLAUDE_STUB_NOW(), S.set.dayStart);
    return [0, 1, 2].map(i => { const d = C.addDays(td, -i); return st.qs.filter(q => (st.recs[q.key]?.hist || []).some(h => h.d === d)).map(q => q.key); }); });
  const got = [];
  for (const i of [0, 1, 2]) {
    await pA.click(`[data-act=pp][data-v=d${i}]`);
    got.push(await J(pA, (i) => ({chip: document.querySelector(`[data-act=pp][data-v=d${i}] .cn`)?.textContent, n: parseInt(document.getElementById('pcount').textContent), keys: window.__jd.store ? null : null}), i));
  }
  assert(want[1].includes(k0) && want[0].length > 0, '시험 준비: ' + JSON.stringify(want.map(x => x.length)));
  for (const i of [0, 1, 2]) assert(got[i].chip === String(want[i].length) && got[i].n === want[i].length, `d${i} 개수 ${JSON.stringify(got[i])} 기대 ${want[i].length}`);
  await pA.click('[data-act=pp][data-v=d1]'); await pA.click('#pgo');
  await waitFor(pA, () => window.__jd.S.sess?.kind === 'pick');
  const ss = await J(pA, () => ({keys: window.__jd.S.sess.keys, title: window.__jd.S.sess.title}));
  assert(ss.title === '어제 본 문항' && JSON.stringify([...ss.keys].sort()) === JSON.stringify([...want[1]].sort()), JSON.stringify(ss).slice(0, 200));
  await J(pA, (k) => { const {st, S} = window.__jd; st.recs[k] = window.__keep; S.sess = null; S.card = null; S.pick.preset = ''; }, k0);
  await go(pA, '#today');
  return `오늘 ${want[0].length} · 어제 ${want[1].length} · 그제 ${want[2].length}문항, 어제 묶음으로 풀기 시작`;
});

await step('16. 골라 보기 이어 풀기: 오늘 이미 본 문항은 맨 뒤로(본 순서대로)', async () => {
  // 오늘 안 본 한 물음짜리 문항 셋. 첫째에는 화면 쪽 기록에만 '오늘 5분 전에 봄'을 덧붙인다(저장하지 않음).
  const K = await J(pA, () => {
    const {st, C, S} = window.__jd, n = window.CLAUDE_STUB_NOW(), td = C.dayOf(n, S.set.dayStart);
    const ks = st.qs.filter(q => q.subs.length === 1 && !(st.recs[q.key]?.hist || []).some(h => h.d === td)).slice(0, 3).map(q => q.key);
    window.__keep16 = st.recs[ks[0]] || null;
    const r0 = st.recs[ks[0]] || {key: ks[0], reps: 0};
    st.recs[ks[0]] = Object.assign({}, r0, {hist: [...(r0.hist || []), {d: td, p: 10}], at: n - 5 * 60000});
    return ks;
  });
  const start = async () => {
    await J(pA, ks => window.__jd.card.startPick(ks, '시험 묶음'), K);
    await waitFor(pA, () => window.__jd.S.sess?.kind === 'pick' && window.__jd.S.card); await cardReady(pA);
    return J(pA, () => ({keys: window.__jd.S.sess.keys, cur: window.__jd.S.card.key, toast: document.getElementById('toast')?.textContent || ''}));
  };
  const s1 = await start();
  assert(JSON.stringify(s1.keys) === JSON.stringify([K[1], K[2], K[0]]) && s1.cur === K[1], '처음 순서 ' + JSON.stringify(s1));
  assert(/오늘 이미 본 1문항은 맨 뒤로/.test(s1.toast), '안내 ' + s1.toast);
  // 지금 문항을 10분으로 고르고, 나갔다가 같은 묶음을 다시 시작한다.
  await pA.click('[data-act=rev]'); await pA.waitForSelector('.ans');
  const before = (await rec(pA, K[1]))?.reps || 0;
  await pA.click(pickSel('10분')); await waitFor(pA, ([k, b]) => (window.__jd.st.recs[k]?.reps || 0) > b, [K[1], before]);
  await waitFor(pA, k => window.__jd.S.card?.key === k, K[2]);
  await J(pA, () => { const {S} = window.__jd; S.sess = null; S.card = null; }); await go(pA, '#today');
  const s2 = await start();
  assert(JSON.stringify(s2.keys) === JSON.stringify([K[2], K[0], K[1]]) && s2.cur === K[2], '다시 시작 순서 ' + JSON.stringify(s2));
  assert(/오늘 이미 본 2문항은 맨 뒤로/.test(s2.toast), '안내 ' + s2.toast);
  await J(pA, k => { const {st, S} = window.__jd; if (window.__keep16) st.recs[k] = window.__keep16; else delete st.recs[k]; S.sess = null; S.card = null; }, K[0]);
  await go(pA, '#today');
  return '처음 [안 본 2 → 오늘 본 1], 하나 풀고 다시 시작 [안 본 1 → 오늘 본 2(본 순서)]';
});

const qPic = take(q => q.qtype === '단답형' && q.kind !== '공통' && q.subs.length === 1);
await step('17. 내 메모: 없으면 입력·저장하면 보기 화면(글머리표·키워드)·수정·취소, 그림 넣기(줄여서 저장)·크게 보기·빼기, 다른 기기와 백업·복원에 그림', async () => {
  const mk = (w, h, seed) => J(pA, ([w, h, seed]) => { // 글씨와 색 상자를 그린 PNG
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const g = cv.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
    let x = seed; const rnd = () => (x = (x * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let i = 0; i < 400; i++) { g.fillStyle = `hsl(${Math.floor(rnd() * 360)},70%,50%)`; g.fillRect(rnd() * w, rnd() * h, rnd() * 200, rnd() * 200); }
    g.fillStyle = '#000'; g.font = '44px sans-serif'; for (let y = 60; y < h; y += 70) g.fillText('산업안전지도사 그림 시험 ' + y, 20, y);
    return cv.toDataURL('image/png').split(',')[1];
  }, [w, h, seed]);
  const f1 = OUT + '/pic1.png', f2 = OUT + '/pic2.png';
  fs.writeFileSync(f1, Buffer.from(await mk(3000, 2000, 7), 'base64')); fs.writeFileSync(f2, Buffer.from(await mk(600, 400, 9), 'base64'));
  await open(pA, qPic.key);
  await tap(pA, '[data-act=memo]'); await pA.waitForSelector('#mmemo');
  assert(!(await pA.$('[data-act=memoEdit]')), '메모가 없는데 보기 화면');
  await pA.type('#mkw', '그림키워드'); await pA.type('#mmemo', '첫 줄\n- 가지 하나\n- 가지 둘');
  const [fc] = await Promise.all([pA.waitForFileChooser(), tap(pA, '[data-act=picAdd]')]); await fc.accept([f1, f2]);
  await waitFor(pA, () => document.querySelectorAll('#mpics .pic img[src^="blob:"]').length === 2, null, 30000);
  const ids0 = await J(pA, () => [...document.querySelectorAll('#mpics [data-act=picDel]')].map(b => b.dataset.id));
  await tap(pA, `#mpics [data-act=picDel][data-id="${ids0[1]}"]`);
  await waitFor(pA, () => document.querySelectorAll('#mpics .pic').length === 1);
  await tap(pA, '[data-act=memoSide][data-v=q]'); await tap(pA, '[data-act=memoSave]');
  await pA.waitForSelector('[data-act=memoEdit]');
  const view = await J(pA, () => { const s = document.getElementById('sheet'); return {li: [...s.querySelectorAll('.mtx li')].map(x => x.textContent), p: s.querySelector('.mtx p')?.textContent, kw: [...s.querySelectorAll('.kws span')].map(x => x.textContent), saved: s.querySelector('.saved')?.textContent || ''}; });
  assert(JSON.stringify(view.li) === '["가지 하나","가지 둘"]' && view.p === '첫 줄' && view.kw[0] === '그림키워드' && /저장/.test(view.saved), '보기 화면 ' + JSON.stringify(view));
  await waitFor(pA, () => { const im = document.querySelector('#sheet .pics.big img'); return im && im.complete && im.naturalWidth > 0; }, null, 15000);
  const id = ids0[0];
  await waitFor(pA, () => window.__jd.store.pending() === 0, null, 20000);
  const pdocs = await listDocs(UID, 'pic'), pd = pdocs.find(d => d.name.endsWith('/' + id));
  assert(pdocs.length === 1 && pd, '그림 문서 ' + pdocs.length);
  const f = pd.fields, bytes = Buffer.from(f.data.bytesValue, 'base64'), W = Number(f.w.integerValue), H = Number(f.h.integerValue);
  assert(f.mime.stringValue === 'image/webp' && W <= 2000 && H <= 2000 && Math.abs(W / H - 1.5) < 0.01 && bytes.length <= 700 * 1024 && bytes.length === Number(f.size.integerValue) && f.key.stringValue === qPic.key, '그림 문서 칸 ' + JSON.stringify({mime: f.mime, W, H, n: bytes.length}));
  assert(bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP', 'webp가 아님');
  const nd = await J(pA, k => window.__jd.st.notes[k], qPic.key);
  assert(nd.pics.length === 1 && nd.pics[0].id === id && nd.pics[0].w === W && nd.pics[0].h === H, '메모 pics ' + JSON.stringify(nd.pics));
  // 크게 보기: 확대하면 원래 크기 이상, Esc는 크게 보기만 닫음
  await tap(pA, '#sheet .pics.big [data-act=picView]');
  await waitFor(pA, () => { const im = document.querySelector('#pv img'); return im && im.naturalWidth > 0; });
  await pA.click('#pv [data-pv=zoom]');
  const zw = await J(pA, () => document.querySelector('#pv img').getBoundingClientRect().width);
  assert(zw >= W, '확대 폭 ' + zw);
  await pA.keyboard.press('Escape');
  await waitFor(pA, () => !document.getElementById('pv') && window.__jd.S.sheet === 'memo');
  // 수정하다 취소하면 그대로
  await tap(pA, '[data-act=memoEdit]'); await pA.waitForSelector('#mmemo'); await pA.type('#mmemo', ' 취소할 글');
  await tap(pA, '[data-act=memoCancel]'); await pA.waitForSelector('[data-act=memoEdit]');
  assert(await J(pA, k => window.__jd.st.notes[k].memo === '첫 줄\n- 가지 하나\n- 가지 둘', qPic.key), '취소했는데 바뀜');
  await tap(pA, '[data-act=memoClose]'); await waitFor(pA, () => !window.__jd.S.sheet);
  // 카드 메모 칸(문제와 함께)에 작은 그림, 눌러 크게
  await waitFor(pA, () => { const im = document.querySelector('.side .memo .pics img'); return im && im.naturalWidth > 0; });
  await tap(pA, '.side .memo [data-act=picView]'); await pA.waitForSelector('#pv'); await pA.click('#pv [data-pv=close]');
  await waitFor(pA, () => !document.getElementById('pv'));
  // 다른 기기(B): 서버에서 받아 보임
  await waitFor(pB, ([k, i]) => window.__jd.st.notes[k]?.pics?.[0]?.id === i, [qPic.key, id], 15000);
  await open(pB, qPic.key);
  await waitFor(pB, () => { const im = document.querySelector('.side .memo .pics img'); return im && im.naturalWidth > 0; }, null, 15000);
  // 백업에 그림, 빈 계정에 복원하면 같은 그림
  const dl = OUT + '/dl'; fs.rmSync(dl, {recursive: true, force: true}); fs.mkdirSync(dl, {recursive: true});
  const cdp = await A.target().createCDPSession(); await cdp.send('Browser.setDownloadBehavior', {behavior: 'allow', downloadPath: dl});
  await go(pA, '#settings'); await press(pA, '[data-act=backup]'); await pA.waitForSelector('[data-act=bkYes]');
  for (let i = 0; i < 50 && !fs.readdirSync(dl).some(x => /^jidosa2_backup_\d{12}\.json$/.test(x)); i++) await sleep(200);
  const bf = path.join(dl, fs.readdirSync(dl).find(x => /^jidosa2_backup_\d{12}\.json$/.test(x)));
  const bkText = await J(pA, () => document.getElementById('sheet').textContent);
  await press(pA, '[data-act=bkYes]');
  const bk = JSON.parse(fs.readFileSync(bf, 'utf8'));
  assert(bk.pic?.[id]?.b64 === f.data.bytesValue && bk.pic[id].key === qPic.key && /그림 1장/.test(bkText), '백업 그림 ' + Object.keys(bk.pic || {}).length + ' / ' + bkText.slice(0, 80));
  const C2 = await device('C'), pC = await newPage(C2, errs, 'C');
  await login(pC, 'empty@test.kr', 'pw123456');
  await go(pC, '#settings'); await pC.waitForSelector('[data-act=restPick]');
  const [fc2] = await Promise.all([pC.waitForFileChooser(), pC.click('[data-act=restPick]')]); await fc2.accept([bf]);
  await pC.waitForSelector('[data-act=restGo]');
  const cmp = (await text(pC, '.cmp')).replace(/\s+/g, ' ');
  assert(/그림/.test(cmp), '복원 확인 창에 그림 줄 없음 ' + cmp);
  await pC.click('[data-act=restGo]');
  let rp = null;
  for (let i = 0; i < 40 && !rp; i++) { await sleep(250); rp = (await listDocs(UID2, 'pic')).find(d => d.name.endsWith('/' + id)); }
  assert(rp && rp.fields.data.bytesValue === f.data.bytesValue, '복원한 그림이 다름');
  await C2.close();
  // B에서 그림을 빼면 A에서도 빠지고 그림 문서가 지워짐
  await tap(pB, '[data-act=memo]'); await tap(pB, '[data-act=memoEdit]'); await tap(pB, '#mpics [data-act=picDel]');
  await tap(pB, '[data-act=memoSave]'); await pB.waitForSelector('[data-act=memoEdit]');
  await waitFor(pA, k => window.__jd.st.notes[k] && !(window.__jd.st.notes[k].pics || []).length, qPic.key, 15000);
  await waitFor(pB, () => window.__jd.store.pending() === 0, null, 20000);
  for (let i = 0; i < 20 && (await listDocs(UID, 'pic')).length; i++) await sleep(250); // 그림 문서는 메모 쓰기가 서버에 닿은 뒤 지움(조금 늦게 사라짐)
  assert(!(await listDocs(UID, 'pic')).length, '뺀 그림 문서가 남음');
  await tap(pB, '[data-act=memoClose]');
  return `그림 ${W}×${H} webp ${Math.round(bytes.length / 1024)}KB(원본 3000×2000 PNG ${Math.round(fs.statSync(f1).size / 1024)}KB) · 보기·수정·취소 · B에 보임 · 백업·복원 · B에서 빼면 지워짐 / ${cmp}`;
});

const qMS = take(q => q.subs.length >= 3 && q.kind !== '공통' && Array.isArray(q.tipq) && q.tipq[0] && q.tipq[1] && q.tipq[0] !== q.tipq[1]);
await step('18. 물음이 여럿인 문항: 메모·키워드·보이는 때는 물음마다(물음 1은 예전 메모 칸), 다른 기기에도 물음별로', async () => {
  const side = p => J(p, () => document.querySelector('.side .memo')?.innerText || '');
  const kwHint = p => J(p, () => { const S = window.__jd.S; S.card.hint = 1; window.__jd.card.renderCard(); return [...document.querySelectorAll('.hint p b')].some(b => b.textContent.startsWith('내 키워드')); });
  await open(pA, qMS.key); await J(pA, () => window.__jd.card.reveal());
  assert(!(await side(pA)), '메모가 없는데 메모 칸');
  await tap(pA, '[data-act=memo]'); await pA.waitForSelector('#mmemo');
  const h1 = await text(pA, '#sheet h2');
  await pA.type('#mkw', '물음일키'); await pA.type('#mmemo', '물음1 메모'); await tap(pA, '[data-act=memoSave]'); await pA.waitForSelector('[data-act=memoEdit]');
  const v1 = await text(pA, '#sheet h2');
  await tap(pA, '[data-act=memoClose]'); await waitFor(pA, () => !window.__jd.S.sheet);
  assert(/물음1 메모/.test(await side(pA)) && await kwHint(pA), '물음 1 메모 칸·내 키워드 힌트');
  // 물음 2: 물음 1 메모·키워드가 안 보이고, 메모를 누르면 빈 입력 화면
  await J(pA, () => { window.__jd.card.nextSub(); }); await waitFor(pA, () => window.__jd.S.card.si === 1); await J(pA, () => window.__jd.card.reveal());
  assert(!(await side(pA)) && !(await kwHint(pA)), '물음 2에 물음 1 메모나 키워드가 보임');
  await tap(pA, '[data-act=memo]'); await pA.waitForSelector('#mmemo');
  const e2 = await J(pA, () => ({h: document.querySelector('#sheet h2').textContent, m: document.getElementById('mmemo').value, k: document.getElementById('mkw').value}));
  assert(e2.h === '물음 2 메모 고치기' && !e2.m && !e2.k, '물음 2 입력 화면 ' + JSON.stringify(e2));
  await pA.type('#mmemo', '물음2 메모'); await tap(pA, '[data-act=memoSide][data-v=q]'); await tap(pA, '[data-act=memoSave]'); await pA.waitForSelector('[data-act=memoEdit]');
  const v2 = await J(pA, () => ({h: document.querySelector('#sheet h2').textContent, o: document.querySelector('#sheet .othm')?.textContent || ''}));
  assert(h1 === '물음 1 메모 고치기' && v1 === '물음 1 메모' && v2.h === '물음 2 메모' && /물음 1에도 메모가 있어요/.test(v2.o), '제목·다른 물음 안내 ' + JSON.stringify([h1, v1, v2]));
  await tap(pA, '[data-act=memoClose]'); await waitFor(pA, () => !window.__jd.S.sheet);
  const nd = await J(pA, k => window.__jd.st.notes[k], qMS.key);
  assert(nd.memo === '물음1 메모' && nd.kw[0] === '물음일키' && nd.side !== 'q' && nd.subs['1'].memo === '물음2 메모' && nd.subs['1'].side === 'q' && !nd.subs['1'].kw.length, '메모 문서 ' + JSON.stringify(nd));
  // 물음 3은 아직 메모 없음, 물음 2 메모는 '문제와 함께'라 정답을 열기 전에도 물음 2에서만 보임
  await J(pA, () => { window.__jd.card.nextSub(); }); await waitFor(pA, () => window.__jd.S.card.si === 2);
  assert(!(await side(pA)), '물음 3에 다른 물음 메모');
  // 다른 기기(B): 물음별로 받음
  await waitFor(pB, k => window.__jd.st.notes[k]?.subs?.['1']?.memo === '물음2 메모', qMS.key, 15000);
  await open(pB, qMS.key);
  assert(!(await side(pB)), 'B 물음 1: 정답 전에 메모가 보임(정답을 연 뒤로 둔 메모)');
  await J(pB, () => { window.__jd.card.nextSub(); }); await waitFor(pB, () => window.__jd.S.card.si === 1);
  const b2 = await side(pB);
  assert(/물음2 메모/.test(b2) && !/물음1 메모/.test(b2), 'B 물음 2 메모 칸 ' + b2);
  // 골라 보기 '내 메모' 묶음에 들어감
  assert(await J(pA, k => window.__jd.C.noteAny(window.__jd.st.notes[k]), qMS.key), '내 메모 묶음');
  return `${qMS.no}: 물음 1·2 메모 따로, 물음 2 '문제와 함께', 다른 물음 안내, B에도 물음별로`;
});

const qB1 = take(q => q.qtype === '단답형' && q.kind !== '공통' && q.subs.length === 1);
const qB2 = take(q => q.qtype === '단답형' && q.kind !== '공통' && q.subs.length === 1);
const qB3 = take(q => q.qtype === '단답형' && q.kind !== '공통' && q.subs.length === 1);
await step('19. 이전 문제: 앞 문항을 정답이 열린 채로 다시 보고, 시간을 다시 고르면 기록을 바꿔 씀(회독 수·내 답안 한 번), 그대로 두기는 안 바꿈, 끝 화면에서도', async () => {
  const keys = [qB1.key, qB2.key, qB3.key], onCard = (k, b) => waitFor(pA, ([k, b]) => window.__jd.S.card?.key === k && (b == null ? window.__jd.S.card.back == null : window.__jd.S.card.back === b), [k, b]);
  await J(pA, ks => window.__jd.card.startPick(ks, '이전 시험'), keys);
  await onCard(qB1.key); await cardReady(pA);
  assert(!(await pA.$('[data-act=back]')), '첫 문항에 이전 단추');
  // 1번: 답을 쓰고 3일을 잘못 고름
  const wasType = !!(await pA.$('#ta')); // 아래 '쓰기' 단추는 없어짐(2026-12-17): 위쪽 탭으로 타이핑을 열었다가 되돌린다
  if (!wasType) await press(pA, '.solve [data-act=solve][data-v=type]');
  await pA.waitForSelector('#ta'); await pA.type('#ta', '이전 시험 답');
  if (!wasType) { await press(pA, '.solve [data-act=solve][data-v=recall]'); await waitFor(pA, () => !document.querySelector('#ta')); }
  await pA.click('[data-act=rev]'); await pA.waitForSelector('.ans');
  await press(pA, '.ans button.it');
  await pA.click(pickSel('3일'));
  await onCard(qB2.key); await cardReady(pA);
  const r1 = await rec(pA, qB1.key), a1 = await J(pA, k => window.__jd.st.ans[k]?.list?.length || 0, qB1.key);
  assert(r1.reps === 1 && r1.p === 3 * 1440 && a1 === 1, '처음 고른 기록 ' + JSON.stringify([r1.reps, r1.p, a1]));
  // 2번: 정답을 열고 하나 체크한 채로 이전
  await pA.click('[data-act=rev]'); await pA.waitForSelector('.ans'); await press(pA, '.ans button.it');
  const ck2 = await J(pA, () => JSON.stringify(window.__jd.S.card.checks));
  await press(pA, 'header [data-act=back]');
  await onCard(qB1.key, 0);
  const v = await J(pA, () => ({rev: window.__jd.S.card.revealed, ta: window.__jd.S.card.texts[0], bar: document.getElementById('bar').innerText, was: document.querySelector('.tbtn.was')?.dataset.i, note: !!document.querySelector('.backn'), more: !!document.querySelector('header [data-act=back]'), chip: document.querySelector('.meta .chip.rnd')?.textContent}));
  assert(v.rev && v.ta === '이전 시험 답' && /처음 고른 것 3일/.test(v.bar) && v.was === '5' && v.note && !v.more && v.chip === r1.nd + '회독', '이전 화면 ' + JSON.stringify(v));
  // 1일로 다시 고르면 기록을 바꿔 쓰고(회독 수 1, 내 답안 1개) 하던 2번으로(체크 그대로)
  await pA.click(pickSel('1일'));
  await onCard(qB2.key);
  // 먼저 고른 것의 늦은 스냅숏이 잠깐 덮을 수 있어 바뀐 값이 올 때까지 기다림(5초 넘으면 아래에서 실패)
  await waitFor(pA, k => { const l = window.__jd.st.ans[k]?.list; return l?.length === 1 && l[0].p === 1440; }, qB1.key, 5000).catch(() => {});
  const r1b = await rec(pA, qB1.key), a1b = await J(pA, k => window.__jd.st.ans[k].list, qB1.key);
  const s2 = await J(pA, () => ({rev: window.__jd.S.card.revealed, ck: JSON.stringify(window.__jd.S.card.checks), done: window.__jd.S.sess.done.map(d => d.p)}));
  assert(r1b.reps === 1 && r1b.p === 1440 && r1b.hist.length === r1.hist.length && r1b.at > r1.at && r1b.nd === r1.nd && r1b.rd.at(-1).p === 1440, '다시 고른 기록 ' + JSON.stringify([r1b.reps, r1b.p, r1b.hist.length, r1.hist.length, r1b.nd, r1.nd, r1b.rd]));
  if (!(a1b.length === 1 && a1b[0].p === 1440)) console.log('DIAG19', JSON.stringify(await J(pA, k => ({err: window.__jd.st.lastErr, pend: window.__jd.st.pend, ans: window.__jd.st.ans[k], hist: (window.__jd.S.sess.hist || []).filter(h => h.key === k).map(h => ({at: h.at, p: h.p, tx: h.card?.texts}))}), qB1.key)));
  assert(a1b.length === 1 && a1b[0].p === 1440 && a1b[0].text === '이전 시험 답', '다시 고른 내 답안 ' + JSON.stringify(a1b));
  assert(s2.rev && s2.ck === ck2 && JSON.stringify(s2.done) === '[1440]', '하던 문항 ' + JSON.stringify(s2));
  // 다시 이전 → 그대로 두기: 기록 안 바뀜
  await press(pA, 'header [data-act=back]'); await onCard(qB1.key, 0);
  assert(/처음 고른 것 1일/.test(await J(pA, () => document.getElementById('bar').innerText)), '바꾼 시간이 처음 고른 것으로 안 보임');
  await press(pA, '.backn [data-act=backKeep]'); await onCard(qB2.key);
  assert((await rec(pA, qB1.key)).at === r1b.at, '그대로 두기인데 기록이 바뀜');
  // 2번 10분, 3번 1일 → 끝 화면에서 이전 두 번(3번 → 2번), 2번을 키 7(5일)로
  await pA.click(pickSel('10분')); await onCard(qB3.key); await cardReady(pA);
  await pA.click('[data-act=rev]'); await pA.waitForSelector('.ans'); await pA.click(pickSel('1일'));
  await waitFor(pA, () => window.__jd.S.view === 'end');
  await press(pA, '[data-act=back]'); await onCard(qB3.key, 2);
  await press(pA, 'header [data-act=back]'); await onCard(qB2.key, 1);
  await pA.keyboard.press('Digit7');
  await waitFor(pA, () => window.__jd.S.view === 'end');
  const r2 = await rec(pA, qB2.key), dn = await J(pA, () => window.__jd.S.sess.done.map(d => d.p));
  assert(r2.reps === 1 && r2.p === 5 * 1440 && JSON.stringify(dn) === '[1440,7200,1440]', '끝 화면에서 다시 고름 ' + JSON.stringify([r2.reps, r2.p, dn]));
  // 다른 기기(B)에는 마지막으로 고른 기록만
  await waitFor(pB, ([k1, k2]) => window.__jd.st.recs[k1]?.p === 1440 && window.__jd.st.recs[k2]?.p === 7200, [qB1.key, qB2.key], 15000);
  assert((await J(pB, k => window.__jd.st.recs[k].reps, qB1.key)) === 1, 'B 회독 수');
  return '3일 → 1일로 바꿈(회독 1·내 답안 1개), 하던 문항 체크 그대로, 그대로 두기, 끝 화면에서 키 7로 5일, B에도 마지막 것만';
});

await step('20. 손글씨: 위쪽 탭 셋(아래 쓰기 단추 없음), S펜·마우스로 쓰고 손가락은 화면 넘기기(펜 바로 뒤 손바닥은 무시), 지우개·S펜 옆 단추·되돌리기·모두 지우기, 정답 뒤 빨간 펜, 폭이 바뀌어도 그대로, 메모에 붙이기, 다시 풀기·다음 문항이면 지움', async () => {
  const qH = take(q => q.subs.length === 1 && !q.passage && q.kind !== '공통'), qH2 = take(q => q.subs.length === 1 && !q.passage && q.kind !== '공통');
  await pA.setViewport({width: 900, height: 500});
  await go(pA, '#today'); await press(pA, '[data-act=solve][data-v=hand]');
  await open(pA, qH.key); await pA.waitForSelector('#inkcv');
  const t0 = await J(pA, () => ({segs: [...document.querySelectorAll('.solve [data-act=solve]')].map(b => b.textContent + (b.classList.contains('on') ? '*' : '')).join(), wr: !!document.querySelector('[data-act=wr]'), ta: !!document.querySelector('#ta'), bar: document.getElementById('bar').innerText.replace(/\s+/g, ' ')}));
  assert(t0.segs === '떠올리기,손글씨*,타이핑' && !t0.wr && !t0.ta && !/쓰기/.test(t0.bar), '탭·아래 막대 ' + JSON.stringify(t0));
  const cdp = await pA.target().createCDPSession();
  const padBox = async () => { await J(pA, () => { const cv = document.querySelector('#inkcv'); window.scrollTo(0, cv.getBoundingClientRect().top + window.scrollY - 70); }); await sleep(80); return (await pA.$('#inkcv')).boundingBox(); }; // 판 윗변을 고정 머리(52px) 바로 아래로
  const strokes = () => J(pA, () => (window.__jd.S.card.ink?.[window.__jd.S.card.si]?.s || []).map(s => s.c + s.p.length));
  const pen = async (pts, buttons = 1) => { // CDP로 S펜(pointerType pen) 획
    const b = await padBox(), P = pts.map(([x, y]) => [b.x + x, b.y + y]);
    await cdp.send('Input.dispatchMouseEvent', {type: 'mousePressed', x: P[0][0], y: P[0][1], button: 'left', buttons, clickCount: 1, pointerType: 'pen', force: 0.5});
    for (const [x, y] of P.slice(1)) await cdp.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x, y, button: 'left', buttons, pointerType: 'pen', force: 0.6});
    const l = P[P.length - 1]; await cdp.send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: l[0], y: l[1], button: 'left', buttons: 0, clickCount: 1, pointerType: 'pen'});
    await sleep(60);
  };
  const finger = async (x, y0, y1) => { // 손가락으로 판 위를 끌고, 끌기 전후 화면 위치를 돌려준다
    const b = await padBox(), X = b.x + x, Y0 = b.y + y0, Y1 = b.y + y1, tp = y => [{x: X, y, radiusX: 4, radiusY: 4, force: 0.5, id: 1}], before = await J(pA, () => window.scrollY);
    await cdp.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: tp(Y0)});
    for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: tp(Y0 + (Y1 - Y0) * i / 6)});
    await cdp.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []}); await sleep(400);
    return {before, after: await J(pA, () => window.scrollY)}; };
  const line = (x0, y0, x1, y1, n = 8) => Array.from({length: n + 1}, (_, i) => [x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n]);
  // 펜 획 A(검정), 펜을 막 뗀 손가락은 손바닥으로 보고 무시
  await pen(line(40, 40, 260, 60));
  const f1 = await finger(400, 200, 80), a1 = await strokes();
  assert(a1.length === 1 && a1[0][0] === 'k' && f1.after === f1.before, '펜 획·손바닥 무시 ' + JSON.stringify([a1, f1]));
  // 잠시 뒤 손가락: 그리지 않고 화면을 넘김
  await sleep(800); const f2 = await finger(400, 220, 100), a2 = await strokes();
  assert(a2.length === 1 && f2.after > f2.before + 40, '손가락 넘기기 ' + JSON.stringify([a2, f2]));
  // 마우스 획 B(PC)
  { const b = await padBox(); await pA.mouse.move(b.x + 60, b.y + 160); await pA.mouse.down(); for (let i = 1; i <= 8; i++) await pA.mouse.move(b.x + 60 + i * 25, b.y + 160 + i * 4); await pA.mouse.up(); await sleep(60); }
  assert((await strokes()).length === 2, '마우스 획 ' + JSON.stringify(await strokes()));
  // 지우개로 A를 지우고 되돌리기, 모두 지우기와 되돌리기, 한 획 되돌리기
  await tap(pA, '[data-act=inkErase]'); await pen(line(150, 20, 150, 90)); const e1 = await strokes();
  await tap(pA, '[data-act=inkUndo]'); const e2 = await strokes();
  await tap(pA, '[data-act=inkPen]'); await tap(pA, '[data-act=inkClear]'); const e3 = await strokes();
  await tap(pA, '[data-act=inkUndo]'); const e4 = await strokes();
  assert(e1.length === 1 && e2.length === 2 && e3.length === 0 && e4.length === 2, '지우개·되돌리기·모두 지우기 ' + JSON.stringify([e1, e2, e3, e4]));
  // S펜 옆 단추를 누른 채 그으면 지우개(펜 도구 그대로)
  await pen(line(150, 20, 150, 90), 3); const e5 = await strokes();
  assert(e5.length === 1 && await J(pA, () => document.querySelector('[data-act=inkPen]').classList.contains('on')), 'S펜 옆 단추 지우개 ' + JSON.stringify(e5));
  await tap(pA, '[data-act=inkUndo]');
  // 갤럭시 탭 크롬식: 옆 단추를 누르면 pointerdown 없이 buttons 1·압력 0인 움직임만 온다 → 지우개, 빈 곳에선 아무것도 안 그림
  const glide = async pts => {
    const b = await padBox(); for (const [x, y] of pts) await cdp.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: b.x + x, y: b.y + y, button: 'none', buttons: 1, pointerType: 'pen', force: 0});
    const l = pts[pts.length - 1]; await cdp.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: b.x + l[0], y: b.y + l[1], button: 'none', buttons: 0, pointerType: 'pen'}); await sleep(60);
  };
  await glide(line(150, 20, 150, 90)); const e6 = await strokes();
  assert(e6.length === 1 && await J(pA, () => document.querySelector('[data-act=inkPen]').classList.contains('on')), '갤럭시 탭식 옆 단추 지우개 ' + JSON.stringify(e6));
  await tap(pA, '[data-act=inkUndo]'); await glide(line(300, 110, 380, 110)); const e7 = await strokes();
  assert(e7.length === 2, '옆 단추로 빈 곳을 지나가면 그림이 생김 ' + JSON.stringify(e7));
  // 정답을 열면 빨간 펜, 앞 글씨는 검정 그대로, 판은 정답 위에 남음
  await pA.click('[data-act=rev]'); await pA.waitForSelector('.ans');
  const r0 = await J(pA, () => ({lab: document.querySelector('[data-act=inkPen]').textContent, order: !!(document.querySelector('.ink').compareDocumentPosition(document.querySelector('.ans')) & 4)}));
  await pen(line(60, 260, 300, 250)); const r1 = await strokes();
  assert(r0.lab === '빨간 펜' && r0.order && r1.length === 3 && r1[2][0] === 'r' && r1[0][0] === 'k', '빨간 펜 ' + JSON.stringify([r0, r1]));
  // 폭이 바뀌어도(태블릿 세로·폰) 같은 획을 다시 그림
  const ink0 = await J(pA, () => JSON.stringify(window.__jd.S.card.ink));
  await pA.setViewport({width: 412, height: 800}); await sleep(300);
  const px = await J(pA, () => { const cv = document.querySelector('#inkcv'), d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let n = 0; for (let i = 0; i < d.length; i += 16) if (d[i + 3] > 200 && (d[i] < 90 || (d[i] > 150 && d[i + 1] < 110))) n++; return {w: cv.width, css: cv.clientWidth, n}; }); // 검정·빨강 획 점(줄은 밝은 회색이라 안 셈)
  assert(ink0 === await J(pA, () => JSON.stringify(window.__jd.S.card.ink)) && px.css < 412 && px.n > 20, '폭 바뀜 ' + JSON.stringify(px));
  await pA.setViewport({width: 900, height: 500});
  // 메모에 붙이기: 물음 메모 그림이 하나 늘고 메모 상자에 보임
  const k = qH.key, pics0 = await J(pA, k => (window.__jd.st.notes[k]?.pics || []).length, k);
  await tap(pA, '[data-act=inkMemo]');
  await waitFor(pA, ([k, n]) => (window.__jd.st.notes[k]?.pics || []).length === n + 1 && document.querySelector('.memo .pic'), [k, pics0], 15000);
  const pic = await J(pA, k => window.__jd.st.notes[k].pics.at(-1), k);
  assert(pic.w > 100 && pic.h > 40, '메모 그림 ' + JSON.stringify(pic));
  // 다시 풀기면 지우고, 시간을 고른 다음 문항은 빈 판
  await tap(pA, '[data-act=retry]'); await waitFor(pA, () => !window.__jd.S.card.revealed);
  assert((await strokes()).length === 0 && await J(pA, () => document.querySelector('[data-act=inkClear]').disabled), '다시 풀기 뒤 손글씨');
  await pen(line(40, 40, 200, 60)); await pA.click('[data-act=rev]'); await pA.waitForSelector('.ans');
  await J(pA, ks => window.__jd.card.startPick(ks, '손글씨'), [k, qH2.key]);
  await waitFor(pA, k => window.__jd.S.card?.key === k, k); await pA.click('[data-act=rev]'); await pA.waitForSelector('.ans');
  await pA.click(pickSel('1일')); await waitFor(pA, k => window.__jd.S.card?.key === k, qH2.key); await pA.waitForSelector('#inkcv');
  assert((await strokes()).length === 0, '다음 문항 손글씨 ' + JSON.stringify(await strokes()));
  await pA.screenshot({path: OUT + '/e20-hand-900.png'});
  await cdp.detach();
  await go(pA, '#today'); await press(pA, '[data-act=solve][data-v=recall]');
  return `펜·마우스 획, 손바닥 무시·손가락 넘기기 ${f2.after - f2.before}px, 지우개·옆 단추·되돌리기·모두 지우기, 빨간 펜, 폭 412에서 다시 그림(점 ${px.n}), 메모 그림 ${pic.w}×${pic.h}, 다시 풀기·다음 문항 빈 판`;
});

await step('21. 메모 단추: 정답 전 아래 막대 [힌트][메모][정답 보기], 메모 창의 닫기·취소가 그 자리(폭 412·700·1280), 긴 메모도 닫기·수정 줄은 창 맨 아래, 보기 화면은 바깥을 눌러 닫힘(고치는 중엔 안 닫힘)', async () => {
  const qM = take(q => q.subs.length === 1 && !q.passage && q.kind !== '공통');
  await go(pA, '#today');
  const shut = () => J(pA, () => document.getElementById('sheet').hidden);
  const spot = async (w, sel) => { // 아래 막대 '메모'를 눌러 열고, 같은 자리를 다시 눌러 닫는다
    await pA.setViewport({width: w, height: 760});
    await open(pA, qM.key);
    const order = await J(pA, () => [...document.querySelectorAll('#bar .bb button')].map(b => b.dataset.act).join());
    assert(order === 'hint,memo,rev', `폭 ${w} 아래 막대 ` + order);
    const mb = await (await pA.$('#bar [data-act=memo]')).boundingBox(), x = mb.x + mb.width / 2, y = mb.y + mb.height / 2;
    await pA.mouse.click(x, y); await pA.waitForSelector('#sheet .sh.mm ' + sel);
    const cb = await (await pA.$('#sheet ' + sel)).boundingBox();
    assert(x >= cb.x && x <= cb.x + cb.width && y >= cb.y && y <= cb.y + cb.height, `폭 ${w} 닫기 자리 ` + JSON.stringify({x, y, cb}));
    await pA.mouse.click(x, y); await waitFor(pA, () => document.getElementById('sheet').hidden);
    return Math.round(Math.abs(cb.y + cb.height / 2 - y));
  };
  const d0 = await spot(412, '[data-act=memoCancel]'); // 메모가 없으면 입력 화면의 취소
  // 긴 메모(40줄)를 저장하면 보기 화면에서도 닫기·수정 줄이 창 맨 아래
  await tap(pA, '#bar [data-act=memo]'); await pA.waitForSelector('#mmemo');
  await J(pA, () => { document.getElementById('mmemo').value = Array.from({length: 40}, (_, i) => '- 긴 메모 줄 ' + (i + 1)).join('\n'); });
  await tap(pA, '[data-act=memoSave]'); await pA.waitForSelector('#sheet [data-act=memoEdit]');
  const lay = await J(pA, () => { const b = document.querySelector('#sheet .shb'), f = document.querySelector('#sheet .shf').getBoundingClientRect(); return {over: b.scrollHeight > b.clientHeight + 50, fb: Math.round(innerHeight - f.bottom)}; });
  assert(lay.over && lay.fb >= 0 && lay.fb <= 40, '긴 메모 아래 줄 ' + JSON.stringify(lay));
  await pA.mouse.click(5, 5); await waitFor(pA, () => document.getElementById('sheet').hidden); // 보기 화면: 바깥 누르면 닫힘
  const ds = [];
  for (const w of [412, 700, 1280]) ds.push(await spot(w, '[data-act=memoClose]'));
  // 넓은 화면: 오른쪽 빈 칸을 눌러도 닫힘, 고치는 중엔 바깥을 눌러도 안 닫힘
  await tap(pA, '#bar [data-act=memo]'); await pA.waitForSelector('#sheet [data-act=memoEdit]');
  await pA.mouse.click(1100, 700); await waitFor(pA, () => document.getElementById('sheet').hidden);
  await tap(pA, '#bar [data-act=memo]'); await pA.waitForSelector('#sheet [data-act=memoEdit]');
  await tap(pA, '#sheet [data-act=memoEdit]'); await pA.waitForSelector('#mmemo');
  await pA.mouse.click(5, 5); await sleep(200);
  assert(!(await shut()) && await pA.$('#mmemo'), '고치는 중 바깥 누름에 닫힘');
  await tap(pA, '#sheet [data-act=memoCancel]'); await pA.waitForSelector('#sheet [data-act=memoClose]');
  await pA.screenshot({path: OUT + '/e21-memo-1280.png'});
  await tap(pA, '#sheet [data-act=memoClose]'); await waitFor(pA, () => document.getElementById('sheet').hidden);
  await pA.setViewport({width: 412, height: 900});
  return `막대 힌트·메모·정답 보기, 닫기 자리 맞음(412 취소 / 412·700·1280 닫기, 세로 차이 ${[d0, ...ds].join('·')}px), 긴 메모 아래 줄 고정, 바깥 누름 닫힘(넓은 화면 오른쪽 칸 포함), 고치는 중엔 안 닫힘`;
});

await step('22. 바깥 누르기: 손글씨 판·타이핑 칸 밖을 손가락·S펜으로 톡 누르면 떠올리기(다음 문항도), 쓴 것은 남음, 손바닥(펜 바로 뒤·넓게 닿음)·끌기·단추·판 가까이·마우스는 그대로', async () => {
  const q1 = take(q => q.subs.length === 1 && !q.passage && q.kind !== '공통'), q2 = take(q => q.subs.length === 1 && !q.passage && q.kind !== '공통');
  await pA.setViewport({width: 900, height: 700});
  await go(pA, '#today'); await press(pA, '[data-act=solve][data-v=hand]');
  await J(pA, ks => window.__jd.card.startPick(ks, '바깥 누르기'), [q1.key, q2.key]);
  await waitFor(pA, k => window.__jd.S.card?.key === k, q1.key); await cardReady(pA); await pA.waitForSelector('#inkcv');
  await J(pA, () => { window.scrollTo(0, 0); });
  const cdp = await pA.target().createCDPSession();
  const now = () => J(pA, () => ({solve: window.__jd.S.solve, pad: !!document.querySelector('#inkcv'), ta: !!document.querySelector('#ta')}));
  const mid = async sel => { const b = await (await pA.$(sel)).boundingBox(); return [b.x + b.width / 2, b.y + Math.min(b.height / 2, 14)]; };
  const touch = async (x, y, r = 4, dy = 0) => { // 손가락 톡(dy: 끌기)
    const tp = yy => [{x, y: yy, radiusX: r, radiusY: r, force: 0.5, id: 1}];
    await cdp.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: tp(y)});
    for (let i = 1; dy && i <= 5; i++) await cdp.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: tp(y + dy * i / 5)});
    await sleep(40); await cdp.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []}); await sleep(250);
  };
  const penTap = async (x, y) => {
    await cdp.send('Input.dispatchMouseEvent', {type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, pointerType: 'pen', force: 0.5});
    await cdp.send('Input.dispatchMouseEvent', {type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1, pointerType: 'pen'}); await sleep(250);
  };
  const stroke = async () => { const b = await (await pA.$('#inkcv')).boundingBox(), P = Array.from({length: 9}, (_, i) => [b.x + 40 + i * 20, b.y + 40 + i * 2]);
    await cdp.send('Input.dispatchMouseEvent', {type: 'mousePressed', x: P[0][0], y: P[0][1], button: 'left', buttons: 1, clickCount: 1, pointerType: 'pen', force: 0.5});
    for (const [x, y] of P.slice(1)) await cdp.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x, y, button: 'left', buttons: 1, pointerType: 'pen', force: 0.6});
    await cdp.send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: P[8][0], y: P[8][1], button: 'left', buttons: 0, clickCount: 1, pointerType: 'pen'}); await sleep(60); };
  const nInk = () => J(pA, () => (window.__jd.S.card.ink?.[window.__jd.S.card.si]?.s || []).length);
  // 펜으로 쓰고 곧바로 문제 글을 손가락으로 톡: 손바닥으로 보고 그대로
  await stroke(); let [x, y] = await mid('.stem'); await touch(x, y); const s1 = await now();
  await sleep(1100);
  await touch(x, y, 30); const s2 = await now(); // 넓게 닿음(손바닥)
  await touch(x, y, 4, 40); const s3 = await now(); // 끌기
  { const [bx, by] = await mid('[data-act=inkPen]'); await touch(bx, by); } const s4 = await now(); // 판 도구 단추
  const pb = await (await pA.$('#inkpad')).boundingBox(), nx = pb.x - 10, ny = pb.y + 60;
  const nearIn = await J(pA, ([x, y]) => { const el = document.elementFromPoint(x, y); return !!el?.closest('#app .card') && !el.closest('.ink'); }, [nx, ny]);
  await touch(nx, ny); const s5 = await now(); // 판 왼쪽 가장자리 10px
  await pA.mouse.click(x, y); await sleep(150); const s6 = await now(); // PC 마우스
  assert([s1, s2, s3, s4, s5, s6].every(s => s.solve === 'hand' && s.pad), '바뀌면 안 되는데 바뀜 ' + JSON.stringify([s1, s2, s3, s4, s5, s6]));
  // 잠시 뒤 손가락으로 문제 글 톡 → 떠올리기, 쓴 글씨는 그 물음에 남음, 탭 다시 누르면 보임
  [x, y] = await mid('.stem'); await touch(x, y);
  const r1 = await J(pA, () => ({solve: window.__jd.S.solve, pad: !!document.querySelector('#inkcv'), on: document.querySelector('.solve .on')?.textContent, pref: localStorage.getItem('jd.solve'), toast: document.getElementById('toast')?.textContent, n: (window.__jd.S.card.ink?.[0]?.s || []).length}));
  assert(r1.solve === 'recall' && !r1.pad && r1.on === '떠올리기' && r1.pref === '"recall"' && r1.toast === '떠올리기로 바꿨어요' && r1.n === 1, '손가락 톡 → 떠올리기 ' + JSON.stringify(r1));
  await press(pA, '[data-act=solve][data-v=hand]'); await pA.waitForSelector('#inkcv'); const n2 = await nInk();
  assert(n2 === 1, '손글씨 다시 ' + n2);
  // S펜으로 톡은 바로(펜을 막 썼어도)
  await stroke(); [x, y] = await mid('.stem'); await penTap(x, y); const r2 = await now();
  assert(r2.solve === 'recall' && !r2.pad, 'S펜 톡 ' + JSON.stringify(r2));
  // 다음 문항도 떠올리기
  await pA.click('[data-act=rev]'); await pA.waitForSelector('.ans'); await pA.click(pickSel('1일'));
  await waitFor(pA, k => window.__jd.S.card?.key === k, q2.key); await cardReady(pA); const r3 = await now();
  assert(r3.solve === 'recall' && !r3.pad && !r3.ta, '다음 문항 ' + JSON.stringify(r3));
  // 타이핑: 친 글은 남고, 바깥 톡 → 떠올리기, 다시 타이핑이면 그대로
  await press(pA, '[data-act=solve][data-v=type]'); await pA.waitForSelector('#ta'); await pA.type('#ta', '바깥 누르기 시험');
  await sleep(1100); // 펜을 쓴 지 1초 지나서(손바닥 거르기 밖)
  await J(pA, () => { window.scrollTo(0, 0); }); [x, y] = await mid('.stem'); await touch(x, y); const r4 = await J(pA, y => ({solve: window.__jd.S.solve, ta: !!document.querySelector('#ta'), t: window.__jd.S.card.texts[0], gap: Math.round(document.querySelector('#ta')?.getBoundingClientRect().top - y)}), y);
  assert(r4.solve === 'recall' && !r4.ta && r4.t === '바깥 누르기 시험', '타이핑 바깥 톡 ' + JSON.stringify(r4));
  await press(pA, '[data-act=solve][data-v=type]'); const v = await (await pA.waitForSelector('#ta')).evaluate(t => t.value);
  assert(v === '바깥 누르기 시험', '타이핑 다시 ' + v);
  await cdp.detach();
  await press(pA, '[data-act=solve][data-v=recall]'); await go(pA, '#today');
  return `펜 바로 뒤·넓게 닿음·끌기·도구 단추·판 가장자리${nearIn ? '' : '(카드 밖)'}·마우스는 그대로, 손가락·S펜 톡 → 떠올리기(다음 문항도), 손글씨 1획·친 글 남음`;
});

await step('23. 골라 보기 N회독 남은 문항: 자동 회독(가장 적은 회독 + 1), 칩 숫자 = 전체 − 현황 막대, 회독 적은 것 → 오래 안 본 것 → 회독 순서, 몇 회독 고르기(기기에 기억)·풀기 제목, 오늘 화면 현황 줄을 누르면 그 회독으로', async () => {
  await pA.setViewport({width: 412, height: 900});
  await J(pA, () => localStorage.removeItem('jd.pickRound'));
  await go(pA, '#pick'); await tap(pA, '[data-act=preset]'); await tap(pA, '[data-act=pp][data-v=round]'); await pA.waitForSelector('#pround'); // tap: 고정된 아래 막대·탭에 가리지 않게
  const look = () => J(pA, () => ({chip: document.querySelector('[data-act=pp][data-v=round]').textContent.replace(/\s+/g, ' ').trim(), sel: document.getElementById('pround').value,
    opt: document.querySelector('#pround option').textContent, keys: [...document.querySelectorAll('#plist [data-act=pone]')].map(b => b.dataset.key), pref: localStorage.getItem('jd.pickRound'),
    sw: document.documentElement.scrollWidth - innerWidth}));
  const truth = n => J(pA, n => { const {st, C, S} = window.__jd, nd = q => C.daysOf(st.recs[q.key]).nd;
    const auto = Math.min(C.ROUNDS, Math.min(...st.qs.map(nd)) + 1), N = n || auto, P = C.progressOf(st.qs, st.recs, S.set, window.CLAUDE_STUB_NOW());
    return {auto, N, left: st.qs.filter(q => nd(q) < N).length, bar: P.total - P.rows[N - 1].n}; }, n);
  const sorted = keys => J(pA, keys => { const {st, C} = window.__jd, K = keys.map(k => { const D = C.daysOf(st.recs[k]); return [D.nd, D.ld, st.qmap[k].order ?? 9999]; });
    return K.every((x, i) => !i || (() => { const y = K[i - 1]; for (let j = 0; j < 3; j++) { if (y[j] < x[j]) return true; if (y[j] > x[j]) return false; } return true; })()); }, keys);
  // 자동: 칩 'N회독 남은 문항 M', M = 전체 − 현황 N회독 막대, 목록은 정렬 순서
  const a = await look(), ta = await truth(0);
  assert(a.chip === `${ta.auto}회독 남은 문항 ${ta.left}` && ta.left === ta.bar && a.sel === 'auto' && a.opt === `자동(지금 ${ta.auto}회독)` && a.keys.length === ta.left && a.sw <= 0 && await sorted(a.keys), '자동 ' + JSON.stringify([a.chip, a.sel, a.opt, a.keys.length, a.sw, ta]));
  // 화면 쪽 기록에만(저장하지 않음) 1·2회독 문항을 넣고 3회독을 고름: 안 본 것 → 1회독(오래 안 본 것부터) → 2회독
  const td = await today(pA), X = await J(pA, () => window.__jd.st.qs.filter(q => !window.__jd.st.recs[q.key]).slice(-4).map(q => q.key)); // 기록 없는 문항 넷
  await J(pA, ([X, td]) => { const {st, C} = window.__jd, day = (...ds) => ({rd: ds.map(d => ({d, p: 1440})), nd: ds.length, ld: ds.at(-1), reps: ds.length, due: C.addDays(td, 3), dueAt: 0, iv: 3, step: -1});
    st.recs[X[0]] = day(C.addDays(td, -5)); st.recs[X[1]] = day(C.addDays(td, -3)); st.recs[X[2]] = day(C.addDays(td, -4), C.addDays(td, -2)); st.recs[X[3]] = day(td); }, [X, td]);
  await pA.select('#pround', '3'); await waitFor(pA, () => document.querySelector('[data-act=pp][data-v=round]').textContent.startsWith('3회독'));
  const b = await look(), tb = await truth(3), pos = k => b.keys.indexOf(k);
  const row2 = await J(pA, k => document.querySelector(`#plist [data-key="${k}"] small`).textContent, X[2]);
  assert(b.chip === `3회독 남은 문항 ${tb.left}` && tb.left === tb.bar && b.sel === '3' && b.pref === '3' && b.keys.length === tb.left && await sorted(b.keys)
    && pos(X[0]) < pos(X[1]) && pos(X[1]) < pos(X[3]) && pos(X[3]) < pos(X[2]) && /2회독 함/.test(row2), '3회독 ' + JSON.stringify([b.chip, b.sel, b.pref, b.keys.length, tb, X.map(pos), row2]));
  // 풀기: 제목 '3회독 남은 문항', 순서는 목록 그대로(오늘 본 문항만 맨 뒤)
  await press(pA, '#pgo'); await cardReady(pA);
  const s1 = await J(pA, ([keys, td]) => { const {S, st, C} = window.__jd; return {title: S.sess.title, ok: JSON.stringify(S.sess.keys) === JSON.stringify(C.resumeOrder(keys, st.recs, td).keys), first: S.card.key, k0: C.resumeOrder(keys, st.recs, td).keys[0]}; }, [b.keys, td]);
  assert(s1.title === '3회독 남은 문항' && s1.ok && s1.first === s1.k0, '풀기 ' + JSON.stringify(s1));
  await J(pA, X => { for (const k of X) delete window.__jd.st.recs[k]; }, X); // 넣은 기록 치우기
  // 오늘 화면 현황 줄: 줄 칸이 맞춰져 있고, 2회독 줄을 누르면 2회독 남은 문항(지금 회독이 아니면 그 회독으로 고정), 지금 회독 줄이면 자동
  await go(pA, '#today'); await pA.waitForSelector('.pgr[data-n="2"]');
  const lay = await J(pA, () => { const r = [...document.querySelectorAll('.pgr .pgb')].map(e => e.getBoundingClientRect()); return {n: r.length, x: new Set(r.map(x => Math.round(x.left))).size, w: new Set(r.map(x => Math.round(x.width))).size, h: Math.round(document.querySelector('.pgr').getBoundingClientRect().height)}; });
  assert(lay.n === 10 && lay.x === 1 && lay.w === 1 && lay.h >= 28, '현황 줄 ' + JSON.stringify(lay));
  const tc = await truth(0), other = tc.auto === 2 ? 3 : 2;
  await tap(pA, `.pgr[data-n="${other}"]`); await waitFor(pA, () => location.hash === '#pick' && document.getElementById('pround'));
  const c = await look(), tcc = await truth(other);
  assert(c.chip === `${other}회독 남은 문항 ${tcc.left}` && c.pref === String(other) && c.sel === String(other), '현황 줄 ' + other + ' ' + JSON.stringify([c.chip, c.pref, c.sel]));
  await go(pA, '#today'); await pA.waitForSelector('.pgr'); await tap(pA, `.pgr[data-n="${tc.auto}"]`); await waitFor(pA, () => location.hash === '#pick' && document.getElementById('pround'));
  const d = await look();
  assert(d.chip.startsWith(`${tc.auto}회독 남은 문항`) && d.pref === '"auto"' && d.sel === 'auto', '현황 줄 지금 회독 ' + JSON.stringify([d.chip, d.pref, d.sel]));
  await pA.screenshot({path: OUT + '/e23-round-412.png'});
  await tap(pA, '[data-act=preset]'); await J(pA, () => localStorage.removeItem('jd.pickRound')); await go(pA, '#today');
  return `자동 ${ta.auto}회독 남은 ${ta.left}문항 = 전체 − 막대, 3회독 고름(기억) ${tb.left}문항·순서 맞음, 풀기 제목·순서, 현황 줄 10개 칸 맞춤(높이 ${lay.h}px), ${other}회독 줄 → 고정, ${tc.auto}회독 줄 → 자동`;
});

/** 지도 가지 누르기: 그 가지에서 다른 것에 안 가린 점(무대 안)을 찾아 누른다. */
async function mapTap(page, id) {
  const pt = await J(page, id => {
    const e = document.querySelector(`#mnodes [data-id="${CSS.escape(id)}"]`); if (!e) return null;
    const r = e.getBoundingClientRect();
    for (const fx of [0.5, 0.3, 0.7, 0.15, 0.85]) for (const fy of [0.5, 0.3, 0.7]) {
      const x = r.left + r.width * fx, y = r.top + r.height * fy;
      if (document.elementFromPoint(x, y)?.closest('.n') === e) return {x, y};
    }
    return {miss: true, r: [r.left, r.top, r.width, r.height].map(Math.round)};
  }, id);
  if (!pt || pt.miss) throw new Error('지도 가지를 누를 수 없음 ' + id + ' ' + JSON.stringify(pt));
  await page.mouse.click(pt.x, pt.y); await sleep(60);
}
/** 지금 보이고 누를 수 있는 가지 id(선택자에 맞는 것 중). */
const mapVisible = (page, sel) => J(page, sel => [...document.querySelectorAll('#mnodes ' + sel)].filter(e => { const r = e.getBoundingClientRect(); return [0.5, 0.3, 0.7].some(f => document.elementFromPoint(r.left + r.width * f, r.top + r.height / 2)?.closest('.n') === e); }).map(e => e.dataset.id), sel);
const mapLook = page => J(page, () => ({
  crumbs: [...document.querySelectorAll('#mcrumbs button')].map(b => b.textContent), ids: [...document.querySelectorAll('#mnodes .n')].map(e => e.dataset.id),
  focus: document.querySelector('#mnodes .n.focus')?.dataset.id || '', pin: document.querySelector('#mnodes .n.pin')?.dataset.id || '', sel: document.querySelector('#mnodes .n.sel')?.dataset.id || '',
  card: document.getElementById('mcard')?.hidden === false, cardText: document.getElementById('mcard').textContent, solve: document.querySelector('[data-act=mapSolveB]')?.textContent || '',
  masked: document.querySelectorAll('#mnodes .n.mask').length, info: document.getElementById('minfo').textContent}));
const brCount = (page, id) => J(page, id => { const {C, st} = window.__jd, {N} = C.skelTree(st.skel); return C.branchKeys(N, id).filter(k => st.qmap[k]).length; }, id);
const mapFind = async (page, qs) => { await page.click('#mq', {count: 3}); await page.keyboard.press('Backspace'); await page.type('#mq', qs); await waitFor(page, () => document.getElementById('mresults')?.hidden === false && document.querySelector('#mresults button')); };

await step('24. 지도: 아래 탭 넷째, 가지 누르면 펼침·경로 줄·이 가지 풀기 N문항, 문항 카드(앱 정답·한 줄 정답·이 문항 풀기), 찾기, 가리기(띠·정답 보기), 카드 위 지도(G: 정답 전 강조만·정답 뒤 카드까지)·카드 이어서, 회독 표시, 가지 풀기 순서, 폭 360·700·1280, 지도 없는 파일 안내', async () => {
  await pA.emulateMediaFeatures([{name: 'prefers-reduced-motion', value: 'reduce'}]); // 움직임 없이 바로 자리 잡게(시험만)
  await pA.setViewport({width: 1280, height: 800});
  await go(pA, '#today'); await pA.waitForSelector('#tabs [data-to=map]');
  const tabs = await J(pA, () => [...document.querySelectorAll('#tabs button')].map(b => b.dataset.to).join());
  assert(tabs === 'today,card,pick,map', '아래 탭 ' + tabs);
  await tap(pA, '#tabs [data-to=map]'); await waitFor(pA, () => location.hash === '#map' && document.querySelector('#mnodes .n[data-id=r]'));
  let m = await mapLook(pA);
  assert(m.crumbs.join() === '전체' && m.focus === 'r' && ['h1', 'h2', 'g1'].every(i => m.ids.includes(i)) && !m.ids.some(i => i.startsWith('q:')) && /공사 흐름/.test(m.info), '처음 지도 ' + JSON.stringify([m.crumbs, m.focus, m.ids.slice(0, 16)]));
  // 묶음 → 장: 누르면 펼쳐지고 경로 줄·이 가지 풀기 N문항
  await mapTap(pA, 'g1'); await waitFor(pA, () => document.querySelector('#mnodes .n.focus')?.dataset.id === 'g1');
  m = await mapLook(pA); const ng1 = await brCount(pA, 'g1');
  const lab = id => J(pA, id => { const {C, st} = window.__jd, t = C.skelTree(st.skel).N, a = []; let n = t[id]; while (n) { a.unshift(n.id === 'r' ? '전체' : n.l); n = t[n.p]; } return a.join('›'); }, id); // 경로 줄 = 중심부터 그 가지까지
  assert(m.crumbs.join('›') === await lab('g1') && m.ids.includes('c1') && m.solve === `이 가지 풀기 ${ng1}문항`, '묶음 ' + JSON.stringify([m.crumbs, m.solve, ng1]));
  await mapTap(pA, 'c1'); await waitFor(pA, () => document.querySelector('#mnodes .n.focus')?.dataset.id === 'c1');
  m = await mapLook(pA); const nc1 = await brCount(pA, 'c1');
  const qn = await mapVisible(pA, '.t-q');
  assert(m.crumbs.join('›') === await lab('c1') && qn.length > 0 && /흐름/.test(m.info) && m.solve === `이 가지 풀기 ${nc1}문항`, '장 ' + JSON.stringify([m.crumbs, qn.length, m.solve, nc1]));
  // 문항 가지 → 카드(앱 문항 데이터): 번호·주제·한 줄 정답(kword)·'이 문항 풀기'
  await mapTap(pA, qn[0]); await waitFor(pA, () => document.getElementById('mcard')?.hidden === false);
  const cd = await J(pA, id => { const k = id.slice(2), el = document.getElementById('mcard'), q = window.__jd.st.qmap[k]; return {t: el.textContent, solve: !!el.querySelector(`[data-act=mapSolveQ][data-k="${k}"]`), kw: q.kword, no: q.no, topic: q.topic, sel: document.querySelector('#mnodes .n.sel')?.dataset.id}; }, qn[0]);
  assert(cd.solve && cd.t.includes(cd.no) && cd.t.includes(cd.topic) && (!cd.kw || (cd.t.includes('한 줄 정답') && cd.t.includes(cd.kw))) && cd.sel === qn[0], '문항 카드 ' + JSON.stringify({...cd, t: cd.t.slice(0, 160)}));
  await pA.keyboard.press('Escape'); await waitFor(pA, () => document.getElementById('mcard')?.hidden === true); // Esc: 카드 닫기
  await pA.keyboard.press('Escape'); await waitFor(pA, () => document.querySelector('#mnodes .n.focus')?.dataset.id === 'g1'); // 한 번 더: 윗가지로
  // 찾기: 문항 번호 → 첫 결과가 그 문항, Enter → 그 문항 카드
  const qS = take(q => q.subs.length === 1 && q.kind !== '공통' && !q.passage);
  await mapFind(pA, qS.no);
  const first = await J(pA, () => document.querySelector('#mresults button').dataset.id);
  assert(first === 'q:' + qS.key, '찾기 첫 결과 ' + first);
  await pA.keyboard.press('Enter');
  await waitFor(pA, k => document.getElementById('mcard')?.hidden === false && document.querySelector('#mnodes .n.sel')?.dataset.id === 'q:' + k && document.getElementById('mresults')?.hidden === true, qS.key);
  // 가리기: 경로 밖 가지는 노란 띠, 카드는 '정답 보기', 띠를 누르면 그 가지만 보임
  await tap(pA, '[data-act=mapHide]');
  m = await mapLook(pA);
  const hid = await J(pA, () => ({rev: !!document.querySelector('#mcard [data-act=mapReveal]'), pressed: document.querySelector('[data-act=mapHide]').getAttribute('aria-pressed')}));
  assert(m.masked > 0 && hid.rev && hid.pressed === 'true' && !m.cardText.includes('한 줄 정답'), '가리기 ' + JSON.stringify([m.masked, hid]));
  const mk = (await mapVisible(pA, '.n.mask'))[0];
  await mapTap(pA, mk); await waitFor(pA, id => !document.querySelector(`#mnodes [data-id="${CSS.escape(id)}"]`).classList.contains('mask'), mk);
  await tap(pA, '#mcard [data-act=mapReveal]'); await waitFor(pA, () => !document.querySelector('#mcard [data-act=mapReveal]') && /한 줄 정답/.test(document.getElementById('mcard')?.textContent || ''));
  // '이 문항 풀기' → 그 문항 하나. 정답 전 G → 지도(그 문항 강조, 카드는 안 엶), '카드 이어서' → 그대로
  const before = (await rec(pA, qS.key))?.reps || 0;
  await tap(pA, '#mcard [data-act=mapSolveQ]');
  await waitFor(pA, k => window.__jd.S.view === 'card' && window.__jd.S.sess?.kind === 'one' && window.__jd.S.card?.key === k, qS.key); await cardReady(pA);
  await J(pA, () => document.activeElement?.blur()); await pA.keyboard.press('KeyG');
  await waitFor(pA, k => location.hash === '#map' && document.querySelector('#mnodes .n.pin')?.dataset.id === 'q:' + k, qS.key);
  m = await mapLook(pA);
  const par = await J(pA, k => { const {C, st} = window.__jd; return C.skelTree(st.skel).N['q:' + k].p; }, qS.key);
  const cont = await J(pA, () => document.querySelector('#tabs [data-to=card]').textContent);
  assert(!m.card && m.focus === par && m.pin === 'q:' + qS.key && cont.includes('이어서'), '정답 전 지도 ' + JSON.stringify([m.card, m.focus, par, m.pin, cont]));
  await tap(pA, '#tabs [data-to=card]'); await cardReady(pA);
  assert(await J(pA, k => window.__jd.S.card.key === k && !window.__jd.S.card.revealed, qS.key), '이어서 문항');
  // 정답 연 뒤 위 막대 '지도' → 지도 카드까지(가리기여도 정답 보임), 이어서 → 정답 열린 채
  await pA.click('[data-act=rev]'); await pA.waitForSelector('.ans');
  await tap(pA, 'header [data-act=mapGo]');
  await waitFor(pA, k => location.hash === '#map' && document.getElementById('mcard')?.hidden === false && document.querySelector('#mnodes .n.sel')?.dataset.id === 'q:' + k, qS.key);
  const cd2 = await J(pA, () => ({rev: !!document.querySelector('#mcard [data-act=mapReveal]'), t: document.getElementById('mcard').textContent}));
  assert(!cd2.rev && cd2.t.includes('한 줄 정답'), '정답 뒤 지도 카드 ' + JSON.stringify({rev: cd2.rev, t: cd2.t.slice(0, 120)}));
  await tap(pA, '#tabs [data-to=card]');
  await waitFor(pA, k => window.__jd.S.view === 'card' && window.__jd.S.card?.key === k && window.__jd.S.card.revealed && document.querySelector('[data-act=pick]'), qS.key);
  await tap(pA, pickSel('1일')); await waitFor(pA, ([k, b]) => (window.__jd.st.recs[k]?.reps || 0) > b, [qS.key, before]);
  // 회독 표시: 숫자 = 회독, 색 = 마지막 고른 시간(1일 주황)
  await go(pA, '#map'); await waitFor(pA, k => document.querySelector(`#mnodes [data-id="q:${k}"]`), qS.key);
  await tap(pA, '[data-act=mapHide]'); await waitFor(pA, () => !document.querySelector('#mnodes .n.mask'));
  const bd = await J(pA, k => { const e = document.querySelector(`#mnodes [data-id="q:${k}"]`), b = e.querySelector('.rd'), mk = window.__jd.C.mapMark(window.__jd.st.recs[k]); return {txt: b?.textContent, cls: b?.className, mk, lab: e.getAttribute('aria-label')}; }, qS.key);
  assert(bd.mk.b === 'tmr' && bd.mk.nd >= 1 && bd.txt === String(bd.mk.nd) && bd.cls.includes('rd-tmr') && bd.lab.includes(bd.mk.nd + '회독'), '회독 표시 ' + JSON.stringify(bd));
  // '이 가지 풀기'(그 문항의 장): 가지 아래 문항 전부, 묶음 이름 = 장 이름, 오늘 본 문항은 맨 뒤
  await tap(pA, '#mcard [data-act=mapClose]');
  const cid = await J(pA, () => [...document.querySelectorAll('#mcrumbs [data-act=mapFocus]')].map(b => b.dataset.id).find(i => /^c\d+$/.test(i)));
  await tap(pA, `#mcrumbs [data-id="${cid}"]`); await waitFor(pA, c => document.querySelector('#mnodes .n.focus')?.dataset.id === c, cid);
  const want = await J(pA, c => { const {C, st} = window.__jd, t = C.skelTree(st.skel); return {keys: C.branchKeys(t.N, c), title: t.N[c].l}; }, cid);
  await tap(pA, '[data-act=mapSolveB]');
  await waitFor(pA, () => window.__jd.S.view === 'card' && window.__jd.S.sess?.kind === 'pick' && window.__jd.S.card);
  const ss = await J(pA, () => ({keys: window.__jd.S.sess.keys, title: window.__jd.S.sess.title}));
  assert(ss.title === want.title && ss.keys.length === want.keys.length && new Set(ss.keys).size === want.keys.length && want.keys.every(k => ss.keys.includes(k)) && ss.keys.at(-1) === qS.key,
    '가지 풀기 ' + JSON.stringify([ss.title, want.title, ss.keys.length, want.keys.length, ss.keys.at(-1), qS.key]));
  // 폭 360·700·1280: 넘침 없음, 지도 아래 = 탭 위, 카드는 좁으면 아래에서·넓으면 오른쪽 칸, 고른 문항 가지는 카드에 안 가림
  const lays = [];
  for (const w of [360, 700, 1280]) {
    await pA.setViewport({width: w, height: w === 360 ? 740 : 800});
    await go(pA, '#map'); await waitFor(pA, () => document.querySelector('#mnodes .n'));
    await mapFind(pA, qS.no); await pA.keyboard.press('Enter');
    await waitFor(pA, k => document.getElementById('mcard')?.hidden === false && document.querySelector('#mnodes .n.sel')?.dataset.id === 'q:' + k, qS.key); await sleep(100);
    const L = await J(pA, () => {
      const R = el => { const r = el.getBoundingClientRect(); return {l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom), w: Math.round(r.width)}; };
      return {W: innerWidth, c: R(document.getElementById('mcard')), v: R(document.querySelector('.mapv')), tabs: R(document.getElementById('tabs')), st: R(document.getElementById('mstage')), s: R(document.querySelector('#mnodes .n.sel'))};
    });
    const ov = await overflow(pA);
    assert(!ov.length, `폭 ${w} 넘침 ` + ov.join());
    assert(Math.abs(L.v.b - L.tabs.t) <= 1, `폭 ${w} 지도 아래와 탭 ` + JSON.stringify([L.v, L.tabs]));
    if (w >= 900) assert(L.c.r === L.W && L.c.w <= 440 && L.s.r <= L.c.l + 1 && L.s.l >= L.st.l, `폭 ${w} 카드 오른쪽 칸 ` + JSON.stringify(L));
    else assert(L.c.l === 0 && L.c.w === L.W && L.c.b === L.v.b && L.s.b <= L.c.t + 1 && L.s.t >= L.st.t && L.s.l >= 0 && L.s.r <= L.W, `폭 ${w} 카드 아래 ` + JSON.stringify(L));
    await pA.screenshot({path: OUT + `/e24-map-${w}.png`});
    if (w === 1280) { await pA.emulateMediaFeatures([{name: 'prefers-reduced-motion', value: 'reduce'}, {name: 'prefers-color-scheme', value: 'dark'}]); await sleep(150); await pA.screenshot({path: OUT + '/e24-map-dark-1280.png'}); await pA.emulateMediaFeatures([{name: 'prefers-reduced-motion', value: 'reduce'}, {name: 'prefers-color-scheme', value: 'light'}]); }
    lays.push(w + ':' + (w >= 900 ? '오른쪽 ' + L.c.w : '아래 ' + (L.c.b - L.c.t)) + 'px');
    await tap(pA, '#mcard [data-act=mapClose]');
  }
  // 설정에 '지도 있음', 지도 없는 문항 파일이면 안내와 설정 단추
  await go(pA, '#settings'); await waitFor(pA, () => /지도 있음/.test(document.getElementById('bank')?.textContent || ''));
  await go(pA, '#map'); await waitFor(pA, () => document.querySelector('#mnodes .n'));
  const no = await J(pA, () => { const {st, render} = window.__jd, sk = st.skel; st.skel = null; render(); const t = document.querySelector('.mapv').textContent, b = !!document.querySelector('.mapv [data-to=settings]'); st.skel = sk; render(); return {t, b, back: !!document.querySelector('#mnodes .n')}; });
  assert(no.t.includes('이 문항 파일에는 지도가 없어요') && no.b && no.back, '지도 없는 파일 ' + JSON.stringify(no));
  await pA.emulateMediaFeatures([{name: 'prefers-reduced-motion', value: 'no-preference'}]);
  await pA.setViewport({width: 412, height: 900}); await go(pA, '#today');
  return `탭 넷째, 묶음 ${ng1}·장 ${nc1}문항, 카드·찾기·Esc, 가리기(띠 ${m.masked}개), G 정답 전 강조·정답 뒤 카드, 이어서, 회독 ${bd.mk.nd}(1일 주황), 가지 풀기 ${ss.keys.length}문항(오늘 본 것 맨 뒤), 카드 ${lays.join(' · ')}, 지도 없는 파일 안내`;
});

await step('25. 메모 자리: 카드 위 [나가기][지도][⋯][가](메모 없음), 정답 뒤 남은 물음 아래 막대 [메모][다시 풀기][다음 물음], 마지막 물음은 ↺ 다시 풀기 왼쪽 메모(폭 360 넘침 없음), M 키', async () => {
  const qM2 = take(q => q.subs.length >= 2 && !q.passage && q.kind !== '공통');
  const closeMemo = async () => { await tap(pA, (await pA.$('#sheet [data-act=memoCancel]')) ? '#sheet [data-act=memoCancel]' : '#sheet [data-act=memoClose]'); await waitFor(pA, () => !window.__jd.S.sheet); };
  await pA.setViewport({width: 360, height: 740});
  await open(pA, qM2.key);
  const hd = await J(pA, () => [...document.querySelectorAll('header.top button')].map(b => b.dataset.act).join());
  assert(hd === 'go,mapGo,sched,fs', '카드 위 ' + hd);
  await pA.click('[data-act=rev]'); await pA.waitForSelector('.ans');
  const BB = () => J(pA, () => { const bb = document.querySelector('#bar .bb'), bs = [...bb.querySelectorAll('button')], r = bs.map(b => b.getBoundingClientRect());
    const lines = el => { const g = document.createRange(); g.selectNodeContents(el); return new Set([...g.getClientRects()].map(x => Math.round(x.top))).size; };
    return {acts: bs.map(b => b.dataset.act).join(), over: bb.scrollWidth > bb.clientWidth + 1 || r.some(x => x.right > innerWidth + 0.5), lines: bs.map(lines), cnt: document.querySelector('#bar .sug #bcnt')?.textContent || ''}; });
  const b1 = await BB();
  assert(b1.acts === 'memo,retry,pass,nx' && !b1.over && b1.lines.every(n => n === 1) && !b1.cnt, '남은 물음 막대 ' + JSON.stringify(b1)); // 패스(2026-12-29)는 다음 물음 왼쪽
  await tap(pA, (await shownItems(pA))[0]); await pA.waitForSelector('#bar .sug #bcnt'); // 체크하면 기억함 셈은 단추 줄 위 한 줄
  const b2 = await BB();
  assert(b2.acts === b1.acts && !b2.over && b2.lines.every(n => n === 1) && /^기억함 1\//.test(b2.cnt), '셈 줄 ' + JSON.stringify(b2));
  await pA.screenshot({path: OUT + '/e25-part-360.png'});
  await tap(pA, (await shownItems(pA))[0]); // 체크 풀기
  await tap(pA, '#bar [data-act=memo]'); await waitFor(pA, () => window.__jd.S.sheet === 'memo'); await closeMemo();
  for (let si = 1; si < qM2.subs.length; si++) {
    await tap(pA, '#bar [data-act=nx]'); await waitFor(pA, s => window.__jd.S.card.si === s && !window.__jd.S.card.revealed, si);
    await pA.click('[data-act=rev]'); await pA.waitForSelector('.ans');
  }
  await pA.waitForSelector('#bar .sug .rtr');
  const rt = await J(pA, () => { const bs = [...document.querySelectorAll('#bar .sug .rtr button')], r = bs.map(b => b.getBoundingClientRect()); return {acts: bs.map(b => b.dataset.act).join(), x: r.map(x => Math.round(x.left)), y: r.map(x => Math.round(x.top)), hdr: document.querySelectorAll('header.top [data-act=memo]').length}; });
  assert(rt.acts === 'memo,retry,retryAll' && rt.x[0] < rt.x[1] && Math.abs(rt.y[0] - rt.y[1]) <= 2 && !rt.hdr, '마지막 물음 줄 ' + JSON.stringify(rt));
  const ov = await overflow(pA); assert(!ov.length, '폭 360 넘침 ' + ov.join());
  await pA.screenshot({path: OUT + '/e25-memo-360.png'});
  await tap(pA, '#bar .rtr [data-act=memo]'); await waitFor(pA, () => window.__jd.S.sheet === 'memo'); await closeMemo();
  await J(pA, () => document.activeElement?.blur()); await pA.keyboard.press('KeyM'); await waitFor(pA, () => window.__jd.S.sheet === 'memo'); await closeMemo();
  await pA.setViewport({width: 412, height: 900}); await go(pA, '#today');
  return `카드 위 ${hd}, 남은 물음 ${b1}, 마지막 물음 ${rt.acts}(한 줄), 폭 360 넘침 없음, M 키`;
});

await step('26. 빈칸 문항 문장으로 풀기: 설정(자동·항상 빈칸·항상 문장), 빈칸 문항 모두 지문 없이 주제·N가지·정답 N줄(빈칸 자리 굵게), 카드 [빈칸으로|문장으로 풀기], 힌트 두문자·줄 첫머리·빈칸이던 말, 체크·기억함, AI 채점 줄 단위, 기록 하나(문장 표시), 자동(다 맞힌 다음 날부터), 폭 360·1280', async () => {
  await pA.setViewport({width: 360, height: 740});
  await go(pA, '#settings'); await waitFor(pA, () => document.querySelectorAll('[data-act=blankMode]').length === 3);
  const s0 = await J(pA, () => ({v: window.__jd.S.set.blankMode, on: document.querySelector('[data-act=blankMode].on')?.dataset.v}));
  assert(s0.v === 'auto' && s0.on === 'auto', '설정 처음 ' + JSON.stringify(s0));
  await press(pA, '[data-act=blankMode][data-v=sen]'); await waitFor(pA, () => window.__jd.S.set.blankMode === 'sen' && document.querySelector('[data-act=blankMode].on')?.dataset.v === 'sen');
  // 빈칸 문항 모두: 문장으로 열리고, 정답을 열면 지문 줄 수만큼 줄, 빈칸이던 말이 굵게
  const bad = await J(pA, async () => {
    const {st, card} = window.__jd, out = [], wait = async f => { for (let i = 0; i < 200; i++) { const v = f(); if (v) return v; await new Promise(r => setTimeout(r, 25)); } throw new Error('기다림 끝'); };
    const B = st.qs.filter(q => q.qtype === '단답형(빈칸)');
    for (const q of B) {
      card.openOne(q.key);
      await wait(() => window.__jd.S.card?.key === q.key && document.querySelector('.stem') && document.querySelector('#bar [data-act=rev]'));
      const n = q.passage.length, stem = document.querySelector('.stem').textContent, blanks = (q.passage.join('\n').match(/\(\s*[ㄱ-ㅎ]\s*\)/g) || []).length;
      const e = [];
      if (window.__jd.S.card.mode !== '문장') e.push('형 ' + window.__jd.S.card.mode);
      if (!new RegExp('(' + n + '가지|' + n + '단계로) 쓰시오\\.').test(stem) || /들어갈/.test(stem)) e.push('문제 ' + stem);
      if (document.querySelector('.psg') || !document.querySelector('.sent') || !document.querySelector('.sent').textContent.includes(q.topic)) e.push('지문·주제');
      if (document.querySelector('[data-act=bmode].on')?.dataset.v !== '문장') e.push('바꾸기 단추');
      document.querySelector('#bar [data-act=rev]').click();
      await wait(() => document.querySelector('.ans .it'));
      const its = [...document.querySelectorAll('.ans button.it')], fl = document.querySelectorAll('.ans .it .fl').length, tx = its.map(x => x.querySelector('.tx').textContent).join('\n');
      if (its.length !== n) e.push('줄 ' + its.length + '/' + n);
      if (fl !== blanks) e.push('굵게 ' + fl + '/' + blanks);
      if (/\(\s*[ㄱ-ㅎ]\s*\)|undefined|null/.test(tx)) e.push('정답 글 ' + tx.slice(0, 80));
      if (!/굵은 글씨가 빈칸이던 말/.test(document.querySelector('.ans .tap')?.textContent || '')) e.push('안내');
      if (e.length) out.push(q.no + ': ' + e.join(' / '));
    }
    return {n: B.length, out};
  });
  assert(bad.n >= 60 && !bad.out.length, '빈칸 문항 ' + bad.n + ' ' + bad.out.slice(0, 5).join(' | '));
  // 한 문항을 사람처럼: 힌트 셋, 빈칸으로 바꿨다 다시 문장으로, 정답 열고 모두 체크 → 1일, 기록은 문장 표시
  const qS = take(q => q.qtype === '단답형(빈칸)' && q.passage.length >= 4), N = qS.passage.length;
  await open(pA, qS.key);
  for (let i = 0; i < 3; i++) await tap(pA, '#bar [data-act=hint]');
  const hn = await J(pA, () => ({t: document.querySelector('.hint').textContent, li: document.querySelectorAll('.hint .shd li').length}));
  assert(/두문자/.test(hn.t) && /줄 첫머리/.test(hn.t) && /빈칸이던 말/.test(hn.t) && hn.li === N && !/핵심어|첫 글자/.test(hn.t.replace('힌트 고치기', '')), '힌트 ' + JSON.stringify(hn).slice(0, 300));
  const ov1 = await overflow(pA); assert(!ov1.length, '폭 360 넘침(힌트) ' + ov1.join());
  await pA.screenshot({path: OUT + '/e26-sen-hint-360.png', fullPage: true});
  await tap(pA, '[data-act=bmode][data-v=""]');
  await waitFor(pA, () => window.__jd.S.card.mode === null && document.querySelector('.psg') && !document.querySelector('.sent'));
  const bl = await J(pA, () => ({stem: document.querySelector('.stem').textContent, h: document.querySelector('.hint')?.textContent || ''}));
  assert(/들어갈/.test(bl.stem) && /핵심어/.test(bl.h), '빈칸으로 ' + JSON.stringify(bl).slice(0, 200));
  await tap(pA, '[data-act=bmode][data-v="문장"]');
  await waitFor(pA, () => window.__jd.S.card.mode === '문장' && !document.querySelector('.psg') && document.querySelector('.sent'));
  await tap(pA, '#bar [data-act=rev]'); await pA.waitForSelector('.ans button.it');
  const its = await shownItems(pA); assert(its.length === N, '줄 ' + its.length);
  for (const b of its) await tap(pA, b);
  const cnt = await J(pA, () => document.getElementById('cnt').textContent);
  assert(cnt === `기억함 ${N}/${N}`, '기억함 ' + cnt);
  const ov2 = await overflow(pA); assert(!ov2.length, '폭 360 넘침(정답) ' + ov2.join());
  await pA.screenshot({path: OUT + '/e26-sen-ans-360.png', fullPage: true});
  const before = (await rec(pA, qS.key))?.reps || 0;
  await tap(pA, pickSel('1일')); await waitFor(pA, ([k, b]) => (window.__jd.st.recs[k]?.reps || 0) > b, [qS.key, before]);
  const h1 = await J(pA, k => window.__jd.st.recs[k].hist.at(-1), qS.key);
  assert(h1.mode === '문장' && h1.got === N && h1.need === N, '기록 ' + JSON.stringify(h1));
  // AI 채점: 줄 id(0-l-k)와 핵심어로 묻고, 줄마다 표시
  if (!(await J(pA, () => window.__jd.S.set.aiKey))) { await go(pA, '#settings'); await pA.waitForSelector('#aikey'); await pA.type('#aikey', 'test-key'); await J(pA, () => document.activeElement.blur()); await waitFor(pA, () => !!window.__jd.S.set.aiKey); }
  const qA2 = take(q => q.qtype === '단답형(빈칸)'), N2 = qA2.passage.length;
  await J(pA, (n) => {
    window.__senCalls = []; const of = window.fetch.bind(window);
    window.fetch = (u, o) => {
      if (!String(u).includes('generativelanguage.googleapis.com')) return of(u, o);
      window.__senCalls.push(JSON.parse(o.body).contents[0].parts[0].text);
      const res = {items: Array.from({length: n}, (_, k) => ({id: '0-l-' + k, s: k === 0 ? 'part' : 'hit', why: k === 0 ? '핵심어 빠짐' : ''})), wrong: [], comment: '문장 총평', segs: []};
      return Promise.resolve(new Response(JSON.stringify({candidates: [{content: {parts: [{text: JSON.stringify(res)}]}}]}), {status: 200, headers: {'Content-Type': 'application/json'}}));
    };
  }, N2);
  await open(pA, qA2.key); await tap(pA, '.solve [data-act=solve][data-v=type]');
  await pA.waitForSelector('#ta'); await pA.type('#ta', '문장으로 쓴 시험 답');
  await tap(pA, '[data-act=aig]'); await pA.waitForSelector('.ans');
  const ai = await J(pA, () => ({p: window.__senCalls[0] || '', on: document.querySelectorAll('.ans .it.on').length, part: document.querySelectorAll('.ans .tx em.ai.part').length, cnt: document.getElementById('cnt').textContent}));
  assert(/조문 문장/.test(ai.p) && /\[핵심어: /.test(ai.p) && /0-l-0 \| /.test(ai.p) && !/\(\s*[ㄱ-ㅎ]\s*\)/.test(ai.p) && /(가지|단계로) 쓰시오\./.test(ai.p), 'AI 요청 ' + ai.p.slice(0, 400));
  assert(ai.on === N2 - 1 && ai.part === 1 && ai.cnt === `기억함 ${N2 - 1}/${N2}`, 'AI 표시 ' + JSON.stringify({on: ai.on, part: ai.part, cnt: ai.cnt}));
  await pA.setViewport({width: 1280, height: 900});
  await pA.screenshot({path: OUT + '/e26-sen-ai-1280.png', fullPage: true});
  await tap(pA, '.solve [data-act=solve][data-v=recall]');
  // 자동: 빈칸으로 다 맞힌 날이 어제면 오늘 문장으로, 덜 맞혔거나 체크가 없으면 빈칸, '항상 빈칸'이면 빈칸
  await go(pA, '#settings'); await press(pA, '[data-act=blankMode][data-v=auto]'); await waitFor(pA, () => window.__jd.S.set.blankMode === 'auto');
  const td = await today(pA), yd = await J(pA, d => window.__jd.C.addDays(d, -1), td);
  const qY = take(q => q.qtype === '단답형(빈칸)'), qP = take(q => q.qtype === '단답형(빈칸)');
  const seed = (q, h) => J(pA, ([k, no, h, td]) => window.__jd.store.putDoc('rec', k, {key: k, no, reps: 1, step: -1, iv: 1, due: td, dueAt: 0, at: window.CLAUDE_STUB_NOW(), hist: [h]}), [q.key, q.no, h, td]);
  await seed(qY, {d: yd, p: 1440, got: 3, need: 3, mode: ''}); await seed(qP, {d: yd, p: 1440, got: 2, need: 3, mode: ''});
  await waitFor(pA, ks => ks.every(k => window.__jd.st.recs[k]?.hist?.length), [qY.key, qP.key]);
  await open(pA, qY.key); const mY = await J(pA, () => window.__jd.S.card.mode);
  await open(pA, qP.key); const mP = await J(pA, () => window.__jd.S.card.mode);
  await go(pA, '#settings'); await press(pA, '[data-act=blankMode][data-v=blank]'); await waitFor(pA, () => window.__jd.S.set.blankMode === 'blank');
  await open(pA, qY.key); const mY2 = await J(pA, () => window.__jd.S.card.mode);
  assert(mY === '문장' && mP === null && mY2 === null, '자동 ' + JSON.stringify([mY, mP, mY2]));
  await go(pA, '#settings'); await press(pA, '[data-act=blankMode][data-v=auto]'); await waitFor(pA, () => window.__jd.S.set.blankMode === 'auto');
  await pA.setViewport({width: 412, height: 900}); await go(pA, '#today');
  return `빈칸 ${bad.n}문항 모두 문장 꼴, ${qS.no} 힌트·바꾸기·기억함 ${N}/${N}·기록 문장, AI ${ai.cnt}, 자동 ${mY}/${mP}/항상 빈칸 ${mY2}, 폭 360 넘침 없음`;
});

await step('27. 문항 파일 다시 불러오기: 띄어쓰기만 바뀐 문항은 기록·놓친 항목·항목 메모 그대로(개정됨 없음), 글자가 바뀐 문항은 개정됨', async () => {
  await pA.setViewport({width: 412, height: 900}); await go(pA, '#today');
  const cut = t => t.replace(/^(.{1,38}?\S) (?=\S)/, '$1'), fit = t => cut(t) !== t && cut(t).slice(0, 40) !== t.slice(0, 40);
  const one = q => q.kind !== '공통' && q.qtype === '단답형' && q.subs.length === 1 && (q.subs[0].answer || []).length >= 2;
  const qa = take(q => one(q) && fit(q.subs[0].answer[1].t)), qr = take(one);
  const oldT = qa.subs[0].answer[1].t, newT = cut(oldT), k0 = oldT.slice(0, 40), k1 = newT.slice(0, 40);
  // 둘 다 첫 항목만 체크하고 풀어 둘째 항목을 놓친 항목으로 남기고, qa 둘째 항목에 항목 메모
  await solve(pA, qa.key, '1일', 1); await solve(pA, qr.key, '1일', 1);
  const r0 = await rec(pA, qa.key); assert(r0.miss?.[k0] === 1 && r0.fp, '놓친 항목 처음 ' + JSON.stringify(r0.miss));
  await J(pA, ([k, no, key]) => window.__jd.store.putDoc('note', k, {key: k, no, kw: [], memo: '', items: {[key]: '항목 메모 e27'}, side: 'a', pics: [], at: window.CLAUDE_STUB_NOW()}), [qa.key, qa.no, k0]);
  await waitFor(pA, () => window.__jd.store.pending() === 0, null, 20000);
  // 새 문항 파일: qa는 둘째 항목 띄어쓰기 하나만, qr은 첫 항목 글자 하나 더함
  const b2 = JSON.parse(fs.readFileSync(BASIC, 'utf8')), fq = no => b2.chapters.flatMap(c => c.questions).find(q => q.no === no);
  fq(qa.no).subs[0].answer[1].t = newT; fq(qr.no).subs[0].answer[0].t += '가';
  const F = OUT + '/basic_e27.json'; fs.writeFileSync(F, JSON.stringify(b2));
  const v0 = await J(pA, () => window.__jd.st.bankVer);
  await go(pA, '#settings'); await waitFor(pA, () => document.querySelector('[data-act=bankPick]'));
  const [fc] = await Promise.all([pA.waitForFileChooser(), pA.click('[data-act=bankPick]')]);
  await fc.accept([F]);
  const tmsg = await (await waitFor(pA, () => { const t = document.getElementById('toast'); return t && !t.hidden && /불러왔어요/.test(t.textContent) && t.textContent; }, null, 20000)).jsonValue();
  assert(/띄어쓰기만 바뀐 1문항은 기록과 메모를 그대로 이어요/.test(tmsg), '안내 ' + tmsg);
  await pA.screenshot({path: OUT + '/e27-import-412.png'});
  await waitFor(pA, ([v, k, t]) => window.__jd.st.bankVer !== v && window.__jd.st.bankState === 'ready' && window.__jd.st.qmap[k]?.subs[0].answer[1].t === t, [v0, qa.key, newT], 40000);
  const r1 = await rec(pA, qa.key), n1 = await J(pA, k => window.__jd.st.notes[k], qa.key);
  const fpA = await J(pA, k => window.__jd.st.recs[k].fp === window.__jd.C.fpOf(window.__jd.st.qmap[k]), qa.key);
  assert(fpA && r1.miss?.[k1] === 1 && !(k0 in r1.miss) && r1.reps === r0.reps && r1.at === r0.at + 1, '기록 ' + JSON.stringify({fpA, miss: r1.miss, at: [r0.at, r1.at]}));
  assert(n1.items?.[k1] === '항목 메모 e27' && !(k0 in n1.items), '항목 메모 ' + JSON.stringify(n1.items));
  const fpR = await J(pA, k => window.__jd.st.recs[k].fp === window.__jd.C.fpOf(window.__jd.st.qmap[k]), qr.key);
  assert(!fpR, '글자가 바뀐 문항까지 옮김');
  await waitFor(pA, () => window.__jd.store.pending() === 0, null, 20000);
  const sv = Object.fromEntries((await listDocs(UID, 'rec')).map(docObj).map(o => [o.key, o]));
  assert(sv[qa.key]?.fp === r1.fp && sv[qa.key]?.miss?.[k1] === 1, '서버 기록 ' + JSON.stringify(sv[qa.key]?.miss));
  // 카드: qa는 개정됨 없음, qr은 개정됨. qa 정답을 연 뒤 메모 창에 새 글과 항목 메모
  await open(pA, qa.key); const chipA = await J(pA, () => !!document.querySelector('.chip.rev'));
  await open(pA, qr.key); const chipR = await J(pA, () => !!document.querySelector('.chip.rev'));
  assert(!chipA && chipR, '개정됨 ' + JSON.stringify({chipA, chipR}));
  await open(pA, qa.key); await tap(pA, '#bar [data-act=rev]'); await pA.waitForSelector('.ans button.it');
  await pA.keyboard.press('m'); await pA.waitForSelector('.imv');
  const im = await J(pA, () => [...document.querySelectorAll('.imv .itx')].map(e => e.textContent).join('|') + ' => ' + [...document.querySelectorAll('.imv .imm')].map(e => e.textContent).join('|'));
  assert(im.includes(newT) && im.includes('항목 메모 e27'), '메모 창 ' + im);
  await pA.screenshot({path: OUT + '/e27-memo-412.png'});
  await pA.keyboard.press('Escape'); await go(pA, '#today');
  return `${qa.no} 띄어쓰기 → 기록 fp·놓친 항목·항목 메모 옮김(개정됨 없음, 서버도), ${qr.no} 글자 → 개정됨, 안내 '${tmsg.slice(0, 60)}'`;
});

await step('28. 빈칸 문항 문장 메모: 메모 창은 문장마다 칸, 정답 연 뒤 지문 문장 아래·문장으로 풀기 줄 아래, 옛 빈칸 메모는 그 문장으로, 빈칸은 누를 때마다 답·빈칸', async () => {
  await pA.setViewport({width: 412, height: 900});
  await go(pA, '#settings'); await press(pA, '[data-act=blankMode][data-v=blank]'); await waitFor(pA, () => window.__jd.S.set.blankMode === 'blank');
  const q = take(x => x.qtype === '단답형(빈칸)' && x.passage.length >= 3);
  const L = await J(pA, k => window.__jd.C.lineItems(window.__jd.st.qmap[k]).map(x => ({k: x.t.slice(0, 40), old: x.old})), q.key);
  const li = L.findIndex((x, i) => i >= 1 && x.old.length); assert(li >= 1, '빈칸 있는 둘째 줄 뒤 줄 없음');
  const [Lt, oldK] = L[li].old[0];
  // 예전 판처럼 빈칸 항목('ㄱ: 답')에 단 항목 메모
  await J(pA, ([k, no, ok]) => window.__jd.store.putDoc('note', k, {key: k, no, kw: [], memo: '', items: {[ok]: '옛 빈칸 메모'}, side: 'a', pics: [], at: window.CLAUDE_STUB_NOW()}), [q.key, q.no, oldK]);
  await waitFor(pA, k => !!window.__jd.st.notes[k], q.key);
  await open(pA, q.key);
  assert(!(await pA.$('.psg .lm')), '정답 전에 문장 메모가 보임');
  // 빈칸을 누르면 답, 다시 누르면 빈칸(2026-12-20)
  const blT = async () => { await tap(pA, '.psg .bl'); return J(pA, () => { const b = document.querySelector('.psg .bl'); return b.classList.contains('open') + ':' + b.textContent; }); };
  const pk = [await blT(), await blT(), await blT()];
  assert(/^true:/.test(pk[0]) && /^false:\( [ㄱ-ㅎ] \)$/.test(pk[1]) && pk[2] === pk[0], '빈칸 열고 닫기 ' + JSON.stringify(pk));
  await tap(pA, '#bar [data-act=rev]'); await pA.waitForSelector('.ans .it');
  const lms = () => J(pA, () => [...document.querySelectorAll('.psg p')].map(p => p.querySelector('.lm')?.textContent || ''));
  const v1 = await lms(), im1 = await J(pA, () => document.querySelectorAll('.ans .tx em.im').length);
  assert(v1[li] === `메모: (${Lt}) 옛 빈칸 메모` && v1.filter(Boolean).length === 1 && im1 === 0, '빈칸 풀기 옛 메모 ' + JSON.stringify({v1, im1}));
  // 메모 창: 옛 메모가 있으니 보기 화면 → 수정: 문장마다 칸(옛 메모는 그 문장 칸에) → 첫 문장에 새 메모 저장
  await pA.keyboard.press('m'); await pA.waitForSelector('.imv');
  const vh = await J(pA, () => document.querySelector('.imv h3')?.textContent);
  await tap(pA, '[data-act=memoEdit]'); await pA.waitForSelector('[data-im]');
  const ed = await J(pA, () => ({n: document.querySelectorAll('[data-im]').length, lab: document.querySelector('.ims label')?.textContent, vals: [...document.querySelectorAll('[data-im]')].map(e => e.value)}));
  assert(vh === '문장 메모' && ed.n === L.length && ed.lab === '문장 메모' && ed.vals[li] === `(${Lt}) 옛 빈칸 메모` && ed.vals.filter(Boolean).length === 1, '수정 칸 ' + JSON.stringify({vh, ed}));
  await pA.screenshot({path: OUT + '/e28-memo-edit-412.png'});
  // 문장 메모 칸은 여러 줄(2026-12-20): Enter로 줄바꿈, 칸이 늘어남, 저장·보기·지문·정답 줄 아래 모두 줄 그대로
  const h0 = await J(pA, () => { const e = document.querySelector('[data-im="0"]'); return {tag: e.tagName, h: e.offsetHeight}; });
  await pA.type('[data-im="0"]', '첫 문장 메모'); await pA.keyboard.press('Enter'); await pA.keyboard.type('둘째 줄');
  const h1 = await J(pA, () => document.querySelector('[data-im="0"]').offsetHeight);
  assert(h0.tag === 'TEXTAREA' && h1 > h0.h + 10, '여러 줄 메모 칸 ' + JSON.stringify({h0, h1}));
  await tap(pA, '[data-act=memoSave]'); await pA.waitForSelector('.imv');
  await waitFor(pA, ([k, a, b]) => { const it = window.__jd.st.notes[k]?.items || {}; return it[a] === '첫 문장 메모\n둘째 줄' && !!it[b]; }, [q.key, L[0].k, L[li].k]);
  const items = await J(pA, k => window.__jd.st.notes[k].items, q.key);
  const vv = await J(pA, () => [...document.querySelectorAll('.imv .imm')].map(e => e.textContent));
  assert(!(oldK in items) && items[L[li].k] === `(${Lt}) 옛 빈칸 메모` && Object.keys(items).length === 2 && vv.includes('첫 문장 메모\n둘째 줄'), '저장 뒤 열쇠 ' + JSON.stringify({items, vv}));
  await pA.keyboard.press('Escape');
  const v2 = await lms(), ml = await J(pA, () => { const e = document.querySelector('.psg .lm'), cs = getComputedStyle(e); return {ws: cs.whiteSpace, lines: Math.round(e.getBoundingClientRect().height / parseFloat(cs.lineHeight))}; });
  assert(v2[0] === '메모: 첫 문장 메모\n둘째 줄' && v2[li] === `메모: (${Lt}) 옛 빈칸 메모` && v2.filter(Boolean).length === 2 && ml.ws === 'pre-wrap' && ml.lines >= 2, '빈칸 풀기 지문 ' + JSON.stringify({v2, ml}));
  const ov = await overflow(pA); assert(!ov.length, '넘침 ' + ov.join());
  await pA.screenshot({path: OUT + '/e28-blank-412.png', fullPage: true});
  // 문장으로 풀기로 바꾸면 정답 줄 아래 같은 메모
  await tap(pA, '[data-act=bmode][data-v="문장"]'); await waitFor(pA, () => window.__jd.S.card.mode === '문장' && document.querySelector('.ans .it'));
  const v3 = await J(pA, () => [...document.querySelectorAll('.ans .it')].map(b => b.querySelector('em.im')?.textContent || ''));
  const ws3 = await J(pA, () => getComputedStyle(document.querySelector('.ans .it em.im')).whiteSpace);
  assert(v3.length === L.length && v3[0] === '메모: 첫 문장 메모\n둘째 줄' && v3[li] === `메모: (${Lt}) 옛 빈칸 메모` && v3.filter(Boolean).length === 2 && ws3 === 'pre-wrap', '문장 풀기 줄 ' + JSON.stringify({v3, ws3}));
  await pA.screenshot({path: OUT + '/e28-sen-412.png', fullPage: true});
  await go(pA, '#settings'); await press(pA, '[data-act=blankMode][data-v=auto]'); await waitFor(pA, () => window.__jd.S.set.blankMode === 'auto');
  await go(pA, '#today');
  return `${q.no} 문장 ${L.length}줄: 옛 빈칸 메모 ${Lt} → ${li + 1}째 문장, 새 두 줄 메모 1째 문장, 빈칸·문장 풀기 모두 그 줄 아래(줄바꿈 그대로)`;
});

await step('29. 넓은 화면(태블릿 가로) 손글씨·타이핑: 판·칸은 오른쪽 칸(문제 50 : 판 50, 아래 막대 위까지 차고 제자리), 정답·메모·외우는 법은 왼쪽, 판이 늘면 판 칸만 넘김, 돌려도 쓴 것 그대로', async () => {
  const qH = take(q => q.subs.length === 1 && !q.passage && q.kind !== '공통' && (q.subs[0].answer || []).length >= 5);
  const qT = take(q => q.subs.length === 1 && !q.passage && q.kind !== '공통');
  await pA.setViewport({width: 1280, height: 800});
  await go(pA, '#today'); await press(pA, '[data-act=solve][data-v=hand]');
  await open(pA, qH.key); await pA.waitForSelector('.side.wpad #inkcv');
  const cdp = await pA.target().createCDPSession();
  const line = (x0, y0, x1, y1, n = 8) => Array.from({length: n + 1}, (_, i) => [x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n]);
  const pen = async pts => { const b = await (await pA.$('#inkcv')).boundingBox(), P = pts.map(([x, y]) => [b.x + x, b.y + y]);
    await cdp.send('Input.dispatchMouseEvent', {type: 'mousePressed', x: P[0][0], y: P[0][1], button: 'left', buttons: 1, clickCount: 1, pointerType: 'pen', force: 0.5});
    for (const [x, y] of P.slice(1)) await cdp.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x, y, button: 'left', buttons: 1, pointerType: 'pen', force: 0.6});
    const l = P[P.length - 1]; await cdp.send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: l[0], y: l[1], button: 'left', buttons: 0, clickCount: 1, pointerType: 'pen'}); await sleep(60); };
  const touch = async (x, y0, y1 = y0) => { const tp = y => [{x, y, radiusX: 4, radiusY: 4, force: 0.5, id: 1}];
    await cdp.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: tp(y0)});
    for (let i = 1; y1 !== y0 && i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: tp(y0 + (y1 - y0) * i / 6)});
    await sleep(40); await cdp.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []}); await sleep(400); };
  const strokes = () => J(pA, () => (window.__jd.S.card.ink?.[window.__jd.S.card.si]?.s || []).map(s => s.c + s.p.length));
  const lay = () => J(pA, () => {
    const r = s => document.querySelector(s)?.getBoundingClientRect(), main = r('.mainc'), side = r('.side'), cv = r('#inkcv'), bar = r('#bar');
    return {on: document.body.classList.contains('wpad-on'), side: !!document.querySelector('.side.wpad #inkpad'), inMain: !!document.querySelector('.mainc #inkpad'),
      ratio: main.width / side.width, gap: (cv?.left ?? 0) - main.right, cvBottom: cv?.bottom, barTop: bar.top,
      cols: getComputedStyle(document.querySelector('.cols')).gridTemplateColumns, barCols: getComputedStyle(document.querySelector('#bar .wrap.wide2')).gridTemplateColumns,
      note: document.querySelector('.side .inkn')?.textContent || ''};
  });
  // 손글씨: 판은 오른쪽 칸에서 아래 막대 바로 위까지, 아래 막대 칸도 같은 비율
  const L1 = await lay();
  assert(L1.on && L1.side && !L1.inMain && Math.abs(L1.ratio - 1) < 0.03 && L1.gap > 20 && L1.cvBottom <= L1.barTop && L1.cvBottom > L1.barTop - 30 && L1.cols === L1.barCols && /판이 넘어가요/.test(L1.note), '판 칸 ' + JSON.stringify(L1));
  let ov = await overflow(pA); assert(!ov.length, '1280 넘침 ' + ov.join());
  await pen(line(40, 40, 300, 60));
  const H0 = await J(pA, () => document.querySelector('#inkcv').getBoundingClientRect().height);
  await pen(line(40, H0 - 24, 320, H0 - 18)); // 아래 끝 가까이: 판이 늘어나 판 칸이 넘침
  const g = await J(pA, () => { const w = document.querySelector('.side.wpad'); return {sh: w.scrollHeight, ch: w.clientHeight, n: (window.__jd.S.card.ink[window.__jd.S.card.si].s || []).length}; });
  assert(g.n === 2 && g.sh > g.ch + 50, '판 늘어남 ' + JSON.stringify(g));
  await pA.screenshot({path: OUT + '/e29-hand-1280.png'});
  // 손가락으로 판을 끌면 판 칸만 넘어가고 왼쪽(창)은 그대로
  await sleep(800);
  const pr = await J(pA, () => { const r = document.querySelector('.side.wpad').getBoundingClientRect(); return {x: r.left + r.width / 2, y: r.top + r.height * 0.75, h: r.height}; });
  const s0 = await J(pA, () => ({w: window.scrollY, p: document.querySelector('.side.wpad').scrollTop}));
  await touch(pr.x, pr.y, pr.y - 220);
  const s1 = await J(pA, () => ({w: window.scrollY, p: document.querySelector('.side.wpad').scrollTop}));
  assert(s1.p > s0.p + 60 && s1.w === s0.w && (await strokes()).length === 2, '판 칸 넘김 ' + JSON.stringify({s0, s1}));
  // 정답: 왼쪽에 정답·외우는 법, 오른쪽 판은 빨간 펜
  await tap(pA, '#bar [data-act=rev]'); await pA.waitForSelector('.mainc .ans .it');
  const L2 = await J(pA, () => ({ans: !!document.querySelector('.mainc .ans'), more: !!document.querySelector('.mainc .more'), sideMore: !!document.querySelector('.side .more'), red: !!document.querySelector('.side.wpad .ink.red'), on: document.body.classList.contains('wpad-on')}));
  assert(L2.ans && L2.more && !L2.sideMore && L2.red && L2.on, '정답 뒤 배치 ' + JSON.stringify(L2));
  await J(pA, () => { document.querySelector('.side.wpad').scrollTop = 0; }); await sleep(100);
  await pen(line(60, 90, 260, 100));
  const st3 = await strokes(); assert(st3.length === 3 && st3[2][0] === 'r', '빨간 펜 ' + JSON.stringify(st3));
  // 왼쪽을 넘겨도 판 칸은 제자리
  const k0 = await J(pA, () => ({pad: document.querySelector('.side.wpad').getBoundingClientRect().top, stem: document.querySelector('.stem').getBoundingClientRect().top, max: document.documentElement.scrollHeight - innerHeight}));
  assert(k0.max > 150, '왼쪽이 짧음 ' + JSON.stringify(k0));
  await J(pA, m => window.scrollTo(0, Math.min(400, m)), k0.max); await sleep(150);
  const k1 = await J(pA, () => ({pad: document.querySelector('.side.wpad').getBoundingClientRect().top, stem: document.querySelector('.stem').getBoundingClientRect().top}));
  assert(Math.abs(k1.pad - k0.pad) < 6 && k1.stem < k0.stem - 120, '판 칸 제자리 ' + JSON.stringify({k0, k1}));
  await pA.screenshot({path: OUT + '/e29-hand-1280-ans.png'});
  // 세로로 돌리면 판은 문제 아래(한 칸), 다시 가로면 오른쪽, 쓴 것은 그대로
  await pA.setViewport({width: 800, height: 1280});
  await waitFor(pA, () => !document.body.classList.contains('wpad-on') && document.querySelector('.mainc #inkpad') && document.querySelector('.side .more'));
  assert(JSON.stringify(await strokes()) === JSON.stringify(st3), '세로 획 ' + JSON.stringify(await strokes()));
  await pA.screenshot({path: OUT + '/e29-hand-800.png'});
  await pA.setViewport({width: 1280, height: 800});
  await waitFor(pA, () => document.body.classList.contains('wpad-on') && document.querySelector('.side.wpad #inkpad'));
  assert(JSON.stringify(await strokes()) === JSON.stringify(st3), '다시 가로 획 ' + JSON.stringify(await strokes()));
  // 왼쪽 문제 글을 톡: 떠올리기로 바뀌고 보통 배치(오른쪽은 메모·외우는 법)
  await J(pA, () => window.scrollTo(0, 0)); await sleep(1100);
  const sb = await (await pA.$('.stem')).boundingBox(); await touch(sb.x + sb.width / 2, sb.y + Math.min(sb.height / 2, 14));
  await waitFor(pA, () => window.__jd.S.solve === 'recall' && !document.body.classList.contains('wpad-on') && document.querySelector('.side .more'));
  // 타이핑: 칸이 오른쪽 칸을 채우고, 돌려도 쓴 글·커서 그대로, 정답 뒤에는 내 답안이 그 자리에
  await go(pA, '#today'); await press(pA, '[data-act=solve][data-v=type]');
  await open(pA, qT.key); await pA.waitForSelector('.side.wpad #ta');
  const T1 = await J(pA, () => { const ta = document.querySelector('#ta').getBoundingClientRect(), bar = document.querySelector('#bar').getBoundingClientRect(); return {h: ta.height, bottom: ta.bottom, barTop: bar.top, left: ta.left, mainR: document.querySelector('.mainc').getBoundingClientRect().right}; });
  assert(T1.h > 300 && T1.bottom <= T1.barTop && T1.left > T1.mainR, '타이핑 칸 ' + JSON.stringify(T1));
  await pA.type('#ta', '가로 타이핑 답 123');
  for (const [w, h, where] of [[800, 1280, '.mainc #ta'], [1280, 800, '.side.wpad #ta']]) {
    await pA.setViewport({width: w, height: h}); await pA.waitForSelector(where);
    const v = await J(pA, () => ({v: document.querySelector('#ta').value, f: document.activeElement?.id, s: document.querySelector('#ta').selectionStart}));
    assert(v.v === '가로 타이핑 답 123' && v.f === 'ta' && v.s === v.v.length, w + 'px 타이핑 ' + JSON.stringify(v));
  }
  await pA.screenshot({path: OUT + '/e29-type-1280.png'});
  ov = await overflow(pA); assert(!ov.length, '타이핑 넘침 ' + ov.join());
  await tap(pA, '#bar [data-act=rev]'); await pA.waitForSelector('.mainc .ans .it');
  const T2 = await J(pA, () => ({my: document.querySelector('.side.wpad .my .mytx')?.textContent, mainMy: !!document.querySelector('.mainc .my'), more: !!document.querySelector('.mainc .more'), on: document.body.classList.contains('wpad-on')}));
  assert(T2.my === '가로 타이핑 답 123' && !T2.mainMy && T2.more && T2.on, '타이핑 정답 뒤 ' + JSON.stringify(T2));
  await pA.screenshot({path: OUT + '/e29-type-1280-ans.png'});
  await go(pA, '#today'); await press(pA, '[data-act=solve][data-v=recall]');
  await pA.setViewport({width: 412, height: 900});
  return `${qH.no} 판 칸 ${L1.ratio.toFixed(2)}(50:50), 막대 위 ${Math.round(L1.barTop - L1.cvBottom)}px, 판 칸만 넘김 ${s1.p - s0.p}px, 정답 뒤 판 제자리, 세로·가로 획 3개 그대로, 바깥 톡 → 떠올리기 / 타이핑 칸 ${Math.round(T1.h)}px, 돌려도 글·커서 그대로, 정답 뒤 내 답안 오른쪽`;
});

await step('30. 내 빈칸: 빈칸 문항 지문에서 문구를 고르면 아래에 빈칸으로 만들기, ① 칸은 누를 때마다 답·빈칸, 원래 빈칸에 걸치거나 두 문장에 걸치면 안 됨, 정답 뒤 밑줄·문장으로 풀기 줄도, 메모 수정 화면에선 메모 칸들 아래 한 줄로 접힘·펼치면 문장마다 칩·✕·저장으로 지움, 보기 화면은 문장마다 한 줄, 정답 뒤 지문에서 골라 바로 지우기', async () => {
  const qU = take(q => q.qtype === '단답형(빈칸)' && q.passage.length >= 2 && q.passage.some(l => /^○\s*\S{3,}\s/.test(l)) && q.passage.some(l => /\S\s*\(\s*[ㄱ-ㅎ]\s*\)\s*\S/.test(l)));
  await open(pA, qU.key); await pA.waitForSelector('.psg p[data-k] > span[data-o]');
  const setSel = (a, ao, b, bo) => J(pA, ([a, ao, b, bo]) => { const r = document.createRange(), g = getSelection(); r.setStart(a, ao); r.setEnd(b, bo); g.removeAllRanges(); g.addRange(r); }, [a, ao, b, bo]);
  const sel = await J(pA, () => {
    const sp = [...document.querySelectorAll('.psg p[data-k] > span[data-o]')].find(x => /^\S{3,}\s/.test(x.textContent)), tn = sp.firstChild, w = tn.textContent.split(/\s/)[0], r = document.createRange();
    r.setStart(tn, 0); r.setEnd(tn, w.length); const g = getSelection(); g.removeAllRanges(); g.addRange(r);
    return {k: +sp.parentElement.dataset.k, w};
  });
  await pA.waitForSelector('#ubbar:not([hidden]) [data-act=ubMake]', {timeout: 3000});
  const bar1 = await J(pA, () => document.querySelector('#ubbar').textContent);
  await pA.screenshot({path: OUT + '/e30-ub-select-412.png'});
  await pA.click('#ubbar [data-act=ubMake]');
  await waitFor(pA, k => (window.__jd.st.notes[k]?.ub || []).length === 1, qU.key);
  const ub = await J(pA, k => window.__jd.st.notes[k].ub, qU.key);
  assert(ub[0].k === sel.k && ub[0].t === sel.w && bar1 === `‘${sel.w.length > 14 ? sel.w.slice(0, 14) + '…' : sel.w}’빈칸으로 만들기`, '만들기 ' + JSON.stringify({ub, sel, bar1}));
  const chip = () => J(pA, () => document.querySelector('.psg [data-act=upeek]')?.textContent ?? null);
  const c0 = await chip(); await tap(pA, '.psg [data-act=upeek]'); const c1 = await chip(); await tap(pA, '.psg [data-act=upeek]'); const c2 = await chip();
  assert(c0 === '( ① )' && c1 === '①' + sel.w && c2 === c0, '내 빈칸 칸 ' + JSON.stringify([c0, c1, c2]));
  await pA.screenshot({path: OUT + '/e30-ub-412.png'});
  // 원래 빈칸에 걸친 고르기 · 두 문장에 걸친 고르기는 말만 나오고 단추 없음
  const barMsg = async re => { await waitFor(pA, s => { const b = document.querySelector('#ubbar'); return b && !b.hidden && new RegExp(s).test(b.textContent) && !b.querySelector('[data-act=ubMake]'); }, re, 3000); };
  await J(pA, () => {
    const p = [...document.querySelectorAll('.psg p[data-k]')].find(x => [...x.querySelectorAll('[data-bl]')].some(b => b.previousElementSibling?.matches('span[data-o]') && b.nextElementSibling?.matches('span[data-o]')));
    const b = [...p.querySelectorAll('[data-bl]')].find(b => b.previousElementSibling?.matches('span[data-o]') && b.nextElementSibling?.matches('span[data-o]'));
    const a = b.previousElementSibling.firstChild, c = b.nextElementSibling.firstChild, r = document.createRange(), g = getSelection();
    r.setStart(a, Math.max(0, a.length - 1)); r.setEnd(c, Math.min(1, c.length)); g.removeAllRanges(); g.addRange(r);
  });
  await barMsg('원래 빈칸과 겹쳐요');
  await J(pA, () => { const P = document.querySelectorAll('.psg p[data-k]'), a = P[0].querySelector('span[data-o]').firstChild, b = P[1].querySelector('span[data-o]').firstChild, r = document.createRange(), g = getSelection(); r.setStart(a, 0); r.setEnd(b, 1); g.removeAllRanges(); g.addRange(r); });
  await barMsg('한 문장 안에서 골라 주세요');
  await J(pA, () => getSelection().removeAllRanges());
  await waitFor(pA, () => document.querySelector('#ubbar')?.hidden === true, null, 3000);
  // 정답 뒤: 지문은 밑줄, 문장으로 풀기 정답 줄도 밑줄
  await tap(pA, '#bar [data-act=rev]'); await pA.waitForSelector('.psg u.ubf');
  const uf = await J(pA, () => [...document.querySelectorAll('.psg u.ubf')].map(u => u.textContent));
  await tap(pA, '[data-act=bmode][data-v="문장"]'); await waitFor(pA, () => window.__jd.S.card.mode === '문장' && document.querySelector('.ans .it'));
  const us = await J(pA, () => [...document.querySelectorAll('.ans .it u.ubf')].map(u => u.textContent));
  assert(uf.length === 1 && uf[0] === sel.w && us.length === 1 && us[0] === sel.w, '정답 뒤 밑줄 ' + JSON.stringify({uf, us}));
  // 메모: 내 빈칸만 있어도 보기 화면에 목록(문장마다 한 줄) → 수정: 메모 칸들 아래(넘김 영역 안) 한 줄로 접힘, 펼치면 문장마다 칩 → ✕ → 저장하면 지워짐(2026-12-22)
  await pA.keyboard.press('m'); await pA.waitForSelector('.ubv');
  const mv = await J(pA, () => document.querySelector('.ubv').textContent);
  await tap(pA, '[data-act=memoEdit]'); await pA.waitForSelector('#sheet .shb .ubs .ubt');
  const fold = await J(pA, () => { const t = document.querySelector('.ubs .ubt'); return {t: t.textContent, x: t.getAttribute('aria-expanded'), c: document.querySelectorAll('.ubs .ubc').length, last: document.querySelector('#sheet .shb').lastElementChild.matches('.ubs')}; });
  await tap(pA, '.ubs .ubt'); await pA.waitForSelector('.ubs .ubc');
  const me = await J(pA, () => ({k: [...document.querySelectorAll('.ubs .ubk')].map(s => s.textContent), c: [...document.querySelectorAll('.ubs .ubc')].map(s => s.textContent), x: document.querySelector('.ubs .ubt').getAttribute('aria-expanded')}));
  await tap(pA, '.ubs [data-act=ubDel]');
  const left = await J(pA, () => ({t: document.querySelector('.ubs .ubt').textContent, c: document.querySelectorAll('.ubs .ubc').length}));
  await tap(pA, '[data-act=memoSave]');
  await waitFor(pA, k => (window.__jd.st.notes[k]?.ub || ['x']).length === 0, qU.key);
  await pA.keyboard.press('Escape');
  const gone = await J(pA, () => document.querySelectorAll('u.ubf').length);
  assert(mv === `내 빈칸 1개${sel.k + 1}째 문장①${sel.w}` && fold.t === '내 빈칸 1개펼치기' && fold.x === 'false' && fold.c === 0 && fold.last
    && me.x === 'true' && me.k.join() === `${sel.k + 1}째 문장` && me.c.join() === `①${sel.w}✕` && left.c === 0 && left.t === '내 빈칸 0개1개 뺌 · 저장하면 지워져요접기' && gone === 0, '메모 목록·지우기 ' + JSON.stringify({mv, fold, me, left, gone}));
  // 두 문장에 하나씩: 보기 화면·수정 화면은 문장마다 한 줄, 접힌 목록은 한 줄 높이. 정답 뒤 지문에서 밑줄 친 내 빈칸을 고르면 '내 빈칸 지우기' → 바로 지워짐
  await tap(pA, '[data-act=bmode][data-v=""]'); await pA.waitForSelector('.psg p[data-k] > span[data-o]');
  const mk = async (kNot, n) => {
    const s = await J(pA, kNot => {
      const sp = [...document.querySelectorAll('.psg p[data-k] > span[data-o]')].find(x => +x.parentElement.dataset.k !== kNot && /\S{2,}/.test(x.textContent)), tn = sp.firstChild, m = /\S{2,}/.exec(tn.textContent), r = document.createRange();
      r.setStart(tn, m.index); r.setEnd(tn, m.index + m[0].length); const g = getSelection(); g.removeAllRanges(); g.addRange(r);
      return {k: +sp.parentElement.dataset.k, w: m[0]};
    }, kNot);
    await pA.waitForSelector('#ubbar:not([hidden]) [data-act=ubMake]', {timeout: 3000}); await pA.click('#ubbar [data-act=ubMake]');
    await waitFor(pA, ([k, n]) => (window.__jd.st.notes[k]?.ub || []).length === n && document.querySelectorAll('.psg u.ubf').length === n, [qU.key, n]);
    return s;
  };
  const m1 = await mk(-1, 1), m2 = await mk(m1.k, 2), [f1, f2] = m1.k < m2.k ? [m1, m2] : [m2, m1];
  await pA.keyboard.press('m'); await pA.waitForSelector('.ubv');
  const v2 = await J(pA, () => [...document.querySelectorAll('.ubv .ubl')].map(p => p.textContent));
  await tap(pA, '[data-act=memoEdit]'); await pA.waitForSelector('.ubs .ubt');
  const h0 = await J(pA, () => Math.round(document.querySelector('.ubs').getBoundingClientRect().height));
  await tap(pA, '.ubs .ubt'); await pA.waitForSelector('.ubs .ubc');
  const g2 = await J(pA, () => [...document.querySelectorAll('.ubs .ubg')].map(g => g.textContent));
  await pA.screenshot({path: OUT + '/e30-ub-edit-412.png'});
  await tap(pA, '[data-act=memoCancel]'); await pA.waitForSelector('.ubv'); await pA.keyboard.press('Escape');
  await waitFor(pA, () => !window.__jd.S.sheet);
  const pickU = () => J(pA, () => { const t = document.querySelector('.psg u.ubf').firstChild, r = document.createRange(), g = getSelection(); r.setStart(t, 0); r.setEnd(t, Math.min(2, t.length)); g.removeAllRanges(); g.addRange(r); });
  await pickU(); await pA.waitForSelector('#ubbar:not([hidden]) [data-act=ubRm]', {timeout: 3000});
  const bar2 = await J(pA, () => document.querySelector('#ubbar').textContent);
  await pA.screenshot({path: OUT + '/e30-ub-rm-412.png'});
  await pA.click('#ubbar [data-act=ubRm]');
  await waitFor(pA, k => (window.__jd.st.notes[k]?.ub || []).length === 1 && document.querySelectorAll('.psg u.ubf').length === 1, qU.key);
  const rest = await J(pA, k => window.__jd.st.notes[k].ub.map(u => u.t), qU.key);
  await pickU(); await pA.waitForSelector('#ubbar:not([hidden]) [data-act=ubRm]', {timeout: 3000}); await pA.click('#ubbar [data-act=ubRm]');
  await waitFor(pA, k => (window.__jd.st.notes[k]?.ub || ['x']).length === 0 && !document.querySelector('.psg u.ubf'), qU.key);
  assert(v2.join('|') === `${f1.k + 1}째 문장①${f1.w}|${f2.k + 1}째 문장②${f2.w}` && h0 < 70 && g2.join('|') === `${f1.k + 1}째 문장①${f1.w}✕|${f2.k + 1}째 문장②${f2.w}✕`
    && bar2 === `‘${f1.w.length > 14 ? f1.w.slice(0, 14) + '…' : f1.w}’내 빈칸 지우기` && rest.join() === f2.w, '두 문장·지문에서 지우기 ' + JSON.stringify({m1, m2, v2, h0, g2, bar2, rest}));
  return `${qU.no} ${sel.k + 1}째 문장 '${sel.w}' → ①, 누를 때마다 답·빈칸, 걸친 고르기 2가지 막음, 정답 뒤·문장 풀기 밑줄, 접힌 목록(${h0}px)·문장 칩·✕·저장으로 지움, 지문에서 골라 지움`;
});

await step('31. 원래 빈칸은 누른 자리만 열림: 같은 글자가 다른 자리에 또 있어도 같이 안 열림, 다시 누르면 닫힘, 정답 보기는 다 열림(2026-12-27)', async () => {
  const rep = q => { const n = {}; for (const l of q.passage) for (const m of l.matchAll(/\(\s*([ㄱ-ㅎ])\s*\)/g)) n[m[1]] = (n[m[1]] || 0) + 1; return Object.values(n).some(x => x > 1); };
  const qR = take(q => q.qtype === '단답형(빈칸)' && rep(q));
  await open(pA, qR.key); await pA.waitForSelector('.psg .bl[data-bp]');
  const L = await J(pA, () => { const c = {}; for (const b of document.querySelectorAll('.psg .bl[data-bp]')) (c[b.dataset.bl] ||= []).push(b.dataset.bp); return Object.entries(c).find(([, a]) => a.length > 1); });
  const st = () => J(pA, L => [...document.querySelectorAll(`.psg .bl[data-bl="${L}"]`)].map(b => b.classList.contains('open')), L[0]);
  const s0 = await st();
  await tap(pA, `.psg .bl[data-bp="${L[1][1]}"]`); const s1 = await st();
  await tap(pA, `.psg .bl[data-bp="${L[1][1]}"]`); const s2 = await st();
  await tap(pA, '#bar [data-act=rev]'); await pA.waitForSelector('.ans .it'); const s3 = await st();
  assert(s0.every(x => !x) && s1.filter(Boolean).length === 1 && s1[1] === true && s2.every(x => !x) && s3.length === L[1].length && s3.every(Boolean), '자리마다 열기 ' + JSON.stringify({L, s0, s1, s2, s3}));
  return `${qR.no} '${L[0]}' ${L[1].length}자리: 둘째 자리만 열림·다시 누르면 닫힘·정답 보기는 다 열림`;
});

await step('32. 함께 볼 조문 원문: 설명 줄 아래 접힌 원문 단추, 누르면 조문 글, 긴 별표는 호마다 접힘(2026-12-27)', async () => {
  const L = bank.lko, has = (q, f) => (L.q[q.no] || []).some(r => f(r[1], L.t[r[1]]));
  const n = await J(pA, () => Object.keys(window.__jd.st.lko?.t || {}).length);
  assert(n === Object.keys(L.t).length, '앱에 원문 묶음 ' + n);
  const qA = take(q => has(q, k => k === '규221의2')), qG = take(q => has(q, (k, t) => !!t.g));
  const look = async (q, key) => {
    await open(pA, q.key); await tap(pA, '#bar [data-act=rev]'); await pA.waitForSelector('.more');
    return J(pA, h => {
      const d = [...document.querySelectorAll('.more > details')].find(x => x.querySelector('summary')?.textContent === '함께 볼 조문');
      d.open = true;
      const lk = [...d.querySelectorAll('details.lko')].find(x => x.querySelector('.lkh').textContent === h);
      const shut = !lk.open; // 크롬 158은 접힌 details 안에도 자리를 잡아 높이로는 못 봄
      lk.querySelector('summary').click();
      const g = lk.querySelector('details.lkg');
      if (g) g.querySelector('summary').click();
      return {shut, open: lk.open, sum: lk.querySelector('summary').innerText, body: lk.querySelector('.lkb').innerText, groups: lk.querySelectorAll('details.lkg').length, g1: g ? g.open && g.innerText : '', n: d.querySelectorAll('details.lko').length, li: lk.closest('li')?.firstChild?.textContent || ''};
    }, L.t[key].h);
  };
  const a = await look(qA, '규221의2');
  assert(a.shut && a.open && /원문/.test(a.sum) && /제221조의2\(충돌위험 방지조치\)/.test(a.sum) && /후방영상표시장치/.test(a.body) && /제221조의2/.test(a.li), '조문 원문 ' + JSON.stringify(a));
  await pA.evaluate(() => document.querySelector('.more details.lko[open]')?.scrollIntoView({block: 'start'}));
  await pA.screenshot({path: OUT + '/e32-lko-412.png'});
  const gk = L.q[qG.no].find(r => L.t[r[1]].g)[1], b = await look(qG, gk);
  assert(b.open && b.groups === L.t[gk].g.length && b.g1 && b.g1.length > 4, '긴 별표 ' + JSON.stringify(b).slice(0, 400));
  await pA.evaluate(() => document.querySelector('.more details.lkg[open]')?.scrollIntoView({block: 'center'}));
  await pA.screenshot({path: OUT + '/e32-lkg-412.png'});
  return `${qA.no} 원문 ${a.n}개 중 '${a.sum.replace(/\s+/g, ' ').slice(0, 40)}' 펼침 / ${qG.no} ${L.t[gk].h.slice(0, 30)} 호 ${b.groups}개`;
});

await step('33. 안 외움: 정답 뒤 안 외울 항목 고르기, 그 자리에 회색·꼬리표, 기억함 셈·놓친 항목·첫 글자 힌트에서 빠짐, 빈칸은 정답 전에도 회색 빈칸, 문장으로 풀 때는 줄(2026-12-28)', async () => {
  const qS = take(q => q.qtype === '단답형' && q.kind !== '공통' && !(q.passage || []).length && q.subs.length === 1 && !q.subs[0].n && (q.subs[0].answer || []).length >= 4);
  const N = qS.subs[0].answer.length;
  await open(pA, qS.key); await tap(pA, '#bar [data-act=rev]'); await pA.waitForSelector('.ans button.it');
  await tap(pA, '.ans [data-act=skipPick]'); await pA.waitForSelector('.tap.skp');
  const pk = await J(pA, () => document.querySelectorAll('.ans button.it.pk[data-act=skipT]').length);
  assert(pk === N, '고르기 항목 ' + pk);
  await tap(pA, '.ans [data-act=skipT][data-id="0-a-1"]'); await tap(pA, '.ans [data-act=skipT][data-id="0-a-2"]');
  await waitFor(pA, k => Object.keys(window.__jd.st.notes[k]?.skip || {}).length === 2, qS.key);
  await tap(pA, '.ans [data-act=skipT][data-id="0-a-2"]'); // 다시 누르면 풀림
  await waitFor(pA, k => Object.keys(window.__jd.st.notes[k]?.skip || {}).length === 1, qS.key);
  const head1 = await J(pA, () => document.getElementById('cnt').textContent);
  assert(head1 === `기억함 0/${N - 1} · 안 외움 1`, '머리 ' + head1);
  await pA.evaluate(() => document.querySelector('.ans').scrollIntoView({block: 'start'}));
  await pA.screenshot({path: OUT + '/e33-pick-412.png'});
  await tap(pA, '.ans [data-act=skipDone]');
  const v = await J(pA, () => ({skp: !!document.querySelector('.tap.skp'), btn: document.querySelectorAll('.ans button.it').length, sk: [...document.querySelectorAll('.ans .it.sk')].map(e => [e.tagName, e.querySelector('.skt')?.textContent])}));
  assert(!v.skp && v.btn === N - 1 && v.sk.length === 1 && v.sk[0][0] === 'DIV' && v.sk[0][1] === '안 외움', '고른 뒤 ' + JSON.stringify(v));
  await pA.evaluate(() => document.querySelector('.ans').scrollIntoView({block: 'start'}));
  await pA.screenshot({path: OUT + '/e33-skip-412.png'});
  // 다시 풀기 → 힌트 3단계: 첫 글자에서 안 외움 항목은 괄호
  await tap(pA, '#bar [data-act=retry]');
  for (let i = 0; i < 3; i++) await tap(pA, '#bar [data-act=hint]');
  const t1 = qS.subs[0].answer[1].t, f1 = await J(pA, () => [...document.querySelectorAll('.hint p')].find(p => /첫 글자/.test(p.textContent))?.textContent || '');
  assert(f1.includes('(' + t1.slice(0, 2) + '…)'), '첫 글자 ' + f1);
  // 다시 정답 → 마지막 하나만 빼고 체크 → 1일: 기억함은 안 외움을 뺀 수, 놓친 항목에 안 외움 없음
  await tap(pA, '#bar [data-act=rev]'); await pA.waitForSelector('.ans button.it');
  await J(pA, () => { const b = [...document.querySelectorAll('.ans button.it')]; b.slice(0, -1).forEach(x => x.click()); });
  await tap(pA, '#bar ' + pickSel('1일'));
  await waitFor(pA, k => window.__jd.st.recs[k]?.reps >= 1 && window.__jd.store.pending() === 0, qS.key);
  await sleep(300);
  const rr = await rec(pA, qS.key), h = rr.hist[rr.hist.length - 1], mk = Object.keys(rr.miss || {});
  assert(h.need === N - 1 && h.got === N - 2 && mk.length === 1 && mk[0] === qS.subs[0].answer[N - 1].t.slice(0, 40) && !mk.includes(t1.slice(0, 40)), '기록 ' + JSON.stringify([h.got, h.need, mk]));
  // 빈칸 문항: 빈칸으로 풀 때 ㄱ을 안 외움 → 정답을 가려도 ㄱ 빈칸은 회색 '안 외움'
  const qB = take(q => q.qtype === '단답형(빈칸)' && q.passage.length >= 2 && /^ㄱ\s*:/.test(q.subs[0].answer[0].t));
  await open(pA, qB.key);
  if (await J(pA, () => window.__jd.S.card.mode)) await tap(pA, '[data-act=bmode][data-v=""]');
  await tap(pA, '#bar [data-act=rev]'); await pA.waitForSelector('.ans button.it');
  await tap(pA, '.ans [data-act=skipPick]'); await tap(pA, '.ans [data-act=skipT][data-id="0-a-0"]');
  await waitFor(pA, k => Object.keys(window.__jd.st.notes[k]?.skip || {}).length === 1, qB.key);
  await tap(pA, '.ans [data-act=skipDone]'); await tap(pA, '#bar [data-act=retry]');
  const bl = await J(pA, () => [...document.querySelectorAll('.psg .bl.sk')].map(e => e.textContent.replace(/\s+/g, ' ').trim()));
  const nG = (qB.passage.join('\n').match(/\(\s*ㄱ\s*\)/g) || []).length;
  assert(nG > 0 && bl.length === nG && bl.every(t => t === '( ㄱ 안 외움 )'), '회색 빈칸 ' + JSON.stringify(bl));
  await pA.evaluate(() => document.querySelector('.psg').scrollIntoView({block: 'start'}));
  await pA.screenshot({path: OUT + '/e33-blank-412.png'});
  // 문장으로 풀기: 줄마다 따로 고르고, 정답 전 안내에 'N줄은 빼고'
  await tap(pA, '[data-act=bmode][data-v="문장"]'); await waitFor(pA, () => window.__jd.S.card.mode === '문장');
  await tap(pA, '#bar [data-act=rev]'); await pA.waitForSelector('.ans button.it');
  await tap(pA, '.ans [data-act=skipPick]'); await tap(pA, '.ans [data-act=skipT][data-id="0-l-1"]');
  await waitFor(pA, k => Object.keys(window.__jd.st.notes[k]?.skip || {}).length === 2, qB.key);
  await tap(pA, '.ans [data-act=skipDone]');
  const head2 = await J(pA, () => document.getElementById('cnt').textContent);
  await tap(pA, '#bar [data-act=retry]');
  const sent = await J(pA, () => document.querySelector('.sent small')?.textContent || '');
  assert(head2 === `기억함 0/${qB.passage.length - 1} · 안 외움 1` && /안 외움 1줄은 빼고 써도 돼요/.test(sent), '문장 ' + JSON.stringify([head2, sent]));
  return `${qS.no}: 고르기 ${pk}개 중 1개 → "${head1}", 기록 ${h.got}/${h.need}, 놓친 항목 ${mk.length}개 / ${qB.no}: 회색 빈칸 ${bl.length}곳, 문장 "${head2}"`;
});

await step('34. 패스: 시간 단추 맨 왼쪽(폰은 두 줄 높이로 10분 왼쪽, 한 줄이면 10분 앞), 누르면 기록 없이 묶음 맨 뒤, 되돌리기, 키 P, 패스한 것만 남으면 끝 화면에서 다시 보기, 풀면 표시 없어짐, 앞 물음은 다음 물음 왼쪽, 골라 보기 묶음, 오늘 공부는 맨 뒤(2026-12-29)', async () => {
  await pA.setViewport({width: 412, height: 900});
  const one = q => q.qtype === '단답형' && q.kind !== '공통' && q.subs.length === 1;
  const q1 = take(one), q2 = take(one), q3 = take(one), K = [q1.key, q2.key, q3.key], r1 = await rec(pA, q1.key);
  const at = k => waitFor(pA, k => window.__jd.S.card?.key === k, k);
  await J(pA, ks => window.__jd.card.startPick(ks, '패스 시험'), K);
  await at(q1.key); await cardReady(pA);
  await tap(pA, '#bar [data-act=rev]'); await pA.waitForSelector('#bar .tb.wp .tpass');
  const L = () => J(pA, () => { const R = s => { const r = document.querySelector('#bar ' + s).getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round); };
    return {first: document.querySelector('#bar .tb').firstElementChild.classList.contains('tpass'), p: R('.tpass'), m10: R('[data-act=pick][data-i="0"]'), d1: R('[data-act=pick][data-i="4"]')}; });
  const a = await L(); // 폰: 맨 왼쪽 칸 두 줄 높이, 위 줄 1일과 같은 높이에서 시작, 10분은 바로 오른쪽 아래 줄
  assert(a.first && Math.abs(a.p[1] - a.d1[1]) < 2 && Math.abs(a.p[3] - a.m10[3]) < 2 && a.m10[1] > a.d1[3] && Math.abs(a.m10[0] - a.p[2] - 8) < 2, '폰 자리 ' + JSON.stringify(a));
  await pA.screenshot({path: OUT + '/e34-pass-412.png'});
  await pA.setViewport({width: 700, height: 900}); await sleep(250);
  const b = await L(); // 한 줄: 10분 바로 앞
  assert(Math.abs(b.p[1] - b.m10[1]) < 2 && Math.abs(b.m10[0] - b.p[2] - 8) < 2, '한 줄 자리 ' + JSON.stringify(b));
  await pA.screenshot({path: OUT + '/e34-pass-700.png'});
  await pA.setViewport({width: 412, height: 900}); await sleep(250);
  // 누르면: 회독·기록은 그대로, pass 시각만, 묶음 맨 뒤로
  await tap(pA, '#bar [data-act=pass]'); await at(q2.key); await cardReady(pA);
  const p1 = await rec(pA, q1.key), s1 = await J(pA, () => ({keys: window.__jd.S.sess.keys, qi: window.__jd.S.sess.qi, done: window.__jd.S.sess.done.length}));
  assert(p1?.pass > 0 && (p1.reps || 0) === (r1?.reps || 0) && JSON.stringify(p1.hist || []) === JSON.stringify(r1?.hist || []), '패스 기록 ' + JSON.stringify([r1, p1]));
  assert(JSON.stringify(s1.keys) === JSON.stringify([q2.key, q3.key, q1.key]) && s1.qi === 0 && s1.done === 0, '순서 ' + JSON.stringify(s1));
  const ts = await J(pA, () => { const t = document.getElementById('toast'); return {txt: t?.textContent, act: !!t?.querySelector('.tact'), hid: t?.hidden}; });
  assert(ts.act && !ts.hid && /^패스했어요/.test(ts.txt), '안내 ' + JSON.stringify(ts));
  await pA.screenshot({path: OUT + '/e34-toast-412.png'});
  // 되돌리기: 기록·순서·카드(정답 연 채로)
  await tap(pA, '#toast .tact');
  await waitFor(pA, k => window.__jd.S.card?.key === k && window.__jd.S.card.revealed && document.querySelector('#bar .tpass'), q1.key);
  await waitFor(pA, () => window.__jd.store.pending() === 0);
  const u1 = await rec(pA, q1.key), s2 = await J(pA, () => window.__jd.S.sess.keys);
  assert(!u1?.pass && (u1?.reps || 0) === (r1?.reps || 0) && JSON.stringify(s2) === JSON.stringify(K), '되돌리기 ' + JSON.stringify([u1, s2]));
  // 키 P로 다시 패스 → 둘째·셋째를 풀면 패스한 첫째가 맨 뒤에서 나옴(다음 정답을 열면 안내는 닫힘)
  await J(pA, () => document.activeElement?.blur?.()); await pA.keyboard.press('p');
  let th = null;
  for (const k of [q2.key, q3.key]) { await at(k); await cardReady(pA); await tap(pA, '#bar [data-act=rev]'); if (th === null) th = await J(pA, () => document.getElementById('toast')?.hidden); await tap(pA, '#bar ' + pickSel('1일')); }
  await at(q1.key); await cardReady(pA);
  // 패스한 것만 남았을 때 또 패스: 바로 다시 내지 않고 끝 화면
  await tap(pA, '#bar [data-act=rev]'); await tap(pA, '#bar [data-act=pass]');
  await waitFor(pA, () => window.__jd.S.view === 'end');
  const e1 = await J(pA, () => [document.getElementById('endh')?.textContent, !!document.querySelector('[data-act=passAgain]')]);
  assert(th === true && e1[0] === '패스한 문항만 남았어요' && e1[1], '끝 화면 ' + JSON.stringify([th, e1]));
  await pA.screenshot({path: OUT + '/e34-end-412.png'});
  await press(pA, '[data-act=passAgain]'); await at(q1.key); await cardReady(pA);
  await tap(pA, '#bar [data-act=rev]'); await tap(pA, '#bar ' + pickSel('1일'));
  await waitFor(pA, () => window.__jd.S.view === 'end');
  await waitFor(pA, k => window.__jd.st.recs[k]?.reps > 0 && window.__jd.store.pending() === 0, q1.key);
  const f1 = await rec(pA, q1.key), e2 = await J(pA, () => document.getElementById('endh')?.textContent);
  assert(!('pass' in f1) && f1.reps === (r1?.reps || 0) + 1 && e2 === '고른 문항을 다 풀었어요', '푼 뒤 ' + JSON.stringify([f1.pass, f1.reps, e2]));
  // 여러 물음: 앞 물음은 '다음 물음' 바로 왼쪽, 앞 물음에서 패스해도 문항째로
  const qM = take(q => q.subs.length >= 2 && q.qtype !== '단답형(빈칸)');
  await open(pA, qM.key); await tap(pA, '#bar [data-act=rev]'); await pA.waitForSelector('#bar [data-act=nx]');
  const mo = await J(pA, () => [...document.querySelectorAll('#bar .bb button')].map(b => b.dataset.act));
  assert(mo.includes('pass') && mo.indexOf('pass') === mo.indexOf('nx') - 1, '앞 물음 ' + JSON.stringify(mo));
  await pA.screenshot({path: OUT + '/e34-part-412.png'});
  await tap(pA, '#bar [data-act=pass]'); await waitFor(pA, () => window.__jd.S.view === 'end');
  await waitFor(pA, k => window.__jd.st.recs[k]?.pass > 0, qM.key);
  // 골라 보기 '패스한 문항'
  await J(pA, () => { window.__jd.S.pick = {preset: 'pass', f: {ch: [], grade: [], core: [], qtype: [], kind: [], gong: '', star: false, latest: false}, text: '', off: {}}; });
  await go(pA, '#pick'); await pA.waitForSelector('#plist li');
  const pl = await J(pA, () => ({cn: document.querySelector('[data-act=pp][data-v=pass] .cn')?.textContent, on: document.querySelector('[data-act=pp][data-v=pass]')?.classList.contains('on'), rows: [...document.querySelectorAll('#plist li small')].map(e => e.textContent)}));
  const nP = await J(pA, () => window.__jd.st.qs.filter(q => window.__jd.st.recs[q.key]?.pass).length);
  assert(pl.on && +pl.cn === nP && pl.rows.length === nP && pl.rows.some(t => t.startsWith(qM.no) && /패스$/.test(t)), '골라 보기 ' + JSON.stringify([pl, nP]));
  // 오늘 공부: 패스한 문항은 오늘 맨 뒤(passed), 되돌리면 제자리
  await J(pA, () => window.__jd.card.startToday());
  await waitFor(pA, () => window.__jd.S.view === 'end' || (window.__jd.S.view === 'card' && window.__jd.S.card));
  let tn = '오늘 할 문항 없음';
  if (await J(pA, () => window.__jd.S.view === 'card')) {
    await cardReady(pA);
    const x = await J(pA, () => window.__jd.S.card.key);
    await tap(pA, '#bar [data-act=rev]'); await tap(pA, '#bar [data-act=pass]');
    await waitFor(pA, k => (window.__jd.S.view === 'card' && window.__jd.S.card?.key !== k) || window.__jd.S.view === 'end', x);
    const TQ = k => J(pA, k => { const {C, st, S} = window.__jd, n = window.CLAUDE_STUB_NOW ? window.CLAUDE_STUB_NOW() : Date.now(), t = C.buildToday(st.qs, st.recs, S.set, n, st.drill);
      return {passed: t.passed.map(q => q.key), live: C.liveNext(t)?.key || null, cur: S.card?.key || null, view: S.view, end: document.getElementById('endh')?.textContent || ''}; }, k);
    const t1 = await TQ(x);
    assert(t1.passed.includes(x) && t1.live !== x && t1.cur !== x && (t1.view === 'card' || t1.end === '패스한 문항만 남았어요'), '오늘 패스 ' + JSON.stringify(t1));
    await tap(pA, '#toast .tact'); await waitFor(pA, k => window.__jd.S.card?.key === k && window.__jd.S.card.revealed, x);
    const t2 = await TQ(x);
    assert(!t2.passed.includes(x), '오늘 되돌리기 ' + JSON.stringify(t2));
    tn = `오늘 공부 ${t1.view === 'card' ? '다음 문항으로' : '끝 화면'}, 되돌리기`;
  }
  return `${q1.no}: 폰 두 줄 높이 ${a.p[3] - a.p[1]}px·700px 한 줄, 패스 → 맨 뒤·기록 그대로·되돌리기, 끝 화면 '${e1[0]}', 푼 뒤 표시 없음 / 앞 물음 ${mo.join(',')} / 골라 보기 ${nP}문항 / ${tn}`;
});

await step('35. 형광펜: 정답 뒤 켜고 톡 = 낱말, 옆으로 문지르기 = 구간, 다시 톡 = 지우기, 위아래는 화면 넘기기, 체크·셈 그대로, 다시 풀어도 그 자리, 다른 기기에도, 빈칸 문항엔 없음(2027-01-02)', async () => {
  await pA.setViewport({width: 412, height: 900});
  const fq = q => /^(논술형|단답형)$/.test(q.qtype) && q.kind !== '공통' && q.subs.length === 1 && (q.subs[0].answer || []).length >= 4 && q.subs[0].answer[0].t.length > 30 && q.subs[0].answer[1].t.length > 10 && /^[가-힣 ]{7}/.test(q.subs[0].answer[1].t) && /^[가-힣]{2,} [가-힣]{2,} /.test(q.subs[0].answer[0].t), q = pickQ(fq, used) || pickQ(fq); // 다른 시험이 다 썼으면 쓴 것이라도
  used.push(q.key);
  const A = q.subs[0].answer, t0 = A[0].t, w0 = t0.split(' ')[0], k0 = t0.slice(0, 40);
  await open(pA, q.key); await tap(pA, '#bar [data-act=rev]'); await pA.waitForSelector('.ans button.it');
  await tap(pA, '.ans [data-act=hlPick]'); await pA.waitForSelector('.ans.hon .it.hm .hx');
  assert(await J(pA, () => !document.querySelector('.ans button.it')), '켜면 체크 단추 없음');
  await pA.evaluate(() => document.querySelector('.ans').scrollIntoView({block: 'start'})); await sleep(150);
  // i째 글자 가운데의 화면 자리
  const at = (id, i) => J(pA, (id, i) => { const w = document.createTreeWalker(document.querySelector(`.it.hm[data-id="${id}"] .hx`), NodeFilter.SHOW_TEXT); let n, o = i; while ((n = w.nextNode()) && o >= n.length) o -= n.length; const r = document.createRange(); r.setStart(n, o); r.setEnd(n, o + 1); const b = r.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; }, id, i);
  const marks = id => J(pA, id => [...document.querySelectorAll(`.ans .it[data-id="${id}"] mark.hp`)].map(e => e.textContent), id);
  const saved = () => J(pA, k => window.__jd.st.notes[k]?.hl || {}, q.key);
  // 손가락 톡 = 낱말
  await pA.touchscreen.tap(...await at('0-a-0', 1)); await sleep(150);
  const m1 = await marks('0-a-0'); assert(m1.length === 1 && w0.startsWith(m1[0]) && m1[0].length > 1, '톡 ' + JSON.stringify([m1, w0]));
  // 손가락으로 옆으로 문지르기(둘째 항목 앞 여섯 글자)
  const t1 = A[1].t, p = await at('0-a-1', 0), r = await at('0-a-1', 5);
  await pA.touchscreen.touchStart(...p); for (let i = 1; i <= 6; i++) await pA.touchscreen.touchMove(p[0] + (r[0] - p[0]) * i / 6, p[1]);
  const live = await J(pA, () => CSS.highlights.has('hlnow')); await pA.touchscreen.touchEnd(); await sleep(150);
  let m2 = await marks('0-a-1'); assert(live && m2.length === 1 && m2[0] === t1.slice(0, 6).trim(), '문지르기 ' + JSON.stringify([live, m2, t1.slice(0, 6)]));
  // 줄이기: 칠한 끝 글자를 손가락으로 문지르면 그만큼, 마우스로 앞부분만 문지르면 거기만 남음. 문지르는 동안 지워질 곳이 미리 보임
  const e1 = t1.slice(0, 6).trim().length - 1, x1 = await at('0-a-1', e1);
  await pA.touchscreen.touchStart(x1[0] - 5, x1[1]); for (let i = 1; i <= 5; i++) await pA.touchscreen.touchMove(x1[0] - 5 + i * 2, x1[1]);
  const off = await J(pA, () => CSS.highlights.has('hloff')); await pA.screenshot({path: OUT + '/e35-shrink-412.png'}); await pA.touchscreen.touchEnd(); await sleep(150);
  const m2b = await marks('0-a-1'); assert(off && m2b.length === 1 && m2b[0] === t1.slice(0, e1).trim(), '끝 줄이기 ' + JSON.stringify([off, m2b]));
  const h0 = await at('0-a-1', 0), h1 = await at('0-a-1', 1); await pA.mouse.move(...h0); await pA.mouse.down(); await pA.mouse.move(h0[0] + 8, h0[1]); await pA.mouse.move(...h1); await pA.mouse.up(); await sleep(150);
  m2 = await marks('0-a-1'); assert(m2.length === 1 && m2[0] === t1.slice(0, 2), '앞만 남기기 ' + JSON.stringify(m2));
  // 마우스로 낱말 하나 더, 그다음 다시 눌러 지우기
  const i2 = t0.indexOf(' ') + 1; await pA.mouse.click(...await at('0-a-0', i2)); await sleep(150);
  const m3 = await marks('0-a-0'); assert(m3.length === 2, '둘째 낱말 ' + JSON.stringify(m3));
  await pA.screenshot({path: OUT + '/e35-on-412.png'});
  await pA.mouse.click(...await at('0-a-0', i2)); await sleep(150);
  assert((await marks('0-a-0')).length === 1, '다시 누르면 지움');
  // 위아래로 밀면 칠하지 않고 화면이 넘어감
  const y0 = await J(pA, () => scrollY), v = await at('0-a-2', 2), to = y0 > 150 ? 120 : -120;
  await pA.touchscreen.touchStart(...v); for (let i = 1; i <= 10; i++) { await pA.touchscreen.touchMove(v[0], v[1] + to * i / 10); await sleep(16); }
  await pA.touchscreen.touchEnd(); await sleep(300);
  const dy = await J(pA, () => scrollY) - y0; assert(Math.abs(dy) > 40 && !(await marks('0-a-2')).length, '화면 넘기기 ' + dy);
  const s1 = await saved(); assert(Object.keys(s1).length === 2 && s1[k0].length === 1, '저장 ' + JSON.stringify(s1));
  const cnt = await J(pA, () => document.getElementById('cnt').textContent); assert(cnt.includes('기억함 0/'), '셈 ' + cnt);
  await tap(pA, '.ans [data-act=hlDone]');
  await tap(pA, '#bar [data-act=retry]'); assert(await J(pA, () => !document.querySelector('mark.hp')), '정답 전엔 안 보임');
  await tap(pA, '#bar [data-act=rev]'); await pA.waitForSelector('.ans button.it mark.hp');
  const fin = await J(pA, () => [...document.querySelectorAll('.ans button.it mark.hp')].map(e => e.textContent)); assert(fin.length === 2 && fin[0] === m1[0] && fin[1] === m2[0], '다시 ' + JSON.stringify(fin));
  await pA.evaluate(() => document.querySelector('.ans').scrollIntoView({block: 'start'})); await pA.screenshot({path: OUT + '/e35-off-412.png'});
  await waitFor(pA, () => window.__jd.store.pending() === 0);
  await waitFor(pB, k => Object.keys(window.__jd.st.notes[k]?.hl || {}).length === 2, q.key);
  const qb = take(q => q.qtype === '단답형(빈칸)'); await open(pA, qb.key); await tap(pA, '#bar [data-act=rev]'); await pA.waitForSelector('.ans [data-act=skipPick]');
  assert(await J(pA, () => !document.querySelector('[data-act=hlPick]')), '빈칸 문항엔 없음');
  await pA.setViewport({width: 412, height: 900});
  return `${q.no}: 톡 "${m1[0]}", 문질러 줄이기 "${m2b[0]}" → "${m2[0]}", 넘기기 ${dy}px`;
});

await step('36. 초록 형광펜: 색 고르기·기기 기억, 초록으로 칠하기, 노란 곳을 초록으로 톡 = 색 바꾸기, 일부만 문지르면 그 부분만, 같은 색 톡 = 지우기, 다시 풀어도 그 색(2027-01-02)', async () => {
  await pA.setViewport({width: 412, height: 900});
  const q = pickQ(q => /^(논술형|단답형)$/.test(q.qtype) && q.kind !== '공통' && q.subs.length === 1 && (q.subs[0].answer || []).length >= 3 && q.subs[0].answer.slice(0, 2).every(a => /^[가-힣]{4}/.test(a.t)) && q.key !== used.at(-2) && !q.passage?.length, used.slice(-3));
  used.push(q.key);
  await open(pA, q.key); await J(pA, () => localStorage.removeItem('jd.hlc'));
  await tap(pA, '#bar [data-act=rev]'); await pA.waitForSelector('.ans button.it'); await tap(pA, '.ans [data-act=hlPick]'); await pA.waitForSelector('.hlc');
  await pA.evaluate(() => document.querySelector('.ans').scrollIntoView({block: 'start'})); await sleep(150);
  const at = (id, i) => J(pA, (id, i) => { const w = document.createTreeWalker(document.querySelector(`.it.hm[data-id="${id}"] .hx`), NodeFilter.SHOW_TEXT); let n, o = i; while ((n = w.nextNode()) && o >= n.length) o -= n.length; const r = document.createRange(); r.setStart(n, o); r.setEnd(n, o + 1); const b = r.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; }, id, i);
  const marks = id => J(pA, id => [...document.querySelectorAll(`.ans .it[data-id="${id}"] mark.hp`)].map(e => (e.classList.contains('g') ? 'g:' : 'y:') + e.textContent), id);
  const color = c => tap(pA, `.hlc [data-act=hlColor][data-c="${c}"]`), press = () => J(pA, () => document.querySelector('.hlc [aria-pressed=true]').textContent);
  const click = async (id, i) => { await pA.mouse.click(...await at(id, i)); await sleep(120); };
  assert(await press() === '노랑', '처음은 노랑');
  await click('0-a-0', 1); const a = await marks('0-a-0'); assert(a.length === 1 && a[0].startsWith('y:'), '노랑 ' + a);
  await color('g'); assert(await press() === '초록' && await J(pA, () => !!document.querySelector('.ans.hon.g')), '초록 고름');
  await click('0-a-0', 1); const b = await marks('0-a-0'); assert(b.length === 1 && b[0] === 'g' + a[0].slice(1), '색 바꾸기 ' + b);
  await click('0-a-1', 1); const g1 = await marks('0-a-1'); assert(g1.length === 1 && g1[0].startsWith('g:'), '초록 칠 ' + g1);
  // 초록 칠의 앞 두 글자만 노랑으로 문지르기: 나머지는 초록
  await color(''); const p = await at('0-a-1', 0), r = await at('0-a-1', 1), t1 = q.subs[0].answer[1].t, full = g1[0].slice(2);
  await pA.touchscreen.touchStart(...p); for (let i = 1; i <= 4; i++) await pA.touchscreen.touchMove(p[0] + (r[0] - p[0]) * i / 4, p[1]);
  const live = await J(pA, () => [CSS.highlights.has('hlnow'), CSS.highlights.has('hlnowg'), CSS.highlights.has('hloff')]); await pA.touchscreen.touchEnd(); await sleep(150);
  const part = await marks('0-a-1'), want = ['y:' + t1.slice(0, 2), ...(full.slice(2).trim() ? ['g:' + full.slice(2).trim()] : [])];
  assert(live.join() === 'true,false,false' && JSON.stringify(part) === JSON.stringify(want), '일부만 ' + JSON.stringify([live, part, want]));
  await pA.screenshot({path: OUT + '/e36-two-412.png'});
  await color('g'); await tap(pA, '.ans [data-act=hlDone]'); await tap(pA, '#bar [data-act=retry]'); await tap(pA, '#bar [data-act=rev]'); await pA.waitForSelector('.ans button.it mark.hp.g');
  const fin = await marks('0-a-0'); const bt = await J(pA, () => document.querySelectorAll('.ans button.it mark.hp').length); assert(bt === 1 + want.length, '다시 ' + bt + fin);
  await tap(pA, '.ans [data-act=hlPick]'); await pA.waitForSelector('.hlc'); assert(await press() === '초록', '색 기억');
  await pA.evaluate(() => document.querySelector('.ans').scrollIntoView({block: 'start'})); await sleep(150);
  await click('0-a-0', 1); assert(!(await marks('0-a-0')).length, '같은 색 톡 = 지움');
  await pA.evaluate(() => { document.documentElement.dataset.theme = 'dark'; }); await pA.screenshot({path: OUT + '/e36-dark-412.png'}); await pA.evaluate(() => { delete document.documentElement.dataset.theme; });
  await tap(pA, '.ans [data-act=hlDone]');
  return `${q.no}: ${a[0]} → ${b[0]}, ${g1[0]} → ${part.join(' + ')}`;
});

await step('콘솔 오류 없음', async () => { assert(!errs.length, errs.slice(0, 8).join(' | ')); return '오류 0'; });

await A.close(); await B.close(); srv.close();
const ok = R.filter(r => r.ok).length;
const md = ['# 1차 판 자동 시험 결과', '', `- 때: ${new Date().toLocaleString('ko-KR', {timeZone: 'Asia/Seoul'})} (한국 시간)`, `- 결과: ${ok}/${R.length} 통과`, '', '| 시험 | 결과 | 메모 |', '|---|---|---|',
  ...R.map(r => `| ${r.name} | ${r.ok ? '통과' : '실패'} | ${r.note.replace(/\|/g, '/').replace(/\n/g, ' ')} |`), '', '## 계산 예시', '', ...CALC.map(c => '- ' + c), ''].join('\n');
fs.writeFileSync(OUT + '/e2e-result.md', md);
console.log(`\n${ok}/${R.length} 통과`);
process.exit(ok === R.length ? 0 : 1);
