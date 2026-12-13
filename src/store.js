/* Firebase 로그인과 Firestore 저장(개발 규격 3장). 앱을 열 때는 읽기만 하고 쓰지 않는다. */
import {initializeApp} from 'firebase/app';
import {initializeAuth, browserLocalPersistence, indexedDBLocalPersistence, signInWithEmailAndPassword, signOut, onAuthStateChanged, connectAuthEmulator} from 'firebase/auth';
import {initializeFirestore, persistentLocalCache, persistentMultipleTabManager, connectFirestoreEmulator, doc, collection, onSnapshot,
  setDoc, deleteDoc, getDocsFromCache, getDocs, writeBatch, terminate, clearIndexedDbPersistence} from 'firebase/firestore';
import {CONFIG} from './config.js';
import {b64u, flatten} from './core.js';
import {now} from './clock.js';

export const EMU = ['localhost', '127.0.0.1'].includes(location.hostname);
const EMU_CONFIG = {apiKey: 'demo-key', authDomain: 'demo-jidosa2.firebaseapp.com', projectId: 'demo-jidosa2', appId: '1:1:web:1'};

/** 화면이 읽는 상태. 문서 칸은 개발 규격 5장 그대로(내 답안 marks만 Firestore용으로 바꿔 저장). */
export const st = {
  configured: !!(EMU || CONFIG), user: undefined, uid: null, email: '',
  recs: {}, notes: {}, ans: {}, settingsRaw: null, drill: null,
  ready: {rec: false, note: false, ans: false, app: false},
  server: {rec: false, note: false, ans: false, app: false},
  pend: {rec: 0, note: 0, ans: 0, app: 0, bank: 0},
  bankMeta: undefined, bankVer: '', qs: null, qmap: {}, bankState: 'wait', bankErr: '',
  online: navigator.onLine, lastErr: ''
};
let auth = null, db = null, unsub = [];
const subs = new Set();
export const on = fn => { subs.add(fn); return () => subs.delete(fn); };
const emit = kind => { for (const fn of subs) { try { fn(kind); } catch (e) { console.error(e); } } };

export function start() {
  if (!st.configured) { st.user = null; emit('auth'); return; }
  const app = initializeApp(EMU ? EMU_CONFIG : CONFIG);
  auth = initializeAuth(app, {persistence: [indexedDBLocalPersistence, browserLocalPersistence]});
  db = initializeFirestore(app, {localCache: persistentLocalCache({tabManager: persistentMultipleTabManager()}), ignoreUndefinedProperties: true});
  if (EMU) { connectAuthEmulator(auth, 'http://127.0.0.1:9099', {disableWarnings: true}); connectFirestoreEmulator(db, '127.0.0.1', 8080); }
  addEventListener('online', () => { st.online = true; emit('net'); if ((st.bankState === 'offline' || st.bankState === 'error') && st.bankMeta) loadBank(st.bankMeta); });
  addEventListener('offline', () => { st.online = false; emit('net'); });
  onAuthStateChanged(auth, u => {
    for (const f of unsub) f(); unsub = [];
    st.user = u || null; st.uid = u?.uid || null; st.email = u?.email || '';
    if (u) watch();
    emit('auth');
  });
}

export async function login(email, pw) {
  try { await signInWithEmailAndPassword(auth, email.trim(), pw); return ''; }
  catch (e) {
    const c = e?.code || '';
    if (/invalid-credential|wrong-password|user-not-found|invalid-login/.test(c)) return '이메일이나 비밀번호가 맞지 않아요.';
    if (/invalid-email/.test(c)) return '이메일 형식이 맞지 않아요.';
    if (/too-many-requests/.test(c)) return '시도가 많아 잠시 막혔어요. 조금 뒤에 다시 해 주세요.';
    if (/network/.test(c)) return '인터넷에 연결된 뒤 다시 해 주세요.';
    if (/user-disabled/.test(c)) return '쓸 수 없게 된 계정이에요.';
    return '로그인하지 못했어요(' + c + ').';
  }
}
/** 로그아웃하면 이 기기에 쌓인 기록 사본도 지운다. */
export async function logout() {
  try { await signOut(auth); } catch (e) {}
  try { await terminate(db); await clearIndexedDbPersistence(db); } catch (e) { console.warn(e); }
  try { sessionStorage.clear(); } catch (e) {}
  location.replace(location.pathname + '#today');
  location.reload();
}

