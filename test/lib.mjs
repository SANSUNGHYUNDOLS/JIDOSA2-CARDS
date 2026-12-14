// 자동 시험 도구: 배포본(docs/) 웹 서버, Firebase 에뮬레이터 정리·계정 만들기, 가상 기기(브라우저 프로필).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

export const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
export const BASIC = process.env.BASIC || ROOT + '/test/out/basic.json';
export const PROJECT = 'demo-jidosa2';
const FS = 'http://127.0.0.1:8080', AU = 'http://127.0.0.1:9099';
const MIME = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json'};

export function serve(port = 5173) {
  const dir = path.join(ROOT, 'docs');
  const srv = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const f = path.join(dir, p);
    if (!f.startsWith(dir) || !fs.existsSync(f)) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, {'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache'});
    fs.createReadStream(f).pipe(res);
  });
  return new Promise(ok => srv.listen(port, '127.0.0.1', () => ok(srv)));
}
export async function resetEmu() {
  await fetch(`${FS}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, {method: 'DELETE'});
  await fetch(`${AU}/emulator/v1/projects/${PROJECT}/accounts`, {method: 'DELETE'});
}
export async function makeUser(email, password) {
  const r = await fetch(`${AU}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({email, password, returnSecureToken: true})});
  const j = await r.json(); if (!j.localId) throw new Error('계정 만들기 실패 ' + JSON.stringify(j));
  return j.localId;
}
/** 관리자 권한으로 문서 목록 읽기(에뮬레이터 owner). */
export async function listDocs(uid, col) {
  const out = []; let tok = '';
  do {
    const r = await fetch(`${FS}/v1/projects/${PROJECT}/databases/(default)/documents/users/${uid}/${col}?pageSize=300${tok ? '&pageToken=' + tok : ''}`, {headers: {Authorization: 'Bearer owner'}});
    const j = await r.json(); for (const d of j.documents || []) out.push(d); tok = j.nextPageToken || '';
  } while (tok);
  return out;
}
/** Firestore REST 값 → JS 값 */
export function val(v) {
  if (!v) return v;
  if ('stringValue' in v) return v.stringValue; if ('integerValue' in v) return Number(v.integerValue); if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue; if ('nullValue' in v) return null; if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(val);
  if ('mapValue' in v) { const o = {}; for (const [k, x] of Object.entries(v.mapValue.fields || {})) o[k] = val(x); return o; }
  return v;
}
export const docObj = d => { const o = {}; for (const [k, x] of Object.entries(d.fields || {})) o[k] = val(x); return o; };
export async function device(name, opts = {}) {
  const dir = path.join(ROOT, 'test/out/profile-' + name);
  if (!opts.keep) fs.rmSync(dir, {recursive: true, force: true});
  const browser = await puppeteer.launch({executablePath: '/usr/bin/google-chrome', headless: 'new', userDataDir: dir,
    env: Object.assign({}, process.env, {TZ: 'Asia/Seoul'}), args: ['--no-sandbox', '--no-proxy-server', '--disable-features=Translate', '--lang=ko-KR'], defaultViewport: {width: opts.width || 412, height: opts.height || 900}});
  return browser;
}
/** 시험 시계는 실제 시각과 상관없이 한국 시간 오늘 09:00에서 시작한다(밤에 돌리면 시계를 몇 시간 앞당기는 시험 중에 하루가 바뀌어
 *  날짜 시험이 깨지던 문제, 2026-12-14). 모든 가상 기기가 같은 시계를 쓴다. */
const DAY = 86400000, KST = 9 * 3600000, T0 = Date.now();
export const CLOCK_BASE = Math.floor((T0 + KST) / DAY) * DAY - KST + 9 * 3600000 - T0;
export async function newPage(browser, errs, tag) {
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(base => { window.CLAUDE_STUB_NOW = () => Date.now() + base + Number(localStorage.getItem('jd.testOffset') || 0); }, CLOCK_BASE);
  page.on('console', m => { if (m.type() === 'error' && !/favicon|ERR_INTERNET_DISCONNECTED|net::ERR|Could not reach Cloud Firestore|WebChannelConnection|Failed to load resource/.test(m.text())) errs.push(`[${tag}] ` + m.text()); });
  page.on('pageerror', e => errs.push(`[${tag}] pageerror ` + e.message));
  return page;
}
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export async function waitFor(page, fn, arg, ms = 15000) { return page.waitForFunction(fn, {timeout: ms, polling: 100}, arg); }
export const text = (page, sel) => page.$eval(sel, e => e.textContent).catch(() => '');
