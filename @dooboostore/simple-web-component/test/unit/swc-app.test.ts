import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert';
import { Sim, inject } from '@dooboostore/simple-boot';
import { bootApp, createWindow, sleep, uniqueTag } from './dom.ts';
import { elementDefine, innerHtml, onConnectedBodyShadow, onConnectedBefore, defineSwcAppAll, publishSwcAppMessage, subscribeSwcAppRouteChange, SwcAppMixin } from '../../src/index.ts';

test('defineSwcAppAll registers every SwcApp variant', async () => {
  const { w, destroy } = await createWindow();
  await defineSwcAppAll(w);
  for (const name of ['app', 'app-body', 'app-div', 'app-section', 'app-main', 'app-article', 'app-header', 'app-footer', 'app-nav', 'app-aside']) {
    assert.ok(w.customElements.get(`swc-${name}`), `swc-${name}`);
  }
  destroy();
});

test('is="swc-app-div": connect runs factories, onEngineStarted, and host onConnected/onDisconnected on re-attach', async () => {
  const tag = uniqueTag('app-div');
  const { w, destroy } = await createWindow(`<!DOCTYPE html><html><body><div id="app" is="swc-app-div"><${tag}></${tag}></div></body></html>`);
  await defineSwcAppAll(w);
  const app = w.document.querySelector('#app');
  const log: string[] = [];
  await app.connect({
    path: '/', routeType: 'path', container: Symbol('div'), window: w,
    onStartedLazyDefineComponent: [(win: Window) => {
      @elementDefine(tag, { window: win })
      class El extends (win as any).HTMLElement {
        @onConnectedBodyShadow render() { return '<p class="ok">ok</p>'; }
      }
      return tag;
    }],
    onEngineStarted: (sp: any, host: any) => { log.push(`engine:${!!sp}:${host === app}`); },
    onConnected: (host: any) => { log.push(`connected:${host === app}`); },
    onDisconnected: (host: any) => { log.push(`disconnected:${host === app}`); }
  });
  await sleep(50);
  assert.ok(w.customElements.get(tag));
  assert.ok(w.document.querySelector(tag).shadowRoot?.querySelector('.ok'));
  // 최초 attach 의 mixin connectedCallback 은 elementDefine 래퍼의 await 뒤로 밀려 connect() 이후에 돈다 → 'connected' 도 찍힌다
  assert.deepStrictEqual(log, ['engine:true:true', 'connected:true']);
  app.remove();
  w.document.body.appendChild(app);
  await sleep(30);
  assert.deepStrictEqual(log.slice(2), ['disconnected:true', 'connected:true']);
  destroy();
});

test('is="swc-app-body": the body itself boots as the app host', async () => {
  const tag = uniqueTag('app-body');
  const { w, destroy } = await createWindow(`<!DOCTYPE html><html><body id="app" is="swc-app-body"><${tag}></${tag}></body></html>`);
  await defineSwcAppAll(w);
  const app = w.document.querySelector('#app');
  assert.strictEqual(app, w.document.body);
  assert.strictEqual(typeof app.connect, 'function');
  let started = false;
  await app.connect({
    path: '/', routeType: 'path', container: Symbol('body'), window: w,
    onStartedLazyDefineComponent: [(win: Window) => {
      @elementDefine(tag, { window: win })
      class El extends (win as any).HTMLElement {
        @onConnectedBodyShadow render() { return '<i class="ok"></i>'; }
      }
      return tag;
    }],
    onEngineStarted: () => { started = true; }
  });
  await sleep(50);
  assert.strictEqual(started, true);
  assert.ok(w.document.querySelector(tag).shadowRoot?.querySelector('.ok'));
  destroy();
});