/* ---------- 읽기 ---------- */
const P = (...a) => [db, 'users', st.uid, ...a];
const toLocal = (col, o) => col === 'ans' ? Object.assign({}, o, {list: (o.list || []).map(a => Object.assign({}, a, {marks: (a.marks || []).map(m => Array.isArray(m) ? m : [m.s, m.e, m.m])}))}) : o;
const toDb = (col, o) => col === 'ans' ? Object.assign({}, o, {list: (o.list || []).map(a => Object.assign({}, a, {marks: (a.marks || []).map(m => Array.isArray(m) ? {s: m[0], e: m[1], m: m[2]} : m)}))}) : o;

function watch() {
  for (const k of Object.keys(st.ready)) { st.ready[k] = false; st.server[k] = false; }
  st.recs = {}; st.notes = {}; st.ans = {}; st.settingsRaw = null; st.drill = null;
  st.bankMeta = undefined; st.bankVer = ''; st.qs = null; st.qmap = {}; st.bankState = 'wait';
  const map = {rec: 'recs', note: 'notes', ans: 'ans'};
  for (const col of ['rec', 'note', 'ans']) {
    unsub.push(onSnapshot(collection(...P(col)), {includeMetadataChanges: true}, snap => {
      const m = st[map[col]];
      for (const ch of snap.docChanges()) {
        const o = ch.doc.data(), k = o?.key;
        if (!k) continue;
        if (ch.type === 'removed') delete m[k]; else m[k] = toLocal(col, o);
      }
      countPend(col, snap);
      const first = !st.ready[col];
      st.ready[col] = true; if (!snap.metadata.fromCache) st.server[col] = true;
      emit(first ? 'ready' : col);
    }, err => { st.lastErr = err.code || String(err); emit('error'); }));
  }
  unsub.push(onSnapshot(collection(...P('app')), {includeMetadataChanges: true}, snap => {
    let s = null, d = null;
    for (const x of snap.docs) { if (x.id === 'settings') s = x.data(); if (x.id === 'drill') d = x.data(); }
    st.settingsRaw = s; st.drill = d;
    countPend('app', snap);
    const first = !st.ready.app;
    st.ready.app = true; if (!snap.metadata.fromCache) st.server.app = true;
    emit(first ? 'ready' : 'app');
  }, err => { st.lastErr = err.code || String(err); emit('error'); }));
  unsub.push(onSnapshot(doc(...P('bank', 'meta')), {includeMetadataChanges: true}, snap => {
    st.pend.bank = snap.metadata.hasPendingWrites ? 1 : 0;
    const m = snap.exists() ? snap.data() : null;
    if (!m && snap.metadata.fromCache && st.bankMeta === undefined) { emit('pend'); return; } // 서버 답을 기다림
    st.bankMeta = m;
    if (!m) { st.qs = null; st.bankVer = ''; st.bankState = 'none'; emit('bank'); return; }
    if (m.ver !== st.bankVer && st.bankState !== 'loading') loadBank(m);
    else emit('pend');
  }, err => { st.lastErr = err.code || String(err); st.bankState = 'error'; emit('bank'); }));
}
function countPend(col, snap) {
  let n = 0;
  for (const d of snap.docs) if (d.metadata.hasPendingWrites) n++;
  st.pend[col] = n || (snap.metadata.hasPendingWrites ? 1 : 0);
}
export const pending = () => Object.values(st.pend).reduce((a, b) => a + b, 0);
export const allReady = () => st.ready.rec && st.ready.note && st.ready.ans && st.ready.app;

