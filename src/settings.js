/* 설정: 계정, 문항 불러오기, 시험·하루, 화면, AI 채점, 백업·복원, 판. 복습 간격은 카드에서 고른다(2026-12-13). */
import * as C from './core.js';
import {st, putApp, importBank, backupObj, backupPics, picCount, summarize, parseBackup, restore, logout, allReady, pending} from './store.js';
import {S, ACT, CHG, esc, app, bar, showTabs, openSheet, closeSheet, ask, toast, pref, $} from './ui.js';
import {now} from './clock.js';

export const VER = typeof __VER__ !== 'undefined' ? __VER__ : 'v-dev';

/** 설정 저장. 아직 기록을 받는 중이면 저장하지 않고 false. */
function saveSet(patch) {
  if (!allReady()) { toast('기록을 아직 받는 중이에요. 잠시 뒤 다시 해 주세요.'); return false; }
  const raw = Object.assign({}, st.settingsRaw || {}, patch, {at: now()});
  S.set = C.normSettings(raw);
  putApp('settings', raw);
  return true;
}
const fr = (label, sub, input) => `<div class="fr"><span>${label}${sub ? '<small>' + sub + '</small>' : ''}</span>${input}</div>`;
const numIn = (k, v, min, max, step) => `<input type="number" data-chg="set" data-k="${k}" min="${min}" max="${max}" step="${step || 1}" value="${esc(v)}" aria-label="${k}">`;

