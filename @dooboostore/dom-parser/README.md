# @dooboostore/dom-parser

[![NPM version](https://img.shields.io/npm/v/@dooboostore/dom-parser.svg?color=cb3837&style=flat-square)](https://www.npmjs.com/package/@dooboostore/dom-parser)
[![Build and Test](https://github.com/dooboostore-develop/packages/actions/workflows/main.yaml/badge.svg?branch=main)](https://github.com/dooboostore-develop/packages/actions/workflows/main.yaml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](https://opensource.org/licenses/MIT)


A lightweight DOM parser for server-side HTML parsing and manipulation with full DOM API support.
Every behavior below is verified against real Chromium — 292 tests, all green, no jsdom.

---

## Features

-   **⚡ Server-Side DOM**: Complete DOM implementation for Node.js environments with no third-party dependencies
-   **🔍 CSS Selector Support**: Full `querySelector` and `querySelectorAll` with complex selectors support
-   **📦 Multi-Format**: Available as ESM, CJS, and UMD bundles for maximum compatibility
-   **🛡️ TypeScript**: Full TypeScript definitions included with JSDoc documentation
-   **🪶 Minimal Dependencies**: Depends only on `@dooboostore/core`; lightweight and fast, suitable for serverless environments
-   **🎯 HTML Templates**: Handles complex HTML templates, attributes, and custom elements
-   **🌳 DOM Traversal**: Built-in support for `TreeWalker` and `NodeIterator` for efficient tree navigation
-   **🎭 Custom Elements**: Full `customElements.define()` API for registering and using Web Components on the server
-   **📋 Standards Compliant**: Implements standard DOM APIs (querySelector, appendChild, innerHTML, etc.)
-   **🧪 Browser Parity**: Selector matching, IDL reflection, and serialization verified case-by-case against Chromium (see [Browser parity](#browser-parity) below)
-   **🌑 Declarative Shadow DOM**: `getHTML()` / `setHTMLUnsafe()` with declarative shadow root serialization for SSR pipelines
-   **💾 Memory Efficient**: Proper garbage collection with `destroy()` method for long-running processes

## Browser parity

Behavior is pinned against real Chromium (via Playwright), not against other emulators.
Each item below is a passing test, not an aspiration:

-   **Selectors**: sibling axes (`+`, `~`), `:has()` with anchor absolutization, explicit `:scope` binding to the query scope, absolute `:is()` / `:where()` / `:not()` contents inside `:has()`, `:nth-child(an+b of S)`, `of`-filtered counting, attribute operators (`=`, `~=`, `|=`, `^=`, `$=`, `*=`, `i` modifier) including the empty-value rules (`[a~=""]`, `[a^=""]`, `[a$=""]`, `[a*=""]` never match; `[a|=""]` keeps dash-list semantics)
-   **IDL reflection**: `select.size` / `select.multiple`, `option.value` / `option.text` (strip-and-collapse whitespace, script subtrees excluded), `form.elements` with spec form-owner association (`form=` attribute, no ancestor fallback on mismatch), `control.form`
-   **Null handling**: `innerHTML` / `innerText` / `textContent` setters clear on `null` and String()-coerce everything else, exactly like browsers
-   **Serialization**: SVG/MathML case preservation (`<path>`, not `<PATH>`), attribute escaping (`&`, `<`, `>`, non-breaking space), declarative shadow DOM round-trips

## Benchmarks

Measured against jsdom 27, happy-dom 20, linkedom 0.18 and cheerio 1.2 on Node 24 (same script, same machine, same run):

| | vs jsdom | vs happy-dom |
|---|---:|---:|
| Create + append 2000 nodes | **14x faster** | **21x faster** |
| Parse a 1 KB page | **30x faster** | **11x faster** |
| Parse a 147 KB page | **4.5x faster** | **3.8x faster** |
| Parse a 3 MB page | **4.2x faster** | **3.9x faster** |
| Memory per parsed ~100 KB document | **4.4x less** (5 MB vs 22 MB) | **9.7x less** (5 MB vs 49 MB) |
| Import + first parse | **4.7x faster** (48 ms vs 227 ms) | **2.6x faster** |
| `querySelectorAll('.item')` | **1.9x faster** | **7.6x faster** |

Against linkedom (the closest in size and speed), where dom-parser is ahead:

| | vs linkedom |
|---|---:|
| `innerHTML` set (1,000 `<li>`) | **69x faster** |
| Create + append 2000 nodes | **3.5x faster** |
| Parse a 3 MB page | **1.7x faster** |
| `querySelectorAll('.item')` / `'#sec-120 .cell'` | **2.0x / 1.5x faster** |
| Memory per parsed ~100 KB document | **1.4x less** |

```text
mutate: create+append 2000 nodes
  dom-parser  ████████████████████████████████  639  ▲
  cheerio     ██████████                        208
  linkedom    █████████                         181
  jsdom       ██                                45.3
  happy-dom   █                                 29.8

heap per parsed ~100 KB doc (KB)  (lower is better)
  dom-parser  ███                               5,026  ▲
  cheerio     ████                              5,719
  linkedom    █████                             6,963
  jsdom       ██████████████                    21,947
  happy-dom   ████████████████████████████████  48,979
```

Highlights: the fastest DOM mutation of the five libraries tested (3.1x to 21x), the lowest memory per document, and the fastest parse of large pages. That adds up to cheap SSR renders, many documents held in memory at once, and fast cold starts in serverless.

Full results, including the cases where other libraries are faster, methodology and caveats: [bench/RESULTS.md](./bench/RESULTS.md). Reproduce with `pnpm bench` inside `bench/`.

## Installation

```bash
# pnpm
pnpm add @dooboostore/dom-parser

# npm
npm install @dooboostore/dom-parser

# yarn
yarn add @dooboostore/dom-parser
```

## Command line

Query any page from the terminal — no install, no browser:

```bash
npx @dooboostore/dom-parser https://example.com "document.title"
# Example Domain

npx @dooboostore/dom-parser ./page.html "el = $('#x'); console.log(el.getAttribute('vv'))"
npx @dooboostore/dom-parser https://example.com "$$('a').map(a => a.href)" --json
curl -s https://example.com | npx @dooboostore/dom-parser - "$('h1').textContent"
```

- Source: a URL (Node 18+), a file, or `-` for stdin. Without a script the parsed HTML is printed.
- The script runs like a browser console: `document`, `window`, `location` … plus `$` (querySelector) and `$$` (querySelectorAll as an array). A single expression prints its value — elements as HTML, lists one per line; `--json` prints JSON.
- Scripts inside the page are not executed, so pages that build their content with client-side JavaScript (SPAs) show only what the server sent.

## Quick Start

### Basic HTML Parsing

```typescript
import { DomParser } from '@dooboostore/dom-parser';

const html = `
<!DOCTYPE html>
<html>
<head>
    <title>Test Page</title>
</head>
<body>
    <div id="app">
        <h1>Hello World</h1>
        <p class="content">This is a test paragraph.</p>
    </div>
</body>
</html>
`;

const parser = new DomParser(html);
const document = parser.document;

// Use standard DOM APIs
const title = document.querySelector('title');
console.log(title?.textContent); // "Test Page"

const app = document.getElementById('app');
console.log(app?.innerHTML); // Contains the div content
```

### Quick Setup with parseHTML Utility

```typescript
import { parseHTML } from '@dooboostore/dom-parser';

// Quick way to get window object for SSR
const window = parseHTML(html);
const document = window.document;

// Perfect for setting up global DOM
global.window = window;
global.document = document;
```

### Template Processing

```typescript
import { DomParser } from '@dooboostore/dom-parser';

// Parse HTML templates with complex attributes
const templateHtml = `
<div class="container">
    <button onclick="handleClick(data)" disabled="false">
        Click Me
    </button>
    <input value="user.name" placeholder="Enter name" />
</div>
`;

const parser = new DomParser(templateHtml);
const document = parser.document;

// Access and modify elements
const button = document.querySelector('button');
console.log(button?.getAttribute('onclick')); // "handleClick(data)"

const input = document.querySelector('input');
input?.setAttribute('value', 'new value');
```

## API Reference

### DomParser Class

#### Constructor
```typescript
new DomParser(html: string, options?: DomParserOptions)
```

Creates a new DOM parser instance with the provided HTML string.

**Parameters:**
- `html`: HTML string to parse
- `options`: Optional configuration object

**DomParserOptions:**
```typescript
interface DomParserOptions {
  href?: string;                              // Base URL for the document
  onUrlChange?: (url: string) => void;        // Called whenever the parsed document's `location.href` changes (e.g. from code running against the parsed DOM setting `location.href` or using history APIs)
  fetch?: typeof globalThis.fetch;             // Custom fetch implementation used by `window.fetch()` inside the parsed environment
}
```

#### Properties

- `document`: Returns the parsed document object with full DOM API support
- `window`: Returns the window object for server-side rendering compatibility

### parseHTML Utility Function

#### Function Signature
```typescript
parseHTML(html: string, options?: DomParserOptions): Window
```

A convenient utility function that creates a DomParser instance and returns the window object directly.

**Usage:**
```typescript
import { parseHTML } from '@dooboostore/dom-parser';

// Quick setup for SSR
const window = parseHTML('<html><body><h1>Hello</h1></body></html>');
const document = window.document;

// Set up globals
global.window = window;
global.document = document;

// Use DOM APIs immediately
const h1 = document.querySelector('h1');
console.log(h1?.textContent); // "Hello"
```

### Supported DOM APIs

- `document.querySelector()` / `document.querySelectorAll()`
- `document.getElementById()` / `document.getElementsByClassName()`
- `element.innerHTML` / `element.textContent`
- `element.setAttribute()` / `element.getAttribute()`
    -   `element.appendChild()` / `element.removeChild()`
    -   `form.elements` (spec form-owner association) / `control.form`
    -   `select.size` / `select.multiple`, `option.value` / `option.text`
    -   `element.getHTML()` / `element.setHTMLUnsafe()` (declarative shadow DOM)
- `document.createElement()` / `document.createTextNode()`
- `document.createDocumentFragment()`
- `NodeIterator` / `TreeWalker`
- CSS selector parsing with complex expressions
- Event handling and DOM manipulation
- Custom Element registration via `customElements.define()` (including customized built-ins via `is=""` and automatic upgrade of already-parsed elements)
- Basic SVG (`<svg>`, `<circle>`, `<rect>`) and MathML element recognition alongside 70+ standard HTML element tags


## Use Cases

### 🎯 HTML Processing & Manipulation

```typescript
import { DomParser } from '@dooboostore/dom-parser';

function processHtml(html: string) {
    const parser = new DomParser(html);
    const document = parser.document;
    
    // Modify the DOM
    const title = document.querySelector('title');
    if (title) {
        title.textContent = 'Processed Title';
    }
    
    // Add meta tags
    const head = document.querySelector('head');
    const meta = document.createElement('meta');
    meta.setAttribute('name', 'description');
    meta.setAttribute('content', 'Processed content');
    head?.appendChild(meta);
    
    return document.documentElement.outerHTML;
}
```

### 🔧 Server-Side Rendering (SSR)

```typescript
import { parseHTML } from '@dooboostore/dom-parser';

// Quick setup with parseHTML utility
const templateHtml = fs.readFileSync('template.html', 'utf8');
const window = parseHTML(templateHtml);

// Set up global DOM for SSR
global.document = window.document;
global.window = window;

// Now your components can use DOM APIs on the server
```

### 📧 Email Template Processing

```typescript
import { DomParser } from '@dooboostore/dom-parser';

function generateEmailHtml(userData: {name: string, orderId: string}) {
    const templateHtml = `
    <html>
    <body>
        <h1>Hello <span class="user-name"></span>!</h1>
        <p>Your order <strong class="order-id"></strong> has been confirmed.</p>
    </body>
    </html>
    `;
    
    const parser = new DomParser(templateHtml);
    const document = parser.document;
    
    // Inject data into the template
    document.querySelector('.user-name')!.textContent = userData.name;
    document.querySelector('.order-id')!.textContent = userData.orderId;
    
    return document.documentElement.outerHTML;
}
```

### 🌐 Web Scraping & Data Extraction

```typescript
import { DomParser } from '@dooboostore/dom-parser';
import { parseHTML } from '@dooboostore/dom-parser';

async function scrapeArticles(html: string) {
    const window = parseHTML(html);
    const document = window.document;
    
    const articles = [];
    const articleElements = document.querySelectorAll('article.post');
    
    articleElements.forEach(el => {
        const title = el.querySelector('h2')?.textContent || '';
        const author = el.querySelector('.author')?.textContent || '';
        const date = el.querySelector('.date')?.getAttribute('data-date') || '';
        
        articles.push({ title, author, date });
    });
    
    return articles;
}
```

### 🎭 Custom Element Registration

```typescript
import { parseHTML } from '@dooboostore/dom-parser';

const window = parseHTML('<html><body></body></html>');

// Define a custom element (extend the parsed window's HTMLElement)
class MyCustomElement extends (window as any).HTMLElement {
    connectedCallback() {
        this.innerHTML = '<p>Custom Element Works!</p>';
    }
}

// Register custom element
window.customElements.define('my-element', MyCustomElement);

// Create and use custom element
const doc = window.document;
const customEl = doc.createElement('my-element');
doc.body?.appendChild(customEl);

console.log(doc.body?.outerHTML);
// <body><my-element><p>Custom Element Works!</p></my-element></body>
```

### 🔍 Advanced DOM Traversal with TreeWalker

```typescript
import { parseHTML } from '@dooboostore/dom-parser';

const html = `
<div class="container">
    <h1>Title</h1>
    <section>
        <article>Item 1</article>
        <article>Item 2</article>
    </section>
</div>
`;

const window = parseHTML(html);
const document = window.document;

// Use TreeWalker for efficient traversal
const root = document.querySelector('.container');
const walker = document.createTreeWalker(
    root,
    window.NodeFilter.SHOW_ELEMENT,
    null
);

let node = walker.nextNode();
while (node) {
    console.log((node as Element).tagName, (node as Element).textContent);
    node = walker.nextNode();
}
```

### 🎨 DOM Fragment Creation & Batch Operations

```typescript
import { parseHTML } from '@dooboostore/dom-parser';

const window = parseHTML('<html><body></body></html>');
const document = window.document;

// Create a document fragment for efficient batch operations
const fragment = document.createDocumentFragment();

for (let i = 1; i <= 5; i++) {
    const li = document.createElement('li');
    li.textContent = `Item ${i}`;
    fragment.appendChild(li);
}

const ul = document.createElement('ul');
ul.appendChild(fragment);
document.body?.appendChild(ul);

console.log(document.body?.outerHTML);
// Creates <ul> with 5 <li> items (fragment prevents multiple reflows)
```

### 📋 HTML Validation & Cleanup

```typescript
import { DomParser } from '@dooboostore/dom-parser';

function sanitizeHtml(html: string): string {
    const parser = new DomParser(html);
    const document = parser.document;
    
    // Remove all scripts
    document.querySelectorAll('script').forEach(el => {
        el.parentNode?.removeChild(el);
    });
    
    // Remove event attributes
    const allElements = document.querySelectorAll('*');
    allElements.forEach(el => {
        Array.from(el.attributes || []).forEach(attr => {
            if (attr.name.startsWith('on')) {
                el.removeAttribute(attr.name);
            }
        });
    });
    
    return document.documentElement.outerHTML;
}
```

> This is a cleanup example, not a security boundary. The parser does not rebuild the tree exactly like a browser (implied end tags, SVG/MathML breakouts), so use a dedicated sanitizer such as DOMPurify for untrusted HTML.

---

## 🚀 Advanced Features

### Document Reloading

Update the parsed document with new HTML content without creating a new parser:

```typescript
import { DomParser } from '@dooboostore/dom-parser';

const parser = new DomParser('<html><body><h1>Original</h1></body></html>');

// Later, load new HTML
parser.loadHTML('<html><body><h2>Updated</h2></body></html>');

const title = parser.document.querySelector('h2');
console.log(title?.textContent); // "Updated"
```

### Memory Management

Properly clean up parser instances for long-running applications:

```typescript
import { DomParser } from '@dooboostore/dom-parser';

const parser = new DomParser(largeHtml);

// Process document
const results = processDocument(parser.document);

// Destroy when done to free memory
parser.destroy();
```

### Base URL Configuration

Set a base URL for relative URL resolution and API calls:

```typescript
import { DomParser } from '@dooboostore/dom-parser';

const parser = new DomParser(html, {
    href: 'https://example.com/page/'
});

console.log(parser.window.location.href); // "https://example.com/page/"
```

### CSS Selector Complexity

Supports complex CSS selectors for querying:

```typescript
import { parseHTML } from '@dooboostore/dom-parser';

const html = `
<div class="container">
    <article class="featured">
        <h2>Title</h2>
        <p class="summary">Summary text</p>
    </article>
    <article>
        <h2>Another</h2>
    </article>
</div>
`;

const window = parseHTML(html);
const doc = window.document;

// Complex selectors
const featured = doc.querySelector('article.featured > p.summary');
const allHeadings = doc.querySelectorAll('article > h2');
const byAttribute = doc.querySelectorAll('[class~="featured"]');

console.log(featured?.textContent); // "Summary text"
console.log(allHeadings.length); // 2
```

---

## Performance Characteristics

Measured on a reference run (Node 24, Apple Silicon, 500-element document, median of 21 runs):

-   **Parse**: ~3.7 ms — same rig: linkedom ~5.0 ms, jsdom ~20 ms
-   **Serialize** (`outerHTML`): ~1.1 ms
-   **querySelectorAll**: ~0.3 ms cached; cold unique selectors pay compile cost once, then cache
-   **No Third-Party Dependencies**: No jsdom, cheerio, or other heavyweight parsers — only `@dooboostore/core`
-   **Lightweight**: Suitable for microservices and serverless environments
-   **Memory Efficient**: Clean separation of concerns with proper garbage collection
-   **TreeWalker & NodeIterator**: Efficient DOM traversal without loading entire tree into memory

---

## DOM Node Classes Reference

### Core Classes

#### DomParser

Main class for parsing HTML strings and creating DOM environments.

```typescript
// Constructor
new DomParser(html: string, options?: DomParserOptions)

// Methods
get document(): Document              // Access the parsed document
get window(): Window                  // Access the window object
loadHTML(html: string): void          // Clear head/body and parse new HTML into the same document
parseHTML(html: string): void         // Parse HTML into the current document (used by the constructor)
destroy(): void                       // Destroy parser and free memory

// Options
interface DomParserOptions {
  href?: string;                          // Base URL for the document
  onUrlChange?: (url: string) => void;    // Fires when the parsed document's location.href changes
  fetch?: typeof globalThis.fetch;        // Custom fetch implementation for window.fetch()
}
```

#### parseHTML Utility

Quick utility function for SSR setup:

```typescript
const window = parseHTML(html, options?: DomParserOptions);
// Returns Window object directly
// window.document available immediately
```

### DOM Node Classes

The package provides TypeScript implementations of standard DOM interfaces. Exported from the root:

- **WindowBase**: The `window` implementation (location, history, navigator, `customElements`, `fetch`, DOM constructors)
- **DocumentBase**: Full Document implementation with `querySelector`, `getElementById`, `createElement`, etc.
- **NodeBase** / **ElementBase** / **HTMLElementBase**: Node, element (attribute management) and HTML element base classes
- **HTMLElement**: Standard HTML element class
- **DocumentFragmentBase**: Document fragments for batch operations
- **ShadowRootBase**: Shadow DOM support
- **ElementFactory**: Static `createElement(tagName, ownerDocument?)` plus `getSupportedTagNames()` (and HTML/SVG/MathML variants)

Text nodes (`TextBase`) and comments (`Comment`) are implemented internally and created via `document.createTextNode()` / `createComment()`.

### Advanced Interfaces

```typescript
// Importable from '@dooboostore/dom-parser'
NodeIterator     // Traverse DOM nodes sequentially (also returned by document.createNodeIterator())
NodeFilter       // Node-filtering constants (SHOW_ELEMENT, SHOW_TEXT, ...)
ParentNodeBase   // Base class implementing child-node management
ChildNodeBase    // Base class implementing parent/sibling navigation

// Not a top-level export — obtained via document.createTreeWalker(), not imported directly
TreeWalker       // Efficient DOM tree traversal with filters
```

---

## Comparison with Alternatives

### vs. JSDOM
- **dom-parser**: Lightweight, zero third-party dependencies, single-purpose; parses the reference 500-element document in ~3.7 ms
- **jsdom**: Full browser simulation, larger bundle, more overhead (~20 ms on the same document)

### vs. Cheerio
- **dom-parser**: Pure DOM API compatibility (`querySelector`, `form.elements`, IDL reflection), TypeScript, no jQuery wrapper needed
- **cheerio**: jQuery API syntax, familiar for jQuery users

### vs. Linked DOM
- **dom-parser**: Simpler core, focused on HTML parsing
- **Linked DOM**: More comprehensive library-level ecosystem

---

## Learn More

The detailed API documentation, including all supported DOM methods and usage examples, is available on our documentation website.


## License

This package is licensed under the [MIT License](https://opensource.org/licenses/MIT).