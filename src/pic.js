/* 내 메모의 그림: 고른 그림을 줄이고(긴 변 2000px 안, 700KB 아래 webp), 작게 보이고, 누르면 크게 본다. */
import {fitSize} from './core.js';
import {picSrc} from './store.js';

export const PIC_MAX = 2000, PIC_LIMIT = 700 * 1024, PICS_PER_NOTE = 12;
const toBlob = (cv, type, q) => new Promise(r => cv.toBlob(r, type, q));

async function decode(file) {
  try { return await createImageBitmap(file); } catch (e) {}
  try { return await createImageBitmap(file, {resizeWidth: 2400, resizeQuality: 'high'}); } catch (e) {} // 아주 큰 사진
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(file), im = new Image();
    im.onload = () => { res(im); setTimeout(() => URL.revokeObjectURL(u), 5000); };
    im.onerror = () => { URL.revokeObjectURL(u); rej(new Error('decode')); };
    im.src = u;
  });
}

/** 그림 파일을 줄여 {blob, w, h, mime}. 글씨가 읽히게 긴 변 2000px부터, 700KB를 넘으면 화질을 낮추고 그래도 크면 크기를 줄인다. */
export async function shrink(file) {
  if (file.type && !/^image\//.test(file.type)) throw new Error('그림 파일만 넣을 수 있어요.');
  let src;
  try { src = await decode(file); }
  catch (e) { throw new Error(/hei[cf]/i.test(file.type + ' ' + file.name) ? 'HEIC 사진은 열 수 없어요. 캡처하거나 JPG로 바꿔 넣어 주세요.' : '그림을 열지 못했어요.'); }
  const W = src.width || src.naturalWidth, H = src.height || src.naturalHeight;
  if (!W || !H) throw new Error('그림을 열지 못했어요.');
  let max = PIC_MAX, q = 0.82;
  try {
    for (let i = 0; i < 12; i++) {
      const {w, h} = fitSize(W, H, max);
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      const g = cv.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, w, h);
      let b = await toBlob(cv, 'image/webp', q);
      if (!b || b.type !== 'image/webp') b = await toBlob(cv, 'image/jpeg', q);
      cv.width = cv.height = 0;
      if (b && b.size <= PIC_LIMIT) return {blob: b, w, h, mime: b.type};
      if (q > 0.6) q = Math.round((q - 0.1) * 100) / 100; else { max = Math.round(max * 0.8); q = 0.8; }
    }
  } finally { src.close?.(); }
  throw new Error('그림을 충분히 줄이지 못했어요.');
}

/** root 안의 <img data-pic="id">를 채운다. local: 아직 올리지 않은 그림 Map(id → {url}). */
export function fillPics(root, local) {
  if (!root) return;
  for (const im of root.querySelectorAll('img[data-pic]')) {
    if (im.getAttribute('src')) continue;
    const id = im.dataset.pic, u = local?.get?.(id)?.url;
    if (u) { im.src = u; continue; }
    picSrc(id).then(url => { if (url) im.src = url; else im.closest('.pic')?.classList.add('miss'); });
  }
}

/* ---------- 크게 보기: 화면 가득, 누르거나 '확대'로 원래 크기, 여러 장이면 ‹ ›. 뒤로 가기·Esc로 닫음 ---------- */
let pv = null;
export const viewerOpen = () => !!pv;
export function openViewer(ids, i, local) {
  closeViewer(true);
  if (!ids?.length) return;
  const el = document.createElement('div');
  el.id = 'pv'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', '그림 크게 보기');
  el.innerHTML = '<div class="pvbar"><span class="pvn"></span><button type="button" data-pv="zoom">확대</button><button type="button" data-pv="close" aria-label="닫기">✕</button></div><div class="pvbox"><img alt="내 그림"></div>'
    + (ids.length > 1 ? '<button type="button" class="pvp" data-pv="prev" aria-label="앞 그림">‹</button><button type="button" class="pvq" data-pv="next" aria-label="다음 그림">›</button>' : '');
  document.body.appendChild(el);
  pv = {ids, i: Math.min(Math.max(0, i || 0), ids.length - 1), el, local, z: false, pushed: false};
  el.addEventListener('click', e => {
    e.stopPropagation();
    const b = e.target.closest('[data-pv]');
    if (b) act(b.dataset.pv); else if (e.target.tagName === 'IMG') act('zoom');
  });
  try { history.pushState({pv: 1}, ''); pv.pushed = true; } catch (e) {}
  show();
  el.querySelector('[data-pv=close]').focus();
}
function show() {
  const {ids, i, el, local} = pv, im = el.querySelector('img'), id = ids[i];
  el.querySelector('.pvn').textContent = ids.length > 1 ? (i + 1) + ' / ' + ids.length : '';
  zoom(false);
  im.removeAttribute('src');
  const u = local?.get?.(id)?.url;
  if (u) im.src = u; else picSrc(id).then(url => { if (pv && pv.ids[pv.i] === id && url) im.src = url; });
}
function zoom(on) {
  const el = pv.el, im = el.querySelector('img'), box = el.querySelector('.pvbox');
  pv.z = on; el.classList.toggle('z', on);
  el.querySelector('[data-pv=zoom]').textContent = on ? '맞춤' : '확대';
  if (!on) { im.style.width = ''; return; }
  const fit = im.getBoundingClientRect().width || box.clientWidth;
  im.style.width = Math.round(Math.max(im.naturalWidth || 0, fit * 2.5)) + 'px';
  requestAnimationFrame(() => { box.scrollLeft = (box.scrollWidth - box.clientWidth) / 2; box.scrollTop = (box.scrollHeight - box.clientHeight) / 2; });
}
function act(a) {
  if (!pv) return;
  if (a === 'close') closeViewer();
  else if (a === 'zoom') zoom(!pv.z);
  else if (a === 'prev' || a === 'next') { pv.i = (pv.i + (a === 'next' ? 1 : -1) + pv.ids.length) % pv.ids.length; show(); }
}
/** silent: 뒤로 가기로 닫힐 때처럼 기록을 되돌리지 않는다. */
export function closeViewer(silent) {
  if (!pv) return;
  const p = pv; pv = null; p.el.remove();
  if (p.pushed && !silent && history.state?.pv) history.back();
}
addEventListener('popstate', () => { if (pv) closeViewer(true); });
addEventListener('hashchange', () => { if (pv) closeViewer(true); });
document.addEventListener('keydown', e => {
  if (!pv) return;
  const k = {Escape: 'close', ArrowRight: 'next', ArrowLeft: 'prev'}[e.key];
  if (!k) return;
  e.preventDefault(); e.stopImmediatePropagation(); act(k);
}, true);