async function loadBank(m) {
  st.bankState = 'loading'; emit('bank');
  const col = collection(...P('bank'));
  const pick = snap => snap.docs.map(d => d.data()).filter(d => d && d.ver === m.ver && d.n && typeof d.json === 'string');
  try {
    let docs = [];
    try { docs = pick(await getDocsFromCache(col)); } catch (e) {}
    if (docs.length < m.chapters) docs = pick(await getDocs(col));
    if (docs.length < m.chapters) throw new Error('장 ' + docs.length + '/' + m.chapters + '개만 받음');
    docs.sort((a, b) => a.n - b.n);
    const bank = {chapters: docs.map(d => ({part: d.part, gong: d.gong, title: d.title, desc: d.desc, questions: JSON.parse(d.json)}))};
    st.qs = flatten(bank); st.qmap = {};
    for (const q of st.qs) st.qmap[q.key] = q;
    st.bankVer = m.ver; st.bankState = 'ready'; st.bankErr = '';
  } catch (e) {
    st.bankState = st.online ? 'error' : 'offline'; st.bankErr = String(e?.message || e);
  }
  emit('bank');
  if (st.bankMeta && st.bankMeta.ver !== st.bankVer && st.bankState === 'ready') loadBank(st.bankMeta);
}

/* ---------- 쓰기 ---------- */
// Firestore가 기기 안에 쓰기 줄을 두고(오프라인이면 연결된 뒤 올림) 같은 문서의 쓰기 순서를 지킨다.
// 그래서 앱은 바로 넘기기만 한다. 실패(규칙 거절 등)는 화면에 한 줄로 알린다.
const fail = (what) => e => { console.warn('쓰기 실패', what, e?.code || e); st.lastErr = (e?.code || 'error') + ' · ' + what; emit('error'); };
export function putDoc(col, key, o) {
  if (!st.uid || !allReady()) return Promise.resolve(false);
  const m = col === 'rec' ? st.recs : col === 'note' ? st.notes : st.ans;
  m[key] = o;
  return setDoc(doc(...P(col, b64u(key))), toDb(col, o)).then(() => true, fail(col));
}
/** 여러 문서를 400개씩 묶어 한 번에 쓴다(밀린 복습 나누기처럼 한꺼번에 바꿀 때). list: [[key, o], ...] */
export function putDocs(col, list) {
  if (!st.uid || !allReady()) return Promise.resolve(false);
  const m = col === 'rec' ? st.recs : col === 'note' ? st.notes : st.ans, waits = [];
  for (let i = 0; i < list.length; i += 400) {
    const b = writeBatch(db);
    for (const [key, o] of list.slice(i, i + 400)) { m[key] = o; b.set(doc(...P(col, b64u(key))), toDb(col, o)); }
    waits.push(b.commit().then(() => true, e => { fail(col)(e); return false; }));
  }
  return Promise.all(waits).then(a => a.every(Boolean));
}
export function delDoc(col, key) {
  if (!st.uid || !allReady()) return Promise.resolve(false);
  const m = col === 'rec' ? st.recs : col === 'note' ? st.notes : st.ans;
  delete m[key];
  return deleteDoc(doc(...P(col, b64u(key)))).then(() => true, fail(col));
}
export function putApp(id, o) {
  if (!st.uid || !allReady()) return Promise.resolve(false);
  if (id === 'settings') st.settingsRaw = o; else st.drill = o;
  return setDoc(doc(...P('app', id)), o).then(() => true, fail(id));
}
export function delApp(id) {
  if (!st.uid || !allReady()) return Promise.resolve(false);
  if (id === 'drill') st.drill = null;
  return deleteDoc(doc(...P('app', id))).then(() => true, fail(id));
}

