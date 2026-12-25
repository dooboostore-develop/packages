import { NodeClassRegistry } from './NodeClassRegistry';
import { ELEMENT_NODE, ATTRIBUTE_NODE, TEXT_NODE, CDATA_SECTION_NODE, ENTITY_REFERENCE_NODE, ENTITY_NODE, PROCESSING_INSTRUCTION_NODE, COMMENT_NODE, DOCUMENT_NODE, DOCUMENT_TYPE_NODE, DOCUMENT_FRAGMENT_NODE, NOTATION_NODE, DOCUMENT_POSITION_DISCONNECTED, DOCUMENT_POSITION_PRECEDING, DOCUMENT_POSITION_FOLLOWING, DOCUMENT_POSITION_CONTAINS, DOCUMENT_POSITION_CONTAINED_BY, DOCUMENT_POSITION_IMPLEMENTATION_SPECIFIC } from './Node';
import { NodeListOfImp } from './collection/NodeListOfImp';
import { GetRootNodeOptions } from './GetRootNodeOptions';
import { adjustNodeIteratorsOnRemove } from './NodeIterator';
import { coerceNullableString } from '../utils/coerce';
import { queueMutation, addTransientObservers, hasRegisteredObservers } from './MutationObserver';

// Simple DOMException class for error handling (mirrors ElementBase's;
// NodeBase cannot import it without creating a module cycle).
class DOMException extends Error {
  constructor(
    message: string,
    public name: string = 'DOMException'
  ) {
    super(message);
    this.name = name;
  }
}

/**
 * DOM pre-insertion validity, hierarchy part: inserting `node` into `parent`
 * would create a cycle exactly when `parent` is `node` itself or a
 * descendant of `node`. Browsers throw HierarchyRequestError instead of
 * corrupting (or infinitely looping over) the tree.
 */
function assertNoCycle(parent: any, node: any): void {
  // A childless node can only be its own ancestor (the common parse case).
  const hasChildren = node._childNodesInternal?.length > 0;
  for (let n = parent; n; n = hasChildren ? n._parentNodeInternal : null) {
    if (n === node) throw new DOMException('The new child is an ancestor of the parent', 'HierarchyRequestError');
  }
}

/**
 * Base implementation of the Node interface
 */
export abstract class NodeBase implements Node {
  // Node constants as instance properties
  static readonly ELEMENT_NODE = ELEMENT_NODE;
  static readonly ATTRIBUTE_NODE = ATTRIBUTE_NODE;
  static readonly TEXT_NODE = TEXT_NODE;
  static readonly CDATA_SECTION_NODE = CDATA_SECTION_NODE;
  static readonly ENTITY_REFERENCE_NODE = ENTITY_REFERENCE_NODE;
  static readonly ENTITY_NODE = ENTITY_NODE;
  static readonly PROCESSING_INSTRUCTION_NODE = PROCESSING_INSTRUCTION_NODE;
  static readonly COMMENT_NODE = COMMENT_NODE;
  static readonly DOCUMENT_NODE = DOCUMENT_NODE;
  static readonly DOCUMENT_TYPE_NODE = DOCUMENT_TYPE_NODE;
  static readonly DOCUMENT_FRAGMENT_NODE = DOCUMENT_FRAGMENT_NODE;
  static readonly NOTATION_NODE = NOTATION_NODE;
  static readonly DOCUMENT_POSITION_DISCONNECTED = DOCUMENT_POSITION_DISCONNECTED;
  static readonly DOCUMENT_POSITION_PRECEDING = DOCUMENT_POSITION_PRECEDING;
  static readonly DOCUMENT_POSITION_FOLLOWING = DOCUMENT_POSITION_FOLLOWING;
  static readonly DOCUMENT_POSITION_CONTAINS = DOCUMENT_POSITION_CONTAINS;
  static readonly DOCUMENT_POSITION_CONTAINED_BY = DOCUMENT_POSITION_CONTAINED_BY;
  static readonly DOCUMENT_POSITION_IMPLEMENTATION_SPECIFIC = DOCUMENT_POSITION_IMPLEMENTATION_SPECIFIC;

