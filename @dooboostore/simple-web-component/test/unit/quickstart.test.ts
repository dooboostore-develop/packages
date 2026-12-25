import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert';
import { createWindow, sleep, uniqueTag } from './dom.ts';
import { elementDefine, onConnectedBodyLight, onConnectedBodyShadow, eventClick, innerHtml, innerText, defineSwcAppAll } from '../../src/index.ts';

// README 의 첫 예제들은 window 를 안 적는다 — 그때는 지금 창에 등록한다.
// 맨 앞에 둔다: createWindow 가 전역 HTMLElement 를 iframe 것으로 바꾼다
test('@elementDefine(name) without window defines the element in the current window', async () => {
  const tag = uniqueTag('no-window');
  @elementDefine(tag)
  class Counter extends HTMLElement {
    count = 0;
    @eventClick('button') increment() { this.count++; this.showCount(); }
    @innerText('.count') showCount() { return String(this.count); }
    @onConnectedBodyLight render() { return `<span class="count">${this.count}</span><button>Increment</button>`; }
  }
  const el = document.createElement(tag);
  document.body.append(el);
  await sleep(20);
  el.querySelector('button').click();
  assert.strictEqual(el.querySelector('.count').textContent, '1');
  el.remove();
});

// 쇼케이스 사이트 /start 페이지의 퀵스타트 코드와 같은 것 — 문서가 거짓이 되지 않게 실제로 돌린다.
// (사이트 쪽: src/pages/start/index.ts. 한쪽을 바꾸면 다른 쪽도 맞출 것)
// 사용자 프로젝트의 env.d.ts 와 같은 선언 (w.HTMLElement 를 쓰려면 필요)
declare global { interface Window { HTMLElement: typeof HTMLElement } }

const helloCard = (w: Window) => {
  const tag = 'hello-card';
  if (w.customElements.get(tag)) return tag;

  @elementDefine(tag, { window: w })
  class HelloCard extends w.HTMLElement {
    private count = 0;

    @onConnectedBodyShadow
    render() {
      return `<p>Hello, ${this.getAttribute('name')}!</p>
              <button>clicked <b>0</b> times</button>`;
    }

    @eventClick('button')
    @innerHtml('b')
    onClick() {
      return String(++this.count);
    }
  }
  return tag;
};

test('quickstart (/start page): body app + hello-card renders and counts clicks', async () => {
  const { w, destroy } = await createWindow(`<!DOCTYPE html><html><body id="app" is="swc-app-body"><hello-card name="World"></hello-card></body></html>`);
  await defineSwcAppAll(w);
  (w.document.querySelector('#app') as any).connect({
    window: w,
    container: Symbol('app'),
    onStartedLazyDefineComponent: [helloCard],
  });
  await sleep(100);
  const card: any = w.document.querySelector('hello-card');
  assert.strictEqual(card.shadowRoot.querySelector('p').textContent, 'Hello, World!');
  card.shadowRoot.querySelector('button').click();
  card.shadowRoot.querySelector('button').click();
  assert.strictEqual(card.shadowRoot.querySelector('b').textContent, '2');
  destroy();
});
