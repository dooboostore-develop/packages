import { ChildNodeBase } from './ChildNodeBase';
import { HTMLCollectionImp } from './collection/HTMLCollectionImp';
import { NodeListOfImp } from './collection/NodeListOfImp';
import { DOCUMENT_NODE, ELEMENT_NODE } from './Node';
import { NodeClassRegistry } from './NodeClassRegistry';
import { TextBase } from './TextBase';
import { createMatcher } from '../utils/selector/factory';
import { assertValidSelector } from '../utils/selector/validate';

/**
 * Base implementation of the ParentNode interface
 */
export abstract class ParentNodeBase extends ChildNodeBase implements ParentNode {

    // ParentNode interface implementation
    get childElementCount(): number {
        let count = 0;
        for (const child of this._childNodesInternal) {
            if (child && child.nodeType === ELEMENT_NODE) {
                count++;
            }
        }
        return count;
    }

    get children(): HTMLCollection {
        const elements: Element[] = [];
        for (const child of this._childNodesInternal) {
            if (child && child.nodeType === ELEMENT_NODE) {
                elements.push(child as unknown as Element);
            }
        }
        return new HTMLCollectionImp(elements) as unknown as HTMLCollection;
    }

    get firstElementChild(): Element | null {
        for (const child of this._childNodesInternal) {
            if (child && child.nodeType === ELEMENT_NODE) {
                return child as unknown as Element;
            }
        }
        return null;
    }

    get lastElementChild(): Element | null {
        for (let i = this._childNodesInternal.length - 1; i >= 0; i--) {
            const child = this._childNodesInternal[i];
            if (child && child.nodeType === ELEMENT_NODE) {
                return child as unknown as Element;
            }
        }
        return null;
    }

    append(...nodes: (Node | string)[]): void {
        for (const node of nodes) {
            if (typeof node === 'string') {
                const textNode = new TextBase(node, this._ownerDocument);
                this.appendChild(textNode as unknown as Node);
            } else {
                this.appendChild(node);
            }
        }
    }

    prepend(...nodes: (Node | string)[]): void {
        // Gather first: one of the nodes may be the current first child.
        const fragment = new NodeClassRegistry.DocumentFragmentBase(this._ownerDocument);
        fragment.append(...nodes);
        this.insertBefore(fragment, this.firstChild);
    }

    replaceChildren(...nodes: (Node | string)[]): void {
        this._removeAllChildren();

        // Add new nodes
        this.append(...nodes);
    }

    // Query selector implementation
    querySelector<E extends Element>(selectors: string): E | null {
        return this._find(this._selectorTest(selectors)) as E | null;
    }

    querySelectorAll<E extends Element = Element>(selectors: string): NodeListOf<E> {
        return new NodeListOfImp<E>(this._collect(this._selectorTest(selectors)) as E[]) as unknown as NodeListOf<E>;
    }

    private _selectorTest(selectors: string): (element: any) => boolean {
        // Public entry point: malformed selectors throw SyntaxError like
        // browsers (the parser itself stays forgiving for :is()/:where()).
        assertValidSelector(selectors);
        const matcher = createMatcher(selectors);
        // Scope for :scope: the queried element itself, or the document
        // element for document-wide queries (browsers scope to <html>).
        const scope = this.nodeType === DOCUMENT_NODE ? ((this as any).documentElement ?? this) : this;
        // The tree cannot change during one query, so sibling positions are shared across it.
        const ctx = { scope, positions: new Map() };
        return element => matcher.matches(element, ctx);
    }

    /** First descendant element (document order) accepted by `test`. */
    protected _find(test: (element: any) => boolean): Element | null {
        for (const child of this._childNodesInternal) {
            if (child.nodeType !== ELEMENT_NODE) continue;
            if (test(child)) return child as unknown as Element;
            const found = (child as unknown as ParentNodeBase)._find(test);
            if (found) return found;
        }
        return null;
    }

    /** Every descendant element accepted by `test`, in document order. */
    protected _collect(test: (element: any) => boolean, out: Element[] = []): Element[] {
        for (const child of this._childNodesInternal) {
            if (child.nodeType !== ELEMENT_NODE) continue;
            if (test(child)) out.push(child as unknown as Element);
            (child as unknown as ParentNodeBase)._collect(test, out);
        }
        return out;
    }

    protected _findById(id: string): Element | null {
        return id === '' ? null : this._find(el => el.id === id);
    }

    protected _collectByClassName(classNames: string): Element[] {
        const wanted = classNames.split(/\s+/).filter(Boolean);
        if (wanted.length === 0) return [];
        return this._collect(el => {
            const own = (el.className || '').split(/\s+/);
            return wanted.every(name => own.includes(name));
        });
    }

    protected _collectByTagName(name: string): Element[] {
        const wanted = name.toLowerCase();
        return this._collect(el => wanted === '*' || el.tagName.toLowerCase() === wanted);
    }
}

// TextNode is now in a separate file