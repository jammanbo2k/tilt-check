// 해시 라우터 + 화면 이탈 시 정리 훅
export type Render = (params: Record<string, string>, query: URLSearchParams) => Promise<HTMLElement> | HTMLElement;

const routes: { pattern: RegExp; keys: string[]; render: Render }[] = [];
let cleanups: (() => void)[] = [];

export function route(path: string, render: Render) {
  const keys: string[] = [];
  const pattern = new RegExp('^' + path.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ pattern, keys, render });
}

/** 현재 화면이 바뀔 때 실행할 정리 작업 등록 (센서 구독 해제, 애니메이션 중지 등) */
export function onLeave(fn: () => void) {
  cleanups.push(fn);
}

export function go(hash: string) {
  if (location.hash === hash) render();
  else location.hash = hash;
}

let renderToken = 0;
export async function render() {
  for (const c of cleanups) { try { c(); } catch (e) { console.error(e); } }
  cleanups = [];
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, qs] = raw.split('?');
  const query = new URLSearchParams(qs ?? '');
  const root = document.getElementById('app')!;
  const token = ++renderToken;
  for (const r of routes) {
    const m = path.match(r.pattern);
    if (!m) continue;
    const params: Record<string, string> = {};
    r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
    try {
      const el = await r.render(params, query);
      if (token !== renderToken) return;
      root.replaceChildren(el);
      window.scrollTo(0, 0);
    } catch (e: any) {
      console.error(e);
      if (token !== renderToken) return;
      const div = document.createElement('div');
      div.className = 'screen';
      div.innerHTML = `<h2>오류</h2><p class="err-text"></p><a class="btn" href="#/">처음으로</a>`;
      div.querySelector('.err-text')!.textContent = String(e?.message ?? e);
      root.replaceChildren(div);
    }
    return;
  }
  location.hash = '#/';
}

export function startRouter() {
  window.addEventListener('hashchange', render);
  render();
}