test('custom SwcAppMixin host: onSwcAppConnected resolves @inject after connect()', async () => {
  const { w, destroy } = await createWindow('<!DOCTYPE html><html><body></body></html>');
  const container = Symbol('mixin');
  const SYMBOL = Symbol('AuthService');
  @Sim({ symbol: SYMBOL, container })
  class AuthService { me() { return 'me'; } }
  const tag = uniqueTag('my-app');
  const log: string[] = [];
  @elementDefine(tag, { window: w })
  class MyApp extends SwcAppMixin(w.HTMLElement) {
    onConnected() { log.push('connected'); }
    onSwcAppConnected(@inject(SYMBOL) auth: AuthService) { log.push(`swcApp:${auth?.me()}`); }
    onDisconnected() {}
  }
  const app: any = w.document.createElement(tag);
  w.document.body.appendChild(app);
  await sleep(10);
  await app.connect({ container, window: w });
  assert.deepStrictEqual(log, ['connected', 'swcApp:me']);
  destroy();
});

// 회귀: 이미 정의된 자식이 앱 connect() 보다 먼저 붙으면, 앱이 준비되기 전에 라이프사이클이 돌아 @inject 가 undefined 였다
// (예제 페이지 재방문: commerce → stock → commerce 에서 Header 의 CartService 가 undefined)
test('a child defined before its app connects waits for connect(): @inject resolves, render happens after', async () => {
  const container = Symbol('late-app');
  const SYMBOL = Symbol('CartService');
  @Sim({ symbol: SYMBOL, container })
  class CartService { load() { return 'loaded'; } }
  const tag = uniqueTag('early-child');
  const { w, destroy } = await createWindow(`<!DOCTYPE html><html><body><div id="app" is="swc-app-div"><${tag}></${tag}></div></body></html>`);
  await defineSwcAppAll(w);
  const seen: string[] = [];
  @elementDefine(tag, { window: w })
  class Child extends w.HTMLElement {
    @onConnectedBefore before(@inject(SYMBOL) cart: CartService) { seen.push(`before:${cart?.load()}`); }
    @onConnectedBodyShadow render() { seen.push('render'); return '<p class="ok">ok</p>'; }
  }
  await sleep(30);
  assert.deepStrictEqual(seen, [], 'nothing runs before the app connects');
  const app: any = w.document.querySelector('#app');
  await app.connect({ path: '/', routeType: 'path', container, window: w });
  await sleep(50);
  assert.deepStrictEqual(seen, ['before:loaded', 'render']);
  assert.ok(w.document.querySelector(tag).shadowRoot?.querySelector('.ok'));
  destroy();
});

test('@publishSwcAppMessage on the app itself: the outermost app publishes on its own bus, a nested app on its parent', async () => {
  const tag = 'swc-app-' + uniqueTag('pub');
  const { w, destroy } = await createWindow(`<!DOCTYPE html><html><body><div id="outer" is="${tag}"><div id="inner" is="${tag}"></div></div></body></html>`);
  @elementDefine(tag, { window: w, extends: 'div' })
  class PubApp extends SwcAppMixin(w.HTMLDivElement) {
    onConnected() {}
    onSwcAppConnected() {}
    onDisconnected() {}
    @publishSwcAppMessage('lang') say(v: string) { return v; }
  }
  const outer: any = w.document.querySelector('#outer');
  const inner: any = w.document.querySelector('#inner');
  await outer.connect({ container: Symbol('outer'), window: w });
  await inner.connect({ container: Symbol('inner'), window: w });
  const got: string[] = [];
  outer.observeMessage('lang').subscribe((m: any) => got.push('outer:' + m.data));
  inner.observeMessage('lang').subscribe((m: any) => got.push('inner:' + m.data));
  outer.say('ko');
  inner.say('en');
  assert.deepStrictEqual(got, ['outer:ko', 'outer:en']);
  destroy();
});

