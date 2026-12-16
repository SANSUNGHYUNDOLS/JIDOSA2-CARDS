// 배포본 만들기: src/ → docs/ (app.js = 코드 + Firebase SDK 한 파일, app.css, sw.js, manifest, 아이콘)
// 판 이름은 vYYYYMMDDHHMM(한국 시간, 만든 시각). 환경 변수 VER로 정할 수 있다.
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // 윈도우 경로도 맞게
const src = path.join(root, 'src'), out = path.join(root, 'docs');
const kst = new Date(Date.now() + 9 * 3600e3), p = n => String(n).padStart(2, '0');
const VER = process.env.VER || 'v' + kst.getUTCFullYear() + p(kst.getUTCMonth() + 1) + p(kst.getUTCDate()) + p(kst.getUTCHours()) + p(kst.getUTCMinutes());

fs.rmSync(out, {recursive: true, force: true});
fs.mkdirSync(out, {recursive: true});
await esbuild.build({entryPoints: [path.join(src, 'main.js')], bundle: true, format: 'esm', minify: true, target: ['chrome100'],
  outfile: path.join(out, 'app.js'), define: {__VER__: JSON.stringify(VER)}, legalComments: 'none', logLevel: 'warning'});
await esbuild.build({entryPoints: [path.join(src, 'styles.css')], bundle: true, minify: true, outfile: path.join(out, 'app.css'), logLevel: 'warning'});
fs.copyFileSync(path.join(src, 'index.html'), path.join(out, 'index.html'));
fs.copyFileSync(path.join(src, 'manifest.webmanifest'), path.join(out, 'manifest.webmanifest'));
for (const f of fs.readdirSync(path.join(src, 'icons'))) fs.copyFileSync(path.join(src, 'icons', f), path.join(out, f));
const EXTRA = ['pen-test.html']; // 앱과 따로 여는 페이지(오프라인 캐시에 넣지 않음)
const files = ['./', ...fs.readdirSync(out).sort().map(f => './' + f)];
for (const f of EXTRA) fs.copyFileSync(path.join(src, f), path.join(out, f));
fs.writeFileSync(path.join(out, 'sw.js'), fs.readFileSync(path.join(src, 'sw.js'), 'utf8').replace("'__VER__'", JSON.stringify(VER)).replace('__FILES__', JSON.stringify(files)));
fs.writeFileSync(path.join(out, '.nojekyll'), '');
const kb = f => (fs.statSync(path.join(out, f)).size / 1024).toFixed(1) + 'KB';
console.log(VER, 'app.js', kb('app.js'), 'app.css', kb('app.css'), 'files', files.length);