  ELEMENT_NODE: typeof ELEMENT_NODE;
  ATTRIBUTE_NODE: typeof ATTRIBUTE_NODE;
  TEXT_NODE: typeof TEXT_NODE;
  CDATA_SECTION_NODE: typeof CDATA_SECTION_NODE;
  ENTITY_REFERENCE_NODE: typeof ENTITY_REFERENCE_NODE;
  ENTITY_NODE: typeof ENTITY_NODE;
  PROCESSING_INSTRUCTION_NODE: typeof PROCESSING_INSTRUCTION_NODE;
  COMMENT_NODE: typeof COMMENT_NODE;
  DOCUMENT_NODE: typeof DOCUMENT_NODE;
  DOCUMENT_TYPE_NODE: typeof DOCUMENT_TYPE_NODE;
  DOCUMENT_FRAGMENT_NODE: typeof DOCUMENT_FRAGMENT_NODE;
  NOTATION_NODE: typeof NOTATION_NODE;
  DOCUMENT_POSITION_DISCONNECTED: typeof DOCUMENT_POSITION_DISCONNECTED;
  DOCUMENT_POSITION_PRECEDING: typeof DOCUMENT_POSITION_PRECEDING;
  DOCUMENT_POSITION_FOLLOWING: typeof DOCUMENT_POSITION_FOLLOWING;
  DOCUMENT_POSITION_CONTAINS: typeof DOCUMENT_POSITION_CONTAINS;
  DOCUMENT_POSITION_CONTAINED_BY: typeof DOCUMENT_POSITION_CONTAINED_BY;
  DOCUMENT_POSITION_IMPLEMENTATION_SPECIFIC: typeof DOCUMENT_POSITION_IMPLEMENTATION_SPECIFIC;
  // Internal properties (for Base class implementations)
  protected _childNodesInternal: NodeBase[] = [];
  public _parentNodeInternal: NodeBase | null = null; // Internal parent reference
  public _ownerDocument: Document | null = null; // Made public for ChildNodeBase access
  protected _nodeValue: string | null = null;
  protected _eventListeners: Array<{ type: string; listener: any; options?: any }> = [];

  constructor(
    public nodeType: number,
    public nodeName: string,
    ownerDocument?: Document | null
  ) {
    this._ownerDocument = ownerDocument || null;
  }

  addEventListener(type: string, listener: any, options?: any): void {
    this._eventListeners.push({
      type,
      listener: typeof listener === 'function' ? listener : listener?.handleEvent,
      options
    });
  }

  removeEventListener(type: string, listener: any, _options?: any): void {
    const targetListener = typeof listener === 'function' ? listener : listener?.handleEvent;
    this._eventListeners = this._eventListeners.filter(l => !(l.type === type && l.listener === targetListener));
  }

  dispatchEvent(event: any): boolean {
    // Simple implementation: only trigger listeners on this node (no bubbling for now)
    const type = typeof event === 'string' ? event : event.type;
    const listeners = this._eventListeners.filter(l => l.type === type);
    for (const l of listeners) {
      try {
        if (typeof l.listener === 'function') {
          l.listener.call(this, event);
        } else if (l.listener && typeof l.listener.handleEvent === 'function') {
          l.listener.handleEvent(event);
        }

        if (l.options?.once) {
          this.removeEventListener(type, l.listener, l.options);
        }
      } catch (e) {
        console.error(`Error in event listener for ${type}:`, e);
      }
    }
    return true;
  }

  // Node interface implementation
  get baseURI(): string {
    // 문서 주소, 문서에 <base href> 가 있으면 그 주소 (문서 주소 기준으로 푼 것)
    const doc: any = this._ownerDocument;
    const url: string = doc?.URL || '';
    const base = doc?.querySelector?.('base[href]');
    if (!base) return url;
    try {
      return new URL(base.getAttribute('href').trim(), url || undefined).href;
    } catch {
      return url;
    }
  }

