import { elementNamespaceForTag, childNamespaceForElement, HTML_NAMESPACE, HTML_RAW_TEXT_TAGS, HTML_RCDATA_TAGS } from './utils/namespaces';

/**
 * Single-pass HTML parsing shared by the full-document parser (DomParser)
 * and the fragment parser (ElementBase.parseAndAppendHTML / innerHTML).
 *
 * Previously these were two independent loops that drifted apart
 * (tag-open checks, quote-aware tag ends, raw-text elements, template
 * inertness, whitespace handling). Every behavioral difference found during
 * the unification was verified against real browsers via Playwright, and
 * the unified version implements the browser behavior in all cases.
 */

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

/** Elements deeper than this become siblings instead (same cap as Chromium), so hostile nesting cannot overflow the stack. */
const MAX_DEPTH = 512;

// HTML 4 named character references. Names for U+00A0..U+00FF in code point order, then the rest.
// ponytail: 252 of HTML5's 2,231 names; anything else stays literal text (safe). Add names here if one is missed.
const LATIN1 = 'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml';
const OTHERS = "amp& lt< gt> quot\" apos' OElig\u0152 oelig\u0153 Scaron\u0160 scaron\u0161 Yuml\u0178 fnof\u0192 circ\u02C6 tilde\u02DC " +
  'Alpha\u0391 Beta\u0392 Gamma\u0393 Delta\u0394 Epsilon\u0395 Zeta\u0396 Eta\u0397 Theta\u0398 Iota\u0399 Kappa\u039A Lambda\u039B Mu\u039C Nu\u039D Xi\u039E Omicron\u039F Pi\u03A0 Rho\u03A1 Sigma\u03A3 Tau\u03A4 Upsilon\u03A5 Phi\u03A6 Chi\u03A7 Psi\u03A8 Omega\u03A9 ' +
  'alpha\u03B1 beta\u03B2 gamma\u03B3 delta\u03B4 epsilon\u03B5 zeta\u03B6 eta\u03B7 theta\u03B8 iota\u03B9 kappa\u03BA lambda\u03BB mu\u03BC nu\u03BD xi\u03BE omicron\u03BF pi\u03C0 rho\u03C1 sigmaf\u03C2 sigma\u03C3 tau\u03C4 upsilon\u03C5 phi\u03C6 chi\u03C7 psi\u03C8 omega\u03C9 thetasym\u03D1 upsih\u03D2 piv\u03D6 ' +
  'ensp\u2002 emsp\u2003 thinsp\u2009 zwnj\u200C zwj\u200D lrm\u200E rlm\u200F ndash\u2013 mdash\u2014 lsquo\u2018 rsquo\u2019 sbquo\u201A ldquo\u201C rdquo\u201D bdquo\u201E dagger\u2020 Dagger\u2021 bull\u2022 hellip\u2026 permil\u2030 prime\u2032 Prime\u2033 lsaquo\u2039 rsaquo\u203A oline\u203E frasl\u2044 euro\u20AC image\u2111 weierp\u2118 real\u211C trade\u2122 alefsym\u2135 ' +
  'larr\u2190 uarr\u2191 rarr\u2192 darr\u2193 harr\u2194 crarr\u21B5 lArr\u21D0 uArr\u21D1 rArr\u21D2 dArr\u21D3 hArr\u21D4 forall\u2200 part\u2202 exist\u2203 empty\u2205 nabla\u2207 isin\u2208 notin\u2209 ni\u220B prod\u220F sum\u2211 minus\u2212 lowast\u2217 radic\u221A prop\u221D infin\u221E ang\u2220 and\u2227 or\u2228 cap\u2229 cup\u222A int\u222B there4\u2234 sim\u223C cong\u2245 asymp\u2248 ne\u2260 equiv\u2261 le\u2264 ge\u2265 sub\u2282 sup\u2283 nsub\u2284 sube\u2286 supe\u2287 oplus\u2295 otimes\u2297 perp\u22A5 sdot\u22C5 lceil\u2308 rceil\u2309 lfloor\u230A rfloor\u230B lang\u27E8 rang\u27E9 loz\u25CA spades\u2660 clubs\u2663 hearts\u2665 diams\u2666';
