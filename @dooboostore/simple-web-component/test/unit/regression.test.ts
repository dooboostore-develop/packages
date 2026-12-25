import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert';
import { createWindow, mount, sleep, uniqueTag } from './dom.ts';
import { elementDefine, onConnectedBodyLight, onConnectedBodyShadow, eventDelegate, eventMutation, setIntervalReturnValue, requestAnimationFrameReturnValue, persistState, persistRemoveAsync, persistReadAsync } from '../../src/index.ts';
import { ElementRouter } from '../../src/router/ElementRouter.ts';

test('swc-on-click in a nested shadow root runs once', async () => {
  const { w, destroy } = await createWindow();
  const inner = uniqueTag('in'), outer = uniqueTag('out');
  @elementDefine(inner, { window: w }) class I extends w.HTMLElement { n = 0; @onConnectedBodyShadow r() { return `<button swc-on-click="$host.n++">x</button>`; } }
  @elementDefine(outer, { window: w }) class O extends w.HTMLElement { @onConnectedBodyShadow r() { return `<${inner}></${inner}>`; } }
  const o = await mount<any>(w, outer);
  const i = o.shadowRoot.querySelector(inner);
  i.shadowRoot.querySelector('button').click(); await sleep(20);
  assert.strictEqual(i.n, 1); destroy();
});
test('delegate options are not shared between handlers of the same type', async () => {
  const { w, destroy } = await createWindow(); const tag = uniqueTag('dl');
  @elementDefine(tag, { window: w }) class E extends w.HTMLElement { log: string[] = [];
    @onConnectedBodyLight r() { return `<a class="a">a</a><b class="b">b</b>`; }
    @eventDelegate('.a', 'click', { once: true }) a() { this.log.push('a'); }
    @eventDelegate('.b', 'click') b() { this.log.push('b'); } }
  const e = await mount<any>(w, tag);
  const [a, b] = [e.querySelector('.a'), e.querySelector('.b')];
  b.click(); await sleep(5); b.click(); await sleep(5); a.click(); await sleep(5); a.click(); await sleep(5);
  assert.deepStrictEqual(e.log, ['b', 'b', 'a']); destroy();
});
test('eventMutation binds matches nested inside an added match', async () => {
  const { w, destroy } = await createWindow(); const tag = uniqueTag('mu');
  @elementDefine(tag, { window: w }) class E extends w.HTMLElement { log: string[] = [];
    @onConnectedBodyLight r() { return `<p></p>`; }
    @eventMutation('.i', 'ping') i(ev: any) { this.log.push(ev.target.id); } }
  const e = await mount<any>(w, tag);
  e.querySelector('p').innerHTML = '<div class="i" id="o"><div class="i" id="n"></div></div>'; await sleep(10);
  e.querySelector('#n').dispatchEvent(new w.Event('ping')); await sleep(10);
  assert.deepStrictEqual(e.log, ['n']); destroy();
});

test('a returnValue timer started while detached is cleared by the next disconnect', async () => {
  const { w, destroy } = await createWindow(); const tag = uniqueTag('tm');
  @elementDefine(tag, { window: w }) class E extends w.HTMLElement { n = 0;
    @setIntervalReturnValue(5) tick() { return () => { this.n++; }; }
    @requestAnimationFrameReturnValue frame() { return () => { this.n++; return 1; }; } }
  const e: any = w.document.createElement(tag);
  e.tick(); e.frame();
  w.document.body.append(e); await sleep(40);
  assert.ok(e.n > 0);
  e.remove(); const n = e.n; await sleep(60);
  assert.strictEqual(e.n, n); destroy();
});
test('persistState(indexeddb): a value assigned before the first read lands is kept', async () => {
  const { w, destroy } = await createWindow();
  const marker = { ownerDocument: w.document } as any, opts = { storage: 'indexeddb' } as const;
  await persistRemoveAsync(marker, 'race-key', opts).catch(() => undefined);
  const tag = uniqueTag('ps');
  @elementDefine(tag, { window: w }) class E extends w.HTMLElement { @persistState('race-key', opts) x = 'init'; }
  const e: any = w.document.createElement(tag);
  e.x = 'mine'; await sleep(150);
  assert.strictEqual(e.x, 'mine');
  assert.strictEqual(await persistReadAsync(marker, 'race-key', opts), 'mine');
  await persistRemoveAsync(marker, 'race-key', opts); destroy();
});
test('ElementRouter: back() asks the leave guards; replaceUpsertSearchParam works', async () => {
  const { w, destroy } = await createWindow();
  const r = new ElementRouter({ window: w, firstUrl: '/a' });
  r.push('/b?x=1');
  let allow = false;
  const off = r.addLeaveGuard(() => allow);
  r.back(); await sleep(5);
  assert.strictEqual(r.getUrl(), '/b?x=1');
  allow = true;
  r.back(); await sleep(5);
  assert.strictEqual(r.getUrl(), '/a');
  off();
  r.forward();
  assert.strictEqual(r.getUrl(), '/b?x=1');
  r.replaceUpsertSearchParam({ y: '2' }, undefined);
  assert.strictEqual(r.getUrl(), '/b?x=1&y=2'); destroy();
});