export function renderSettings() {
  S.view = 'settings'; showTabs(''); bar().hidden = true;
  const s = S.set, raw = st.settingsRaw || {}, m = st.bankMeta, fs = Number(document.documentElement.dataset.fs || 0), th = pref.get('theme', 'auto');
  const lb = s.lastBackupAt ? new Date(s.lastBackupAt).toLocaleString('ko-KR') : '없음';
  app().innerHTML = `<header class="band top"><div class="wrap"><button class="ghost" data-act="go" data-to="today">← 오늘</button><h1>설정</h1></div></header><main class="wrap">
  <section class="setg"><h2>계정</h2>${fr('로그인', esc(st.email), '<button class="sec sm" data-act="logout">로그아웃</button>')}<p class="note">로그아웃하면 이 기기에 저장된 기록 사본도 지워요(Firebase의 기록은 그대로).</p></section>
  <section class="setg" id="bank"><h2>문항</h2>${m ? `<p>지금 판: ${esc(m.name || '이름 없음')} · ${esc(m.questions)}문항 · ${esc(m.chapters)}장 · 지도 ${m.skel ? '있음' : '없음'} · 조문 원문 ${m.lko ? '있음' : '없음'}<br><small class="note">판 ${esc(m.ver)} · ${new Date(m.at).toLocaleString('ko-KR')}</small></p>` : '<p>아직 문항을 불러오지 않았어요.</p>'}
    <p class="note">basic.json(또는 같은 내용의 .txt)을 고르면 장마다 나눠 저장하고 다른 기기에도 저절로 들어가요. 개정판도 같은 방법으로 다시 불러와요. 기록은 번호로 이어져요.</p>
    <input type="file" id="bankf" data-chg="bankf" accept=".json,.txt,application/json,text/plain" hidden><button class="pri" data-act="bankPick">문항 파일 불러오기</button><p class="note" id="bankmsg"></p></section>
  <section class="setg"><h2>시험과 하루</h2>
    ${fr('시험일', '공고가 나면 고쳐 주세요', `<input type="date" data-chg="set" data-k="examDate" value="${esc(s.examDate)}" aria-label="시험일">`)}
    ${fr('하루 새 문항 수', '', numIn('newPerDay', s.newPerDay, 0, 100))}
    ${fr('하루가 바뀌는 시각(시)', '밤 12시를 넘겨 공부해도 그날로 셈', numIn('dayStart', s.dayStart, 0, 23))}
    ${fr('앞당겨 낼 시간(분)', '이 안에 돌아올 문항은 기다리지 않고 냄', numIn('aheadMin', s.aheadMin, 0, 60))}
    ${fr('빈칸 문항', '자동: 빈칸을 다 맞힌 날 다음 회독부터 지문 없이 문장으로. 카드에서 그때그때 바꿀 수 있어요', `<div class="seg s3" style="margin:0">${[['auto', '자동'], ['blank', '항상 빈칸'], ['sen', '항상 문장']].map(([k, t]) => `<button data-act="blankMode" data-v="${k}" class="${s.blankMode === k ? 'on' : ''}" aria-pressed="${s.blankMode === k}">${t}</button>`).join('')}</div>`).replace('class="fr"', 'class="fr w"')}</section>
  <section class="setg"><h2>화면(이 기기)</h2>
    ${fr('글자 크기', '', `<div class="seg s3" style="margin:0">${['작게', '보통', '크게'].map((t, i) => `<button data-act="fsSet" data-v="${i}" class="${fs === i ? 'on' : ''}">${t}</button>`).join('')}</div>`).replace('class="fr"', 'class="fr w"')}
    ${fr('밝기', '', `<div class="seg s3" style="margin:0">${[['auto', '기기 따름'], ['light', '밝게'], ['dark', '어둡게']].map(([k, t]) => `<button data-act="theme" data-v="${k}" class="${th === k ? 'on' : ''}">${t}</button>`).join('')}</div>`).replace('class="fr"', 'class="fr w"')}
    ${fr('풀이 방식', '독서실 탭은 타이핑이나 손글씨(S펜)로', `<div class="seg s3" style="margin:0">${[['recall', '떠올리기'], ['hand', '손글씨'], ['type', '타이핑']].map(([k, t]) => `<button data-act="solve" data-v="${k}" class="${S.solve === k ? 'on' : ''}">${t}</button>`).join('')}</div>`).replace('class="fr"', 'class="fr w"')}</section>
  <section class="setg"><h2>AI 채점(선택)</h2><p class="note">본인 Gemini API 키(aistudio.google.com/apikey)를 넣으면 카드의 '쓰기'에 AI 채점 단추가 생겨요. 키는 본인 Firebase 설정 문서에만 저장하고 백업 파일에는 넣지 않아요. 무료 등급으로 보낸 답안은 구글 서비스 개선에 쓰일 수 있어요.</p>
    <label class="note" for="aikey">API 키</label><div class="row"><input type="password" id="aikey" data-chg="aiKey" value="${esc(s.aiKey)}" autocomplete="off" style="flex:1"><button class="sec sm" data-act="aiShow">보기</button></div>
    <label class="note" for="aimodel">모델 이름</label><input type="text" id="aimodel" data-chg="set" data-k="aiModel" value="${esc(s.aiModel)}" autocomplete="off">
    <label class="note" for="aifb">한도를 넘으면 쓸 모델(빈칸이면 넘어가지 않음)</label><input type="text" id="aifb" data-chg="set" data-k="aiFallback" value="${esc(s.aiFallback)}" autocomplete="off">
    <p class="note">무료 한도는 모델마다 따로예요. 기본 모델의 하루 한도를 다 쓰면 같은 키로 이 모델이 채점해요. 하루 한도는 오후 5시(3~11월은 4시)에 다시 채워져요.</p>
    <p class="note">${s.aiKey ? '키가 있어요.' : '키가 없어요. AI 채점 단추는 보이지 않아요.'} ${s.aiKey ? '<button class="lnk" data-act="aiDel">키 지우기</button>' : ''}</p></section>
  <section class="setg"><h2>백업과 복원</h2><p class="note">문항 원문을 뺀 기록·메모·답안·설정을 JSON 파일 하나로 내려받아요. 마지막 백업: ${esc(lb)}</p>
    <button class="pri" data-act="backup">백업 파일 내려받기</button>
    <p class="note" style="margin-top:14px">복원은 백업 파일을 고르거나 내용을 붙여 넣어요. 확인 창에서 지금 기록과 견줘 본 뒤 덮어써요.</p>
    <input type="file" id="restf" data-chg="restf" accept=".json,application/json,text/plain" hidden><div class="row"><button class="sec" data-act="restPick">백업 파일 고르기</button><button class="sec" data-act="restPasteOpen">붙여 넣기</button></div></section>
  <p class="ver">판 ${esc(VER)} · <button class="lnk" data-act="checkUpd">새 판 확인</button></p></main>`;
}