const ENTITIES = new Map<string, string>([
  ...LATIN1.split(' ').map((name, i): [string, string] => [name, String.fromCharCode(0xa0 + i)]),
  ...OTHERS.split(' ').map((e): [string, string] => [e.slice(0, -1), e.slice(-1)]),
]);

export function decodeHTMLEntities(str: string): string {
  if (!str.includes('&')) return str;
  return str.replace(/&(?:#[xX]([0-9a-fA-F]+)|#([0-9]+)|([a-zA-Z][a-zA-Z0-9]*));/g, (entity, hex, dec, name) => {
    if (name) return ENTITIES.get(name) ?? entity;
    const code = hex ? parseInt(hex, 16) : parseInt(dec, 10);
    // NUL, surrogates and out-of-range references become U+FFFD like browsers.
    return code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? '\uFFFD' : String.fromCodePoint(code);
  });
}

/** HTML whitespace: TAB, LF, FF, CR, space (narrower than JS `\s`). */
function isSpace(code: number): boolean {
  return code === 32 || code === 10 || code === 9 || code === 13 || code === 12;
}

function isLetter(code: number): boolean {
  return (code >= 97 && code <= 122) || (code >= 65 && code <= 90);
}

interface ScannedTag {
  name: string;
  /** Decoded values keyed by lower-cased name; the first duplicate wins. */
  attributes: Map<string, string>;
  selfClosing: boolean;
  /** Index just past ">". */
  end: number;
}

/**
 * Tokenizes one tag whose name starts at `pos` (WHATWG "tag name" through
 * "after attribute value" states). Returns null when the input ends inside
 * the tag — browsers drop such a tag.
 */
function scanTag(html: string, pos: number, decode: (s: string) => string): ScannedTag | null {
  const len = html.length;
  const nameStart = pos;
  let code = html.charCodeAt(pos);
  while (pos < len && code !== 62 /* > */ && code !== 47 /* / */ && !isSpace(code)) code = html.charCodeAt(++pos);
  const name = html.substring(nameStart, pos);
  const attributes = new Map<string, string>();

  while (pos < len) {
    code = html.charCodeAt(pos);
    if (code === 62) return { name, attributes, selfClosing: html.charCodeAt(pos - 1) === 47, end: pos + 1 };
    if (code === 47 || isSpace(code)) {
      pos++;
      continue;
    }

    const attrStart = pos;
    // A leading "=" belongs to the name per spec, but setAttribute() rejects it: drop it.
    if (code === 61) code = html.charCodeAt(++pos);
    const keyStart = pos;
    while (pos < len && code !== 61 /* = */ && code !== 62 && code !== 47 && !isSpace(code)) code = html.charCodeAt(++pos);
    const key = html.substring(keyStart, pos).toLowerCase();
    while (pos < len && isSpace(html.charCodeAt(pos))) pos++;

    let value = '';
    if (html.charCodeAt(pos) === 61 && pos > attrStart) {
      pos++;
      while (pos < len && isSpace(html.charCodeAt(pos))) pos++;
      code = html.charCodeAt(pos);
      if (code === 34 /* " */ || code === 39 /* ' */) {
        const close = html.indexOf(code === 34 ? '"' : "'", pos + 1);
        if (close === -1) return null;
        value = html.substring(pos + 1, close);
        pos = close + 1;
        // `a=""/>`: the slash after a quoted value is still seen by the loop above.
      } else {
        const valueStart = pos;
        while (pos < len && code !== 62 && !isSpace(code)) code = html.charCodeAt(++pos);
        value = html.substring(valueStart, pos);
        if (code === 62 && pos < len) {
          // The value may end in "/" (href=/foo/): that is not a self-closing tag.
          if (key && !attributes.has(key)) attributes.set(key, decode(value));
          return { name, attributes, selfClosing: false, end: pos + 1 };
        }
      }
    }
    if (key && !attributes.has(key)) attributes.set(key, decode(value));
  }
  return null;
}

