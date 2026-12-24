// 스모크 테스트: 빌드 산출물(dist/esm)이 Node에서 로드되고 공개 API가 노출되는지 확인한다.
// (dom-parser ESM 빌드 누락 같은 "빌드는 됐지만 로드가 안 되는" 회귀를 잡기 위함)
import { test } from 'node:test';
import assert from 'node:assert/strict';

const mod = await import('../dist/esm/index.js');

const expectedFunctions = ['ElementUtils', 'NodeUtils', 'DocumentUtils', 'Router', 'PathRouter', 'HashRouter', 'ElementApply'];

test('core-web: dist/esm loads and exposes public API', () => {
  for (const name of expectedFunctions) {
    assert.notEqual(mod[name], undefined, `${name} should be exported`);
  }
});

// scrollRestoration: 브라우저 없이 가짜 window 로 확인 (history.state 키 합치기, 기본 꺼짐, SSR(history 없음) no-op, popstate 복원)
const fakeWindow = ({ history = true } = {}) => {
  const listeners = {};
  const entries = [{ state: null, url: '/' }];
  let index = 0;
  const loc = () => new URL(entries[index].url, 'http://local.test');
  const w = {
    scrollY: 0,
    innerHeight: 100,
    document: { documentElement: { scrollHeight: 1000 }, get location() { return { href: loc().href }; } },
    get location() { const u = loc(); return { href: u.href, pathname: u.pathname, search: u.search, hash: u.hash }; },
    addEventListener: (type, fn) => (listeners[type] ??= []).push(fn),
    removeEventListener: (type, fn) => { listeners[type] = (listeners[type] ?? []).filter(it => it !== fn); },
    dispatch: type => (listeners[type] ?? []).forEach(fn => fn({ state: entries[index].state })),
    scrollTo: (x, y) => { w.scrollY = y; },
    requestAnimationFrame: cb => { cb(0); return 1; },
    cancelAnimationFrame: () => {},
    sessionStorage: { data: {}, getItem(k) { return this.data[k] ?? null; }, setItem(k, v) { this.data[k] = v; } },
    entries
  };
  if (history) {
    w.history = {
      scrollRestoration: 'auto',
      get state() { return entries[index].state; },
      pushState: (state, _t, url) => { entries.splice(index + 1); entries.push({ state, url: url ?? entries[index].url }); index++; },
      replaceState: (state, _t, url) => { entries[index] = { state, url: url ?? entries[index].url }; },
      go: n => { index += n; w.dispatch('popstate'); },
      back: () => w.history.go(-1),
      forward: () => w.history.go(1)
    };
  }
  return w;
};

test('core-web Router: scrollRestoration is off by default (state untouched, scrollRestoration auto)', () => {
  const w = fakeWindow();
  const router = new mod.PathRouter({ window: w });
  router.push('/a', { data: { x: 1 } });
  assert.equal(w.history.scrollRestoration, 'auto');
  assert.deepEqual(w.history.state, { x: 1 });
  assert.equal(w.entries[0].state, null);
});

test('core-web Router: scrollRestoration merges a key into history.state and hides it from getData', () => {
  const w = fakeWindow();
  const router = new mod.PathRouter({ window: w, scrollRestoration: true });
  assert.equal(w.history.scrollRestoration, 'manual');
  assert.ok(w.entries[0].state.__ROUTER_SCROLL_KEY__, 'initial entry tagged');
  router.push('/a', { data: { x: 1 } });
  assert.equal(w.history.state.x, 1);
  assert.ok(w.history.state.__ROUTER_SCROLL_KEY__);
  assert.deepEqual(router.getData(), { x: 1 });
  router.push('/b');
  assert.equal(router.getData(), null);
  router.push('/c', { data: 'raw' });
  assert.equal(w.history.state, 'raw', 'primitive state is kept as is');
});

test('core-web Router: scrollRestoration restores per entry on back/forward, go() still scrolls to top', () => {
  const w = fakeWindow();
  const router = new mod.PathRouter({ window: w, scrollRestoration: true });
  w.scrollY = 700;
  router.go('/package');
  assert.equal(w.scrollY, 0);
  w.scrollY = 900;
  router.back();
  assert.equal(w.scrollY, 700);
  router.forward();
  assert.equal(w.scrollY, 900);
  // 문서가 짧으면 길어질 때까지 다음 프레임을 기다린다 (늦게 오는 내용)
  const short = fakeWindow();
  short.requestAnimationFrame = cb => { short.document.documentElement.scrollHeight = 2000; cb(0); return 1; };
  const r2 = new mod.PathRouter({ window: short, scrollRestoration: { timeoutMs: 0 } });
  short.scrollY = 1500;
  r2.go('/x');
  short.document.documentElement.scrollHeight = 200;
  short.scrollY = 0;
  r2.back();
  assert.equal(short.scrollY, 1500, 'waits for the document to grow');
});

test('core-web Router: scrollRestoration is a no-op without history (SSR)', () => {
  const w = fakeWindow({ history: false });
  const router = new mod.PathRouter({ window: w, scrollRestoration: true });
  router.go('/a');
  assert.equal(router.getData(), undefined);
});

test('core-web Router: go() returns to the top when momentum brings the old position back, not when the app scrolls elsewhere', () => {
  const setup = () => {
    const w = fakeWindow();
    const queue = [];
    w.document.documentElement.scrollHeight = 5000;
    w.requestAnimationFrame = cb => queue.push(cb);
    w.cancelAnimationFrame = () => { queue.length = 0; };
    w.scrollY = 3000;
    const router = new mod.PathRouter({ window: w });
    return { w, router, frame: () => queue.splice(0).forEach(cb => cb(0)) };
  };
  const a = setup();
  a.router.go('/a');
  a.w.scrollY = 3020;
  a.frame();
  assert.equal(a.w.scrollY, 0, 'momentum is undone');
  a.w.scrollY = 600;
  a.frame();
  assert.equal(a.w.scrollY, 600, 'a scroll to another place stays');
  a.w.dispatch('touchstart');
  a.w.scrollY = 3000;
  a.frame();
  assert.equal(a.w.scrollY, 3000, 'stops when the user touches');
  const b = setup();
  b.router.go({ path: '/b', scrollToTop: false });
  b.frame();
  assert.equal(b.w.scrollY, 3000, 'scrollToTop: false leaves the scroll alone');
});