CHG.set = el => {
  const k = el.dataset.k, v = el.type === 'number' ? Number(el.value) : el.value;
  if (el.type === 'number' && !Number.isFinite(v)) return;
  let ok = false;
  if (k === 'examDate') { if (/^\d{4}-\d{2}-\d{2}$/.test(v)) ok = saveSet({examDate: v}); }
  else ok = saveSet({[k]: v});
  if (ok) toast('저장했어요.', 1500);
};
CHG.aiKey = el => { if (!saveSet({aiKey: el.value.trim()})) return; toast(el.value.trim() ? 'API 키를 저장했어요.' : 'API 키를 지웠어요.', 2000); renderSettings(); };
ACT.aiShow = () => { const i = $('#aikey'); if (i) i.type = i.type === 'password' ? 'text' : 'password'; };
ACT.blankMode = b => { if (!saveSet({blankMode: b.dataset.v})) return; toast({auto: '빈칸을 다 맞힌 문항은 다음 회독부터 문장으로 나와요.', blank: '빈칸 문항은 늘 빈칸으로 나와요.', sen: '빈칸 문항은 늘 문장으로 나와요.'}[b.dataset.v] || '바꿨어요.', 2500); renderSettings(); };
ACT.aiDel = () => ask('API 키 지우기', '<p>Gemini API 키를 지울까요? AI 채점 단추가 사라져요.</p>', '지우기', () => { saveSet({aiKey: ''}); renderSettings(); });
ACT.fsSet = b => { document.documentElement.dataset.fs = b.dataset.v; pref.set('fs', +b.dataset.v); renderSettings(); };
ACT.theme = b => { const v = b.dataset.v; pref.set('theme', v); if (v === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = v; renderSettings(); };
ACT.logout = () => { const n = pending();
  ask('로그아웃', '<p>로그아웃하고 이 기기의 기록 사본을 지울까요? Firebase에 올라간 기록은 남아요.</p>' + (n ? `<p style="color:var(--x);font-weight:700">아직 올리지 못한 기록이 ${n}개 있어요. 지금 로그아웃하면 사라져요. 인터넷에 연결해 다 올라간 뒤에 로그아웃해 주세요.</p>` : ''), '로그아웃', () => logout(), true); };

/* 문항 불러오기 */
ACT.bankPick = () => { const i = $('#bankf'); i.value = ''; i.click(); };
CHG.bankf = async el => {
  const f = el.files?.[0]; if (!f) return;
  const msg = $('#bankmsg');
  // 지금 문항·기록을 받는 중이면 기다린다: 띄어쓰기만 바뀐 문항의 기록·메모를 옮기려면 둘 다 있어야 함(2026-12-18)
  if (['wait', 'loading'].includes(st.bankState) || (st.bankMeta && !allReady())) { if (msg) msg.textContent = '지금 문항과 기록을 받는 중이에요. 잠시 뒤 다시 불러와 주세요.'; return; }
  if (msg) msg.textContent = '읽는 중…';
  try {
    const r = await importBank(await f.text(), f.name);
    if (msg) msg.textContent = r.questions + '문항(' + r.chapters + '장)' + (r.skel || r.lko ? '과 ' + [r.skel ? '지도' : '', r.lko ? '조문 원문' : ''].filter(Boolean).join('·') : '') + (r.lko ? '을' : '를') + ' 저장했어요.' + (r.spaced ? ' 띄어쓰기만 바뀐 ' + r.spaced + '문항은 기록과 메모를 그대로 이어요.' : '') + ' 인터넷에 연결되어 있으면 곧 다른 기기에도 들어가요.';
    r.done.then(ok => { if (!ok) { const m2 = $('#bankmsg'); if (m2) m2.textContent = '문항 파일을 올리지 못했어요. 인터넷 연결을 확인하고 다시 불러와 주세요.'; } });
    toast('문항 ' + r.questions + '개를 불러왔어요.' + (r.spaced ? ' 띄어쓰기만 바뀐 ' + r.spaced + '문항은 기록과 메모를 그대로 이어요.' : ''), r.spaced ? 6000 : 3500);
  } catch (e) { if (msg) msg.textContent = '불러오지 못했어요: ' + (e?.message || e); }
};

/* 백업(3-5장) */
ACT.backup = async b => {
  if (b) b.disabled = true;
  let pics = {}, miss = 0;
  try { ({pics, miss} = await backupPics()); } catch (e) { console.warn(e); }
  if (b) b.disabled = false;
  const o = backupObj(VER), d = new Date(now()), p = n => String(n).padStart(2, '0'), np = Object.keys(pics).length;
  if (np) o.pic = pics;
  const name = 'jidosa2_backup_' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + p(d.getHours()) + p(d.getMinutes()) + '.json';
  const url = URL.createObjectURL(new Blob([JSON.stringify(o)], {type: 'application/json'}));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  openSheet('bk', `<h2>파일이 저장됐나요?</h2><p>${esc(name)}</p>${np ? `<p class="hint2">메모 그림 ${np}장도 들어 있어요.</p>` : ''}${miss ? `<div class="box warn"><p>그림 ${miss}장은 이 기기에 없고 인터넷에서도 받지 못해 빠졌어요. 연결된 뒤 다시 백업해 주세요.</p></div>` : ''}<p class="hint2">내려받기 폴더에 저장됐으면 '예'를 눌러 주세요. 마지막 백업 시각을 기록해요.</p>
    <div class="row" style="margin-top:16px"><button class="sec" data-act="sheetClose" style="flex:1">아니요</button><button class="pri" data-act="bkYes" style="flex:1">예</button></div>`);
};
ACT.bkYes = () => { if (!saveSet({lastBackupAt: now()})) return; closeSheet(); toast('백업 시각을 적었어요.'); renderSettings(); };

/* 복원 */
let restJ = null;
function restAsk(text) {
  try { restJ = parseBackup(text); } catch (e) { toast(e.message || '백업 파일을 읽지 못했어요.'); return; }
  const cur = summarize(st.recs, st.notes), bak = summarize(restJ.rec, restJ.note);
  const old = cur.latestAt && restJ.created_ms < cur.latestAt;
  const row = (l, a, b) => `<span>${l}</span><span>${esc(a)}</span><span>${esc(b)}</span>`;
  openSheet('rest', `<h2>백업으로 복원할까요?</h2><div class="cmp"><b></b><b>지금</b><b>백업</b>${row('기록', cur.rec + '개', bak.rec + '개')}${row('메모', cur.note + '개', bak.note + '개')}${picCount(st.notes) || Object.keys(restJ.pic || {}).length ? row('그림', picCount(st.notes) + '장', Object.keys(restJ.pic || {}).length + '장') : ''}${row('마지막 공부', cur.last || '없음', bak.last || '없음')}${row('만든 때', '', new Date(restJ.created_ms).toLocaleString('ko-KR'))}</div>
    ${old ? '<div class="box warn"><p><b>백업이 지금 기록보다 오래됐어요.</b> 복원하면 백업 뒤에 한 공부가 백업 때 상태로 돌아가요.</p></div>' : ''}
    <p class="hint2">같은 문서를 백업 내용으로 덮어써요. 백업에 없는 문서는 그대로 둬요. API 키는 지금 것을 그대로 써요.</p>
    <div class="row" style="margin-top:16px"><button class="sec" data-act="sheetClose" style="flex:1">취소</button><button class="pri" data-act="restGo" style="flex:1${old ? ';background:var(--x)' : ''}">복원</button></div>`);
}
ACT.restPick = () => { const i = $('#restf'); i.value = ''; i.click(); };
CHG.restf = async el => { const f = el.files?.[0]; if (f) restAsk(await f.text()); };
ACT.restPasteOpen = () => openSheet('paste', `<h2>백업 내용 붙여 넣기</h2><textarea id="restta" rows="8" placeholder="백업 파일 내용을 붙여 넣으세요"></textarea>
  <div class="row" style="margin-top:12px"><button class="sec" data-act="sheetClose" style="flex:1">취소</button><button class="pri" data-act="restPaste" style="flex:1">다음</button></div>`);
ACT.restPaste = () => { const t = $('#restta')?.value || ''; closeSheet(); restAsk(t); };
ACT.restGo = async () => { const j = restJ; restJ = null; closeSheet(); if (!j) return; const r = await restore(j); toast(r.count + '개 문서를 복원했어요.');
  r.done.then(ok => { if (!ok) toast('복원하며 저장하지 못한 문서가 있어요. 인터넷 연결을 확인하고 다시 복원해 주세요.', 6000); }); };