  // External interface - returns proper Node interface types
  get childNodes(): NodeListOf<ChildNode> {
    return new NodeListOfImp<ChildNode>(this._childNodesInternal as unknown as ChildNode[]) as unknown as NodeListOf<ChildNode>;
  }

  get firstChild(): ChildNode | null {
    return this._childNodesInternal.length > 0 ? (this._childNodesInternal[0] as unknown as ChildNode) : null;
  }

  get lastChild(): ChildNode | null {
    const length = this._childNodesInternal.length;
    return length > 0 ? (this._childNodesInternal[length - 1] as unknown as ChildNode) : null;
  }

  get nextSibling(): ChildNode | null {
    if (!this._parentNodeInternal) return null;
    const siblings = this._parentNodeInternal._childNodesInternal;
    const index = this._findIndexInParent();
    return index !== -1 && index < siblings.length - 1 ? (siblings[index + 1] as unknown as ChildNode) : null;
  }

  get previousSibling(): ChildNode | null {
    if (!this._parentNodeInternal) return null;
    const siblings = this._parentNodeInternal._childNodesInternal;
    const index = this._findIndexInParent();
    return index > 0 ? (siblings[index - 1] as unknown as ChildNode) : null;
  }

  get parentNode(): ParentNode | null {
    return this._parentNodeInternal as unknown as ParentNode | null;
  }

  get parentElement(): HTMLElement | null {
    return this._parentNodeInternal && this._parentNodeInternal.nodeType === ELEMENT_NODE ? (this._parentNodeInternal as unknown as HTMLElement) : null;
  }

  get ownerDocument(): Document | null {
    return this._ownerDocument;
  }

  get isConnected(): boolean {
    let node: Node | null = this;
    while (node) {
      if (node.nodeType === DOCUMENT_NODE) return true;
      // Handle ShadowRoot traversal
      if (node.nodeType === DOCUMENT_FRAGMENT_NODE && (node as any).host) {
        node = (node as any).host;
        continue;
      }
      node = node.parentNode;
    }
    return false;
  }

  get nodeValue(): string | null {
    return this._nodeValue;
  }

  set nodeValue(value: string | null) {
    this._nodeValue = value;
  }

  get textContent(): string | null {
    if (this.nodeType === TEXT_NODE || this.nodeType === COMMENT_NODE) {
      // Text/Comment node values are stored decoded (entities are decoded
      // at parse time), so return them as-is. Comments never decode entities.
      return this._nodeValue;
    }

    let text = '';
    for (const child of this._childNodesInternal) {
      // Comments and processing instructions are not part of the text.
      if (child.nodeType === COMMENT_NODE || child.nodeType === PROCESSING_INSTRUCTION_NODE) continue;
      text += child.textContent ?? '';
    }
    return text;
  }

  set textContent(value: string | null) {
    // null clears (matches browsers); everything else is String()-coerced
    const text = coerceNullableString(value);
    this._removeAllChildren();
    // Store the literal string; escaping happens on serialization (innerHTML).
    if (text) this.appendChild(new NodeClassRegistry.TextBase(text, this._ownerDocument));
  }

  // Node methods - external interface uses Node types, internal uses NodeBase
  appendChild<T extends Node>(node: T): T {
    const nodeBase = node as any as NodeBase; // Internal cast

    // DOM pre-insertion validity: no cycles, before any mutation.
    assertNoCycle(this, nodeBase);

    // Special handling for DocumentFragment
    if (nodeBase.nodeType === DOCUMENT_FRAGMENT_NODE) {
      // When appending a DocumentFragment, move its children instead
      const fragment = nodeBase;

      // Move all children from fragment to this node
      while (fragment._childNodesInternal.length > 0) {
        const child = fragment._childNodesInternal[0];
        if (child) {
          fragment.removeChild(child);
          this.appendChild(child);
        }
      }

      return node;
    }

    if (nodeBase._parentNodeInternal) {
      nodeBase._parentNodeInternal.removeChild(nodeBase);
    }

    this._link(nodeBase, this._childNodesInternal.length);
    this._notifyConnected(nodeBase);
    return node;
  }