test('whenRendered: waits for async renders, also ones started by the content that arrived, and does not hang on a failed one', async () => {
  const late = uniqueTag('late'), page = uniqueTag('page');
  const { w, destroy } = await createWindow(`<!DOCTYPE html><html><body><div id="app" is="swc-app-div"><${page}></${page}></div></body></html>`);
  await defineSwcAppAll(w);
  const app: any = w.document.querySelector('#app');
  await app.connect({
    path: '/', routeType: 'path', container: Symbol('rendered'), window: w,
    onStartedLazyDefineComponent: [(win: any) => {
      @elementDefine(late, { window: win })
      class Late extends win.HTMLElement {
        @onConnectedBefore start() { void (this as any).load(); }
        @innerHtml async load() { await sleep(30); return '<b class="late">late</b>'; }
      }
    }, (win: any) => {
      @elementDefine(page, { window: win })
      class Page extends win.HTMLElement {
        @innerHtml({ fallback: () => '<i class="loading"></i>' }) async load() { await sleep(60); return `<${late}></${late}>`; }
        @innerHtml async broken() { await sleep(10); throw new Error('no'); }
      }
    }],
  });
  await sleep(40);
  await app.whenRendered(); // nothing pending: resolves at once
  const el: any = w.document.querySelector(page);
  el.broken().catch(() => {});
  void el.load();
  assert.ok(el.querySelector('.loading'));
  await app.whenRendered();
  assert.ok(!el.querySelector('.loading'));
  assert.ok(el.querySelector('.late'), 'content of the late element is in');
  destroy();
});

// ─── 앱을 뗐다 붙이기: 라우터의 window 리스너가 쌓이지 않고 라우팅은 계속 된다 ───

/** w 에 지금 걸려 있는 popstate / pagehide 리스너 수를 센다 */
const countRouterListeners = (w: any) => {
  const live = new Set<any>();
  const { addEventListener, removeEventListener } = w;
  w.addEventListener = function (type: string, fn: any, ...rest: any[]) { if (type === 'popstate' || type === 'pagehide') live.add(fn); return addEventListener.call(w, type, fn, ...rest); };
  w.removeEventListener = function (type: string, fn: any, ...rest: any[]) { live.delete(fn); return removeEventListener.call(w, type, fn, ...rest); };
  return () => live.size;
};

test('re-attached app: routers do not pile up on window, and route changes still arrive (attribute config)', async () => {
  const { w, destroy } = await createWindow();
  await defineSwcAppAll(w);
  const listeners = countRouterListeners(w);
  const tag = uniqueTag('re-attr');
  const seen: string[] = [];
  @elementDefine(tag, { window: w })
  class Page extends w.HTMLElement {
    @subscribeSwcAppRouteChange('/r{n}') on(route: any) { seen.push(route.path); }
  }
  w.appConfig = () => ({ path: '/r0', routeType: 'path', window: w, container: Symbol('re-attr'), scrollRestoration: true });
  w.document.body.innerHTML = `<div is="swc-app-div" swc-get-application-config="$w.appConfig()"><${tag}></${tag}></div>`;
  const app = w.document.body.firstElementChild;
  await sleep(100);
  assert.strictEqual(listeners(), 2);
  for (let i = 0; i < 3; i++) { app.remove(); assert.strictEqual(listeners(), 0); w.document.body.append(app); await sleep(60); }
  assert.strictEqual(listeners(), 2);
  seen.length = 0;
  await app.router.go('/r1');
  await sleep(30);
  assert.deepStrictEqual(seen, ['/r1']);
  destroy();
});

test('re-attached app: route changes still arrive after connect() was called by hand, also when it is called again', async () => {
  const { w, destroy } = await createWindow('<!DOCTYPE html><html><body><div id="app" is="swc-app-div"></div></body></html>');
  const listeners = countRouterListeners(w);
  const tag = uniqueTag('re-hand');
  const seen: string[] = [];
  const app = await bootApp(w, [(w2: any) => {
    @elementDefine(tag, { window: w2 })
    class Page extends w2.HTMLElement {
      @subscribeSwcAppRouteChange('/r{n}') on(route: any) { seen.push(route.path); }
    }
  }]);
  app.append(w.document.createElement(tag));
  await sleep(50);
  app.remove();
  w.document.body.append(app);
  await sleep(50);
  await app.router.go('/r1');
  await sleep(30);
  assert.deepStrictEqual(seen, ['/r1']);
  await app.connect({ path: '/', routeType: 'path', container: Symbol('again'), window: w });
  assert.strictEqual(listeners(), 1);
  await app.router.go('/r2');
  await sleep(30);
  assert.deepStrictEqual(seen, ['/r1', '/r2']);
  destroy();
});