/* ---------- 문항 불러오기(3-3장) ---------- */
async function sha12(text) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 12);
}
/** basic.json 글을 장마다 bank/chNN 문서로 나눠 쓴다. 문항은 JSON 글로 담는다(Firestore는 배열 안 배열을 못 담음). */
export async function importBank(text, name) {
  let j;
  try { j = JSON.parse(text); } catch (e) { throw new Error('JSON 형식이 아니에요.'); }
  if (!Array.isArray(j?.chapters) || !j.chapters.length) throw new Error('chapters가 없어요. basic.json이 맞는지 확인해 주세요.');
  let n = 0;
  for (const c of j.chapters) {
    if (!Array.isArray(c.questions)) throw new Error('장 안에 questions가 없어요.');
    for (const q of c.questions) { if (!q?.no || !Array.isArray(q.subs) || !q.subs.length) throw new Error('문항 칸이 빠졌어요: ' + (q?.no || '?')); n++; }
  }
  const ver = await sha12(text), at = now();
  const batch = writeBatch(db);
  j.chapters.forEach((c, i) => {
    const d = {ver, n: i + 1, part: c.part || '', gong: c.gong || '', title: c.title || '', desc: c.desc || '', json: JSON.stringify(c.questions), at};
    if (new TextEncoder().encode(JSON.stringify(d)).length > 1000000) throw new Error((i + 1) + '장이 1MB를 넘어요.');
    batch.set(doc(...P('bank', 'ch' + String(i + 1).padStart(2, '0'))), d);
  });
  batch.set(doc(...P('bank', 'meta')), {ver, at, chapters: j.chapters.length, questions: n, name: String(name || '').slice(0, 120)});
  const p = batch.commit().then(() => true, e => { fail('bank')(e); return false; }); // 오프라인이면 연결된 뒤에 끝난다
  return {ver, chapters: j.chapters.length, questions: n, done: p};
}

/* ---------- 백업과 복원(3-5장) ---------- */
export function backupObj(appVer) {
  const strip = o => { const x = Object.assign({}, o); delete x.aiKey; return x; };
  const conv = (col, m) => { const out = {}; for (const [k, v] of Object.entries(m)) out[b64u(k)] = toDb(col, v); return out; };
  const d = new Date(now());
  return {app_version: appVer, created_at: d.toString(), created_ms: d.getTime(), kind: 'jidosa2-cards-backup',
    rec: conv('rec', st.recs), note: conv('note', st.notes), ans: conv('ans', st.ans),
    app: Object.assign({}, st.settingsRaw ? {settings: strip(st.settingsRaw)} : {}, st.drill ? {drill: st.drill} : {})};
}
export function summarize(recMap, noteMap) {
  let last = '', latestAt = 0;
  for (const r of Object.values(recMap || {})) { for (const h of r.hist || []) if (h.d > last) last = h.d; if (r.at > latestAt) latestAt = r.at; }
  for (const n of Object.values(noteMap || {})) if (n.at > latestAt) latestAt = n.at;
  return {rec: Object.values(recMap || {}).filter(r => r.reps).length, note: Object.keys(noteMap || {}).length, last, latestAt};
}
export function parseBackup(text) {
  let j;
  try { j = JSON.parse(text); } catch (e) { throw new Error('JSON 형식이 아니에요.'); }
  if (j?.kind !== 'jidosa2-cards-backup' || typeof j.rec !== 'object') throw new Error('이 앱의 백업 파일이 아니에요.');
  return j;
}
/**
 * 백업 내용으로 같은 문서를 덮어쓴다. 문서 id는 key에서 다시 만든다.
 * 시각(at)은 지금으로 올리되, 이 기기에 있는 같은 문서가 더 늦으면 그보다 1 늦게 쓴다(늦은 쪽이 남는 규칙에 막히지 않게).
 */
export async function restore(j) {
  const t = now(), ops = [], loc = {rec: st.recs, note: st.notes, ans: st.ans};
  const atOf = old => Math.max(t, (old?.at || 0) + 1);
  for (const col of ['rec', 'note', 'ans']) for (const o of Object.values(j[col] || {})) if (o?.key) ops.push([doc(...P(col, b64u(String(o.key)))), Object.assign({}, o, {at: atOf(loc[col][o.key])})]);
  if (j.app?.settings) ops.push([doc(...P('app', 'settings')), Object.assign({}, j.app.settings, {aiKey: st.settingsRaw?.aiKey || '', at: atOf(st.settingsRaw)})]);
  if (j.app?.drill) ops.push([doc(...P('app', 'drill')), Object.assign({}, j.app.drill, {at: atOf(st.drill)})]);
  const waits = [];
  for (let i = 0; i < ops.length; i += 400) {
    const b = writeBatch(db);
    for (const [ref, o] of ops.slice(i, i + 400)) b.set(ref, o);
    waits.push(b.commit().then(() => true, e => { fail('restore')(e); return false; }));
  }
  return {count: ops.length, done: Promise.all(waits).then(a => a.every(Boolean))};
}