  /** Puts a detached node at `index`: links it, records the mutation and adopts it into this document. */
  private _link(node: NodeBase, index: number): void {
    const siblings = this._childNodesInternal;
    const previousSibling = siblings[index - 1] ?? null;
    const nextSibling = siblings[index] ?? null;
    if (nextSibling) siblings.splice(index, 0, node);
    else siblings.push(node);
    node._parentNodeInternal = this;
    if (hasRegisteredObservers()) queueMutation({
      type: 'childList', target: this, addedNodes: [node], removedNodes: [],
      previousSibling, nextSibling,
      attributeName: null, attributeNamespace: null, oldValue: null,
    });

    // Fast path: same-document inserts (the entire initial parse) need no walk —
    // every node already carries this document from creation.
    const newDocument = this._ownerDocument;
    if (node._ownerDocument && newDocument && node._ownerDocument !== newDocument) {
      const adopt = (n: any) => {
        const oldDocument = n._ownerDocument;
        n._ownerDocument = newDocument;
        if (oldDocument && oldDocument !== newDocument && n.nodeType === ELEMENT_NODE && typeof n.adoptedCallback === 'function') {
          n.adoptedCallback(oldDocument, newDocument);
        }
        for (const c of n._childNodesInternal || []) adopt(c);
      };
      adopt(node);
    } else if (node._ownerDocument == null && newDocument != null) {
      node._ownerDocument = newDocument;
    }
  }

  /** Upgrades custom elements and runs connectedCallback through a just-inserted subtree, if it is in a document. */
  private _notifyConnected(node: NodeBase): void {
    if (!this.isConnected) return;
    const doc = this._ownerDocument as any;
    const visit = (n: any) => {
      if (n.nodeType === ELEMENT_NODE) {
        // Upgrade custom element if it was created inertly
        if (n.constructor.name === 'HTMLElement' && n.tagName?.includes('-')) {
          doc?.defaultView?.customElements?.upgrade?.(n);
        }
        if (typeof n.connectedCallback === 'function') {
          if (doc?._isParsingHTML) {
            // HTML 문자열 파싱 중에는 DOM 트리에 부착만 하고 콜백은 파싱이 100% 끝나면 실행되도록 지연시킵니다!
            // 그래야 속성(attributes)이나 자식(childNodes)이 없는 상태에서 불리는 버그를 막을 수 있습니다.
            (doc._connectedCallbackQueue ??= []).push(() => n.connectedCallback());
          } else {
            n.connectedCallback();
          }
        }
      }
      for (const c of n._childNodesInternal || []) visit(c);
    };
    visit(node);
  }

  removeChild<T extends Node>(child: T): T {
    const childBase = child as any as NodeBase; // Internal cast
    const index = this._findChildIndex(childBase);
    if (index === -1) {
      throw new DOMException('Node not found', 'NotFoundError');
    }

    // DOM Standard "remove a node": adjust live NodeIterators whose
    // reference is the removed node (or its descendant) BEFORE unlinking,
    // so traversal continues instead of dead-ending on the detached node.
    adjustNodeIteratorsOnRemove(childBase);
    // DOM "remove" steps: keep reporting mutations inside the detached
    // subtree until the next delivery.
    addTransientObservers(childBase);

    const wasConnected = childBase.isConnected;
    const prevSibling = index > 0 ? this._childNodesInternal[index - 1] : null;
    const nextSibling = index + 1 < this._childNodesInternal.length ? this._childNodesInternal[index + 1] : null;

    this._childNodesInternal.splice(index, 1);
    childBase._parentNodeInternal = null;
    if (hasRegisteredObservers()) queueMutation({
      type: 'childList', target: this, addedNodes: [], removedNodes: [childBase],
      previousSibling: prevSibling ?? null, nextSibling: nextSibling ?? null,
      attributeName: null, attributeNamespace: null, oldValue: null,
    });

    if (wasConnected) this._notifyDisconnected(childBase);
    return child;
  }

