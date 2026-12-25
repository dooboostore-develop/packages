import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { DomParser } from '@dooboostore/dom-parser';

const doc = () => new DomParser('<html><body></body></html>', { href: 'http://localhost/' }).document as any;
/** innerHTML round trip */
const roundTrip = (html: string): string => {
  const div = doc().createElement('div');
  div.innerHTML = html;
  return div.innerHTML;
};

// Expected values were measured in Chrome.
describe('parser: tokenizer', () => {
  const cases: [string, string, string][] = [
    ['line break after the tag name', '<div\n  class="a"\n>x</div>', '<div class="a">x</div>'],
    ['quote inside an unquoted value', "<a title=it's href=x>L</a><b>k</b>", '<a title="it\'s" href="x">L</a><b>k</b>'],
    ['slash at the end of an unquoted value', '<a href=/foo/>link</a>', '<a href="/foo/">link</a>'],
    ['attribute names are lower-cased, first one wins', '<a HREF="q" href="r">z</a>', '<a href="q">z</a>'],
    ['template-syntax attribute names', '<a @click="x" .c="2" a.b="3" [d]="4">z</a>', '<a @click="x" .c="2" a.b="3" [d]="4">z</a>'],
    ['raw text end tag in any form', '<script>1</SCRIPT ><b>after</b>', '<script>1</script><b>after</b>'],
    ['script content is untouched', '<script>if(x/y>z)1</script>', '<script>if(x/y>z)1</script>'],
    ['text with a slash is untouched', '<p>1/2> ok</p>', '<p>1/2&gt; ok</p>'],
    ['textarea holds text', '<textarea><b>&lt;</textarea>', '<textarea>&lt;b&gt;&lt;</textarea>'],
    ['empty and "--!>" comments', '<!--><b>1</b><!--a--!><b>2</b>', '<!----><b>1</b><!--a--><b>2</b>'],
    ['character references', '&#128512;&#X41;&euro;&middot;&ldquo;&#0;&nope;', '😀A€·“\uFFFD&amp;nope;'],
  ];
  for (const [name, input, expected] of cases) {
    test(name, () => assert.equal(roundTrip(input), expected));
  }

  test('the same markup works in a full document', () => {
    const d = new DomParser('<html><body><div\n id="a"\n>x</div><a title=it\'s>L</a><p>rest</p></body></html>').document;
    assert.equal(d.body.innerHTML, '<div id="a">x</div><a title="it\'s">L</a><p>rest</p>');
  });

  test('"<html" inside a comment does not count as a document', () => {
    assert.equal(new DomParser('<!-- <html> --><p>x</p>').document.body.textContent, 'x');
  });
});

describe('parser: hostile input', () => {
  const sanitize = (html: string): string => {
    const d = new DomParser(`<html><body>${html}</body></html>`).document;
    d.querySelectorAll('script').forEach(el => el.remove());
    d.querySelectorAll('*').forEach(el => Array.from(el.attributes).forEach(a => a.name.startsWith('on') && el.removeAttribute(a.name)));
    return d.documentElement.outerHTML;
  };
  for (const payload of [
    '<img src=x ONERROR=hit()>',
    '<img\nsrc=x\nonerror=hit()>',
    '<style>a</style x><img src=x onerror=hit()>',
    '<textarea><!--</textarea><img src=x onerror=hit()>-->',
    '<title><!--</title><img src=x onerror=hit()>-->',
    '<!--><img src=x onerror=hit()>-->',
    '<svg><title><style><!--</style><img src=x onerror=hit()>-->',
  ]) {
    test(`handler is visible to a sanitizer: ${JSON.stringify(payload)}`, () => {
      assert.doesNotMatch(sanitize(payload), /onerror/i);
    });
  }

  test('template.innerHTML escapes text', () => {
    const t = doc().createElement('template');
    t.innerHTML = '&lt;img onerror=hit()&gt;';
    assert.equal(t.innerHTML, '&lt;img onerror=hit()&gt;');
    assert.equal(t.outerHTML, '<template>&lt;img onerror=hit()&gt;</template>');
  });

  test('large malformed input stays linear, deep nesting does not overflow', () => {
    const start = performance.now();
    for (const chunk of ['<!--', '<3 ', '<div>', '<svg><![CDATA[', '<a b="']) roundTrip(chunk.repeat(20000));
    assert.throws(() => doc().querySelector('[a=b' + ' '.repeat(40000) + '"]'));
    assert.ok(performance.now() - start < 3000, 'was tens of seconds when quadratic');
  });
});