/** Matches the end tag of a raw-text element: `</name` in any case, followed by whitespace, "/" or ">". */
const RAW_END_TAGS = new Map(
  [...HTML_RAW_TEXT_TAGS, ...HTML_RCDATA_TAGS].map((tag): [string, RegExp] => [tag, new RegExp(`</${tag}(?=[\\t\\n\\f\\r />])`, 'gi')])
);

/** True when the first tag of the document (after whitespace, comments and doctype) is `<html>`. */
export function startsWithHtmlTag(html: string): boolean {
  let pos = 0;
  for (;;) {
    while (pos < html.length && /\s/.test(html[pos])) pos++;
    if (html.startsWith('<!--', pos)) pos = scanComment(html, pos).end;
    else if (html.startsWith('<!', pos) || html.startsWith('<?', pos)) {
      const close = html.indexOf('>', pos);
      if (close === -1) return false;
      pos = close + 1;
    } else return /^<html[\s/>]/i.test(html.substring(pos, pos + 6));
  }
}

/** Reads the comment opening at `pos` (`<!--`). Unterminated comments run to the end of input, like browsers. */
function scanComment(html: string, pos: number): { data: string; end: number } {
  const start = pos + 4;
  if (html.startsWith('>', start)) return { data: '', end: start + 1 };
  if (html.startsWith('->', start)) return { data: '', end: start + 2 };
  const endRe = /--!?>/g;
  endRe.lastIndex = start;
  const match = endRe.exec(html);
  if (!match) return { data: html.substring(start), end: html.length };
  return { data: html.substring(start, match.index), end: match.index + match[0].length };
}

/**
 * Hooks that adapt the shared scanner to each call site. Both callers used
 * to carry their own copy of this loop; the only intentional behavioral
 * differences left are the ones carried here (inert flag and how nodes get
 * constructed).
 */
export interface HtmlParseContext {
  /** Owner document for created nodes. */
  ownerDocument: any;
  /** Decode HTML entities in text/attribute values. */
  decode: (s: string) => string;
  createText(data: string): any;
  createComment(data: string): any;
  createElement(tagName: string, namespaceURI: string | null, options: any): any;
  /** Creates a DocumentType node (document-level parses only). */
  createDocumentType?(name: string, publicId: string, systemId: string): any;
  appendChild(parent: any, child: any): void;
  /** Forwarded to the `is` options as `inert` (innerHTML path only). */
  inert?: boolean;
  /** Whether `<template>` content parses inert. */
  templateInert?: boolean;
}

/**
 * Applies scanned attributes with IDL synchronization and custom-element
 * callback handling shared by both call sites.
 */
function applyAttributes(attributes: Map<string, string>, element: any): void {
  for (const [name, value] of attributes) {
    const oldValue = element.getAttribute(name);
    // Always route through setAttribute: subclasses sync their IDL fields
    // (input.value/type/checked, etc.) inside their setAttribute override,
    // which the constructor's direct map injection bypasses.
    element.setAttribute(name, value);
    // Values match: pre-populated during construction, so setAttribute saw no
    // change; fire the initial-parse callback once here.
    if (oldValue === value && typeof element.attributeChangedCallback === 'function') {
      const observedAttributes = element.constructor.observedAttributes || [];
      if (observedAttributes.includes(name)) element.attributeChangedCallback(name, null, value);
    }
  }
}

/**
 * Merge character data into the previous Text sibling instead of spawning
 * a new Text node ("insert a character"), so entities and bogus "<" runs
 * stay in a single node like browsers produce.
 */