  /** Empties this node in one step (one mutation record), instead of shifting the child list once per child. */
  protected _removeAllChildren(): void {
    const removed = this._childNodesInternal;
    if (removed.length === 0) return;
    const wasConnected = this.isConnected;
    for (const child of removed) {
      adjustNodeIteratorsOnRemove(child);
      addTransientObservers(child);
    }
    this._childNodesInternal = [];
    for (const child of removed) child._parentNodeInternal = null;
    if (hasRegisteredObservers()) queueMutation({
      type: 'childList', target: this, addedNodes: [], removedNodes: removed,
      previousSibling: null, nextSibling: null,
      attributeName: null, attributeNamespace: null, oldValue: null,
    });
    if (wasConnected) for (const child of removed) this._notifyDisconnected(child);
  }

  private _notifyDisconnected(node: any): void {
    if (node.nodeType === ELEMENT_NODE && typeof node.disconnectedCallback === 'function') node.disconnectedCallback();
    for (const child of node._childNodesInternal || []) this._notifyDisconnected(child);
  }

  insertBefore<T extends Node>(node: T, child: Node | null): T {
    const nodeBase = node as any as NodeBase; // Internal cast
    const childBase = child as any as NodeBase; // Internal cast

    // DOM pre-insertion validity: hierarchy first (no cycles), then reference.
    assertNoCycle(this, nodeBase);
    if (child === null) {
      return this.appendChild(node);
    }
    if (this._findChildIndex(childBase) === -1) {
      throw new DOMException('Reference node not found', 'NotFoundError');
    }
    if (nodeBase === childBase) return node; // already in place

    // A DocumentFragment moves its children: link them all, then run callbacks.
    const isFragment = nodeBase.nodeType === DOCUMENT_FRAGMENT_NODE;
    const nodes = isFragment ? [...nodeBase._childNodesInternal] : [nodeBase];
    for (const n of nodes) n._parentNodeInternal?.removeChild(n);
    // Looked up after the removals: moving a node within this parent shifts it.
    let index = this._findChildIndex(childBase);
    for (const n of nodes) this._link(n, index++);
    for (const n of nodes) this._notifyConnected(n);
    return node;
  }

  replaceChild<T extends Node>(node: Node, child: T): T {
    if ((node as Node) === child && this._findChildIndex(child as any) !== -1) return child;
    this.insertBefore(node, child);
    this.removeChild(child);
    return child;
  }

  cloneNode(deep?: boolean): Node {
    // Basic clone implementation - would need to be overridden by specific node types
    throw new Error('cloneNode must be implemented by subclasses');
  }

  hasChildNodes(): boolean {
    return this._childNodesInternal.length > 0;
  }

  contains(other: Node | null): boolean {
    if (!other || other === this) return other === this;

    let node: Node | null = other;
    while (node) {
      if (node.parentNode === (this as unknown as ParentNode)) return true;
      node = node.parentNode;
    }
    return false;
  }

