// 빌드: esbuild 번들 → dist/, 정적 파일 복사, 서비스워커 프리캐시 목록·버전 생성
// 사용: node build.mjs [--serve] [--port 5173]
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import http from 'node:http';

const root = new URL('.', import.meta.url).pathname;
const dist = join(root, 'dist');
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

await build({
  entryPoints: [join(root, 'src/app.ts')],
  bundle: true,
  format: 'esm',
  target: ['es2020', 'safari15', 'chrome90'],
  minify: true,
  sourcemap: true,
  outfile: join(dist, 'app.js'),
  legalComments: 'none',
  logLevel: 'info',
});

cpSync(join(root, 'public'), dist, { recursive: true });

// 프리캐시 목록
const files = [];
const walk = (d) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (!f.endsWith('.map') && f !== 'sw.js') files.push(relative(dist, p).split('\\').join('/'));
  }
};
walk(dist);
const hash = createHash('sha256');
for (const f of files.sort()) hash.update(f).update(readFileSync(join(dist, f)));
const version = hash.digest('hex').slice(0, 12);
const sw = readFileSync(join(root, 'src/sw.template.js'), 'utf8')
  .replace('__VERSION__', version)
  .replace('__FILES__', JSON.stringify(['./', ...files.map((f) => './' + f)]));
writeFileSync(join(dist, 'sw.js'), sw);
console.log(`dist/ 생성 · 파일 ${files.length}개 · 캐시 버전 ${version}`);

if (process.argv.includes('--serve')) {
  const port = Number(process.argv[process.argv.indexOf('--port') + 1]) || 5173;
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.map': 'application/json' };
  http.createServer((req, res) => {
    let p = decodeURIComponent((req.url || '/').split('?')[0]);
    if (p.endsWith('/')) p += 'index.html';
    const fp = join(dist, p);
    if (!fp.startsWith(dist) || !existsSync(fp)) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': types[extname(fp)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(readFileSync(fp));
  }).listen(port, () => console.log(`http://localhost:${port}/  (시뮬레이터: http://localhost:${port}/?sim=1)`));
}