function appendText(parent: any, rawText: string, ctx: HtmlParseContext, raw: boolean = false): void {
  if (!rawText) return;
  // Raw-text content (HTML style/script) is stored literally: no entity
  // decoding, matching browsers. Everything else decodes.
  const text = raw ? rawText : ctx.decode(rawText);
  const last = (parent as any).lastChild as any;
  if (last && last.nodeType === 3 && typeof last.appendData === 'function') {
    last.appendData(text);
    return;
  }
  const node = ctx.createText(text);
  if (node) ctx.appendChild(parent, node);
}

/**
 * Splits a doctype body (`html`, `html PUBLIC "p" "s"`, `html SYSTEM "s"`)
 * into name/publicId/systemId the way browsers expose it on DocumentType.
 */
export function parseDoctypeBody(body: string): { name: string; publicId: string; systemId: string } {
  const trimmed = body.trim();
  const name = trimmed.split(/\s+/, 1)[0] ?? '';
  const rest = trimmed.slice(name.length).trim();

  const publicMatch = /^PUBLIC\s+(["'])(.*?)\1(?:\s+(["'])(.*?)\3)?/i.exec(rest);
  if (publicMatch) {
    return { name, publicId: publicMatch[2] ?? '', systemId: publicMatch[4] ?? '' };
  }
  const systemMatch = /^SYSTEM\s+(["'])(.*?)\1/i.exec(rest);
  if (systemMatch) {
    return { name, publicId: '', systemId: systemMatch[2] ?? '' };
  }
  return { name, publicId: '', systemId: '' };
}

/**
 * Single-pass HTML parser: scans `html` forward exactly once starting at
 * `pos`, appending nodes to `parent`. Stops after consuming this level's
 * `</stopTag>` (returns the position past it) or at end of input.
 */
export function parseNodes(
  html: string,
  pos: number,
  parent: any,
  parentNS: string | null,
  stopTag: string | null,
  ctx: HtmlParseContext,
  depth: number = 0
): number {
  // NUL is never valid in names or text; browsers read it as U+FFFD.
  if (depth === 0 && html.includes('\0')) html = html.replace(/\0/g, '\uFFFD');
  const len = html.length;
  const isForeign = !!parentNS && parentNS !== HTML_NAMESPACE;

  while (pos < len) {
    const tagStart = html.indexOf('<', pos);

    // Per HTML spec ("insert a character"), character references are
    // decoded at parse time so Text.data holds decoded text.
    if (tagStart === -1) {
      appendText(parent, html.substring(pos), ctx);
      return len;
    }
    if (tagStart > pos) appendText(parent, html.substring(pos, tagStart), ctx);

    const next = html.charCodeAt(tagStart + 1);

    if (next === 33 /* ! */) {
      if (html.startsWith('--', tagStart + 2)) {
        const { data, end } = scanComment(html, tagStart);
        ctx.appendChild(parent, ctx.createComment(data));
        pos = end;
        continue;
      }
      if (isForeign && html.startsWith('[CDATA[', tagStart + 2)) {
        const close = html.indexOf(']]>', tagStart + 9);
        appendText(parent, html.substring(tagStart + 9, close === -1 ? len : close), ctx, true);
        pos = close === -1 ? len : close + 3;
        continue;
      }
    }

    // `<!…>`, `<?…>` and `</` + non-letter run to the first ">": a doctype
    // or a bogus comment.
    const closing = next === 47 /* / */;
    if (next === 33 || next === 63 /* ? */ || (closing && tagStart + 2 < len && !isLetter(html.charCodeAt(tagStart + 2)))) {
      const close = html.indexOf('>', tagStart + 2);
      const body = html.substring(tagStart + (next === 63 ? 1 : 2), close === -1 ? len : close);
      pos = close === -1 ? len : close + 1;
      if (next === 33 && /^doctype/i.test(body)) {
        // Kept as a DocumentType child of the document; ignored elsewhere.
        if (ctx.createDocumentType) {
          const parsed = parseDoctypeBody(body.slice(7));
          const node = ctx.createDocumentType(parsed.name, parsed.publicId, parsed.systemId);
          if (node) ctx.appendChild(parent, node);
        }
      } else if (body || !closing) {
        ctx.appendChild(parent, ctx.createComment(body));
      }
      continue;
    }

    // "<3", "< ", "<>" ... are not tags (tag open state): emit "<" as text.
    if (!closing && !isLetter(next)) {
      appendText(parent, '<', ctx);
      pos = tagStart + 1;
      continue;
    }

    const tag = scanTag(html, tagStart + (closing ? 2 : 1), ctx.decode);
    if (!tag) return len;
    pos = tag.end;
    const tagName = tag.name;
    const lowerTagName = tagName.toLowerCase();

    if (closing) {
      // End of this element's content only when the tag matches; stray
      // closing tags are ignored.
      if (lowerTagName === stopTag) return pos;
      continue;
    }

    // Create element in the correct namespace: <svg>/<math> switch to
    // their foreign namespace, everything else inherits the parent context.
    // Per the DOM spec, tagName is upper-cased for HTML elements only,
    // so SVG elements keep their qualified names (issue #15).
    const elementNS = elementNamespaceForTag(tagName, parentNS);
    const elementOptions: any = { inert: ctx.inert, namespaceURI: elementNS };
    const is = tag.attributes.get('is');
    if (is) elementOptions.is = is;
    if (tag.attributes.size > 0) elementOptions.parsedAttributes = tag.attributes;
    const element = ctx.createElement(tagName, elementNS, elementOptions);

    // Append to parent FIRST so parentElement/ownerDocument are available
    // during attributeChangedCallback and child parsing can find ancestors.
    ctx.appendChild(parent, element);
    applyAttributes(tag.attributes, element);

    // `<x/>` closes any element here, not just void/foreign ones: templates rely on it.
    if (tag.selfClosing || VOID_TAGS.has(lowerTagName)) continue;

    const isHtml = !elementNS || elementNS === HTML_NAMESPACE;
    if (isHtml && (lowerTagName === 'pre' || lowerTagName === 'textarea' || lowerTagName === 'listing')) {
      // A newline right after the start tag is not content.
      if (html.startsWith('\r\n', pos)) pos += 2;
      else if (html.charCodeAt(pos) === 10) pos++;
    }

    // Raw-text elements hold literal text up to their end tag; <title> and
    // <textarea> do too, but decode entities. HTML namespace only: in
    // SVG/MathML these are normal elements (verified against Chromium).
    const rawEnd = isHtml ? RAW_END_TAGS.get(lowerTagName) : undefined;
    if (rawEnd) {
      rawEnd.lastIndex = pos;
      const match = rawEnd.exec(html);
      const contentEnd = match ? match.index : len;
      appendText(element, html.substring(pos, contentEnd), ctx, HTML_RAW_TEXT_TAGS.has(lowerTagName));
      pos = match ? (scanTag(html, contentEnd + 2, ctx.decode)?.end ?? len) : len;
      continue;
    }

    // Too deep: leave the element empty and keep adding to the current parent.
    if (depth >= MAX_DEPTH) continue;

    // Integration points (<foreignObject>, <title>, <mi> ...) go back to the
    // HTML namespace; otherwise children inherit this element's.
    const childNS = childNamespaceForElement(tagName, elementNS);
    if (lowerTagName === 'template') {
      // For template elements, parse content into the content fragment.
      // Content may stay inert (matching innerHTML semantics).
      const templateCtx = { ...ctx, inert: ctx.templateInert ?? ctx.inert };
      pos = parseNodes(html, pos, (element as any).content ?? element, childNS, 'template', templateCtx, depth + 1);
    } else {
      pos = parseNodes(html, pos, element, childNS, lowerTagName, ctx, depth + 1);
    }
  }
  return pos;
}