  compareDocumentPosition(other: Node): number {
    if (this === other) return 0;

    const otherBase = other as any as NodeBase;

    // Check if nodes are disconnected (not in same tree)
    const thisRoot = this.getRootNode();
    const otherRoot = otherBase.getRootNode();
    if (thisRoot !== otherRoot) {
      return DOCUMENT_POSITION_DISCONNECTED;
    }

    // Check containment relationships
    if (this.contains(other)) return DOCUMENT_POSITION_CONTAINED_BY;
    if (other.contains(this)) return DOCUMENT_POSITION_CONTAINS;

    // Find document order by traversing up to common ancestor
    const thisAncestors = this._getAncestors();
    const otherAncestors = otherBase._getAncestors();

    // Find common ancestor
    let commonAncestor: NodeBase | null = null;
    for (let i = 0; i < thisAncestors.length; i++) {
      if (otherAncestors.includes(thisAncestors[i])) {
        commonAncestor = thisAncestors[i];
        break;
      }
    }

    if (!commonAncestor) {
      return DOCUMENT_POSITION_DISCONNECTED;
    }

    // Compare positions within common ancestor
    const thisChild = this._getChildInAncestor(commonAncestor);
    const otherChild = otherBase._getChildInAncestor(commonAncestor);

    if (thisChild && otherChild && commonAncestor._childNodesInternal) {
      const thisIndex = commonAncestor._childNodesInternal.indexOf(thisChild);
      const otherIndex = commonAncestor._childNodesInternal.indexOf(otherChild);

      if (thisIndex < otherIndex) {
        return DOCUMENT_POSITION_FOLLOWING;
      } else if (thisIndex > otherIndex) {
        return DOCUMENT_POSITION_PRECEDING;
      }
    }

    return DOCUMENT_POSITION_DISCONNECTED;
  }

  getRootNode(options?: GetRootNodeOptions): Node {
    let root: Node = this;
    while (root.parentNode) {
      root = root.parentNode;
    }
    // Handle composed option for crossing shadow boundaries
    if (options?.composed && root.nodeType === DOCUMENT_FRAGMENT_NODE && (root as any).host) {
      return (root as any).host.getRootNode(options);
    }
    return root;
  }

  isEqualNode(otherNode: Node | null): boolean {
    if (!otherNode) return false;
    if (this === otherNode) return true;
    if (this.nodeType !== otherNode.nodeType) return false;
    if (this.nodeName !== otherNode.nodeName) return false;
    return true; // Simplified comparison
  }

  isSameNode(otherNode: Node | null): boolean {
    return this === otherNode;
  }

  isDefaultNamespace(namespace: string | null): boolean {
    // Simplified implementation
    return namespace === null || namespace === 'http://www.w3.org/1999/xhtml';
  }

  lookupNamespaceURI(prefix: string | null): string | null {
    // Simplified implementation
    if (prefix === null || prefix === '') {
      return 'http://www.w3.org/1999/xhtml';
    }
    return null;
  }

  lookupPrefix(namespace: string | null): string | null {
    // Simplified implementation
    return null;
  }

  normalize(): void {
    // Merge adjacent text nodes
    for (let i = this._childNodesInternal.length - 1; i >= 0; i--) {
      const child = this._childNodesInternal[i];
      if (child && child.nodeType === TEXT_NODE) {
        const nextSibling = child.nextSibling;
        if (nextSibling && nextSibling.nodeType === TEXT_NODE) {
          child.nodeValue = (child.nodeValue || '') + (nextSibling.nodeValue || '');
          this.removeChild(nextSibling);
        }
      }
    }
  }

  // Helper methods
  private _findIndexInParent(): number {
    if (!this._parentNodeInternal) return -1;
    return this._parentNodeInternal._childNodesInternal.indexOf(this);
  }

  private _findChildIndex(child: NodeBase): number {
    return this._childNodesInternal.indexOf(child);
  }

  private _getAncestors(): NodeBase[] {
    const ancestors: NodeBase[] = [];
    let current: NodeBase | null = this._parentNodeInternal;
    while (current) {
      ancestors.push(current);
      current = current._parentNodeInternal;
    }
    return ancestors;
  }

  private _getChildInAncestor(ancestor: NodeBase): NodeBase | null {
    let current: NodeBase = this;
    while (current._parentNodeInternal && current._parentNodeInternal !== ancestor) {
      current = current._parentNodeInternal;
    }
    return current._parentNodeInternal === ancestor ? current : null;
  }
}