describe('DOM manipulation', () => {
  test('textContent follows later changes', () => {
    const div = doc().createElement('div');
    div.textContent = 'a';
    div.append('b');
    assert.equal(div.textContent, 'ab');
    div.innerHTML = '<b>c</b><!--no-->';
    assert.equal(div.textContent, 'c');
    div.firstChild.firstChild.nodeValue = 'z';
    assert.equal(div.textContent, 'z');
  });

  test('textContent = "" disconnects custom elements and is observed', async () => {
    const d = doc();
    const log: string[] = [];
    d.defaultView.customElements.define('x-a', class extends d.defaultView.HTMLElement {
      disconnectedCallback() { log.push('disconnected'); }
    });
    d.body.innerHTML = '<x-a></x-a>';
    const el = d.body.firstChild;
    const mo = new d.defaultView.MutationObserver((r: any[]) => log.push(`records ${r.length}`));
    mo.observe(d.body, { childList: true });
    d.body.textContent = '';
    await new Promise(r => setTimeout(r, 0));
    assert.deepEqual(log, ['disconnected', 'records 1']);
    assert.equal(el.parentNode, null);
  });

  test('insertBefore within the same parent, with itself, with a fragment', () => {
    const d = doc();
    const ul = d.createElement('ul');
    ul.innerHTML = '<li>1</li><li>2</li><li>3</li><li>4</li>';
    ul.insertBefore(ul.children[0], ul.children[2]);
    assert.equal(ul.textContent, '2134');
    ul.insertBefore(ul.children[1], ul.children[1]);
    ul.replaceChild(ul.children[1], ul.children[1]);
    assert.equal(ul.textContent, '2134');
    const f = d.createDocumentFragment();
    f.append('a', 'b');
    ul.insertBefore(f, ul.children[1]);
    assert.equal(ul.textContent, '2ab134');
    ul.prepend(ul.firstChild, 'x');
    assert.equal(ul.textContent, '2xab134');
    assert.throws(() => ul.children[0].appendChild(ul), { name: 'HierarchyRequestError' });
  });

  test('template clones keep their content', () => {
    const div = doc().createElement('div');
    div.innerHTML = '<template><b>1</b></template>';
    assert.equal(div.cloneNode(true).innerHTML, '<template><b>1</b></template>');
  });

  test('lookups take names literally', () => {
    const d = doc();
    d.body.innerHTML = '<p id="1a:b" name=\'q"r\' class="a  b"></p>';
    assert.equal(d.getElementById('1a:b'), d.body.firstChild);
    assert.equal(d.getElementById('x, body'), null);
    assert.equal(d.getElementById(''), null);
    assert.equal(d.getElementsByName('q"r').length, 1);
    assert.equal(d.getElementsByClassName(' b  a ').length, 1);
    assert.equal(d.getElementsByClassName('').length, 0);
  });

  test('loadHTML replaces the whole document', () => {
    const p = new DomParser('<!DOCTYPE html><html><body>1</body></html>');
    p.loadHTML('<html><body>2</body></html>');
    p.loadHTML('<html><body>3</body></html>');
    assert.equal(p.document.querySelectorAll('html').length, 1);
    assert.equal(p.document.body.textContent, '3');
  });
});

describe('selectors', () => {
  const root = doc().createElement('div');
  root.innerHTML = '<b></b><a href="x\'y"></a><b class="k"></b>t<i></i>';
  const names = (selector: string): string => Array.from(root.querySelectorAll(selector) as any[]).map(e => e.localName).join();

  test('lists come back in document order', () => assert.equal(names('a, b'), 'b,a,b'));
  test('quotes inside quoted attribute values', () => {
    assert.equal(names('[href="x\'y"]'), 'a');
    assert.equal(names('[href="X\'Y" i]'), 'a');
  });
  test('positional pseudo-classes', () => {
    assert.equal(names(':first-child'), 'b');
    assert.equal(names(':last-child'), 'i');
    assert.equal(names(':nth-child(even)'), 'a,i');
    assert.equal(names(':nth-last-child(2)'), 'b');
    assert.equal(names('b:nth-of-type(2)'), 'b');
    assert.equal(names(':only-of-type'), 'a,i');
    assert.equal(names(':nth-child(2 of b)'), 'b');
    assert.equal(names(':nth-child(1 of .k)'), 'b');
    assert.equal(names('a ~ i'), 'i');
    assert.equal(names('b:has(+ i)'), 'b');
  });
  test('positions are recomputed after the tree changes', () => {
    const ul = doc().createElement('ul');
    ul.innerHTML = '<li>1</li><li>2</li>';
    assert.equal(ul.querySelector('li:first-child').textContent, '1');
    ul.firstChild.remove();
    assert.equal(ul.querySelector('li:first-child').textContent, '2');
  });
});

describe('window', () => {
  test('history returns to the loaded page and reports URL changes', () => {
    const urls: string[] = [];
    const { window: w } = new DomParser('', { href: 'http://a/x', onUrlChange: u => urls.push(u) });
    w.history.pushState({ n: 1 }, '', '/y');
    w.history.back();
    assert.equal(w.location.href, 'http://a/x');
    assert.equal(w.history.state, null);
    w.history.forward();
    assert.deepEqual(w.history.state, { n: 1 });
    assert.deepEqual(urls, ['http://a/y', 'http://a/x', 'http://a/y']);
  });

  test('CustomEvent takes an init object', () => {
    assert.equal(new (doc().defaultView.CustomEvent)('x', { detail: 5 }).detail, 5);
  });

  test('transient observer registrations expire without records', async () => {
    const d = doc();
    const mo = new d.defaultView.MutationObserver(() => {});
    mo.observe(d.body, { attributes: true, subtree: true });
    for (let i = 0; i < 10; i++) d.body.appendChild(d.createElement('p')).remove();
    await new Promise(r => setTimeout(r, 0));
    assert.equal(mo._transient.length, 0);
  });
});
