import {isDefined, ValidUtils} from "@dooboostore/core";

type HtmlTextEaTarget = { nodeType: 'comment', type: 'html' | 'text', start: Comment, end: Comment, script: string, variables: string[] };
type TargetType = 'html' | 'text' | 'attribute' | 'event';
type AttributeEaTargetType = { type: 'attribute' | 'property' | 'event', script: string | null, name: string, variables: string[] };
type AttributeEaTarget = { nodeType: 'element', node: Element, types: AttributeEaTargetType[] };

type EaTarget = HtmlTextEaTarget | AttributeEaTarget;

// 렌더된 지시문을 호스트별로 기억한다 — 값이 바뀔 때마다 DOM 전체를 다시 훑지 않게.
// 노드는 약하게만 잡는다: 화면에서 치운 노드는 GC 되면 빠지고, 뗐다가 다시 붙인 노드는 계속 갱신된다.
type Registry = { refs: WeakRef<Node>[], targets: WeakMap<Node, EaTarget> };
const registries = new WeakMap<Element, Registry>();

export class ElementApply {
  private id: string;
  private el: Element;
  private window: WindowProxy & typeof globalThis;
  private document: Document;
  private variableWrap: { start: string; end: string };

  constructor(el: Element, config?: { id?: string, variableWrap?: { start: string, end: string } }) {
    this.el = el;
    // window 없는 문서(createHTMLDocument 로 옮겨진 요소 등)는 defaultView 가 null — Node/NodeFilter 상수는 어디서나 같으니 전역 것을 쓴다
    this.window = (this.el.ownerDocument.defaultView ?? globalThis) as WindowProxy & typeof globalThis;
    this.document = this.el.ownerDocument;
    this.id = config?.id ?? el.id;
    this.variableWrap = config?.variableWrap ?? {start: '@', end: '@'};
  }

  stripWrap(script?: string | null): string {
    const start = this.variableWrap.start;
    const end = this.variableWrap.end;
    if (script) {
      // or  /@([^@]+?)@/g
      return script.replace(/@(.+?)@/g, (_, v) => v)
    } else {
      return '';
    }

  }

  findVariables(script?: string | null): string[] {
    script = script ?? '';
    const start = this.variableWrap.start;
    const end = this.variableWrap.end;
    const variables: string[] = [];
    const regex = new RegExp(`${start}(\.+?)${end}`, 'g');
    let match;
    while ((match = regex.exec(script)) !== null) {
      variables.push(match[1]);
      // @user.name@ 은 user 를 다시 대입했을 때도 갱신돼야 하므로 맨 앞 이름(user)도 변수로 둔다
      const root = match[1].split(/[.[(]/)[0].trim();
      if (root && root !== match[1]) variables.push(root);
    }
    return variables;
  }


  getTarget(node: Node, id: string): EaTarget | undefined {
    if (node.nodeType === this.window.Node.COMMENT_NODE) {
      const data = (node as Comment).data.trim();
      // 이 컴포넌트(id)의 시작 주석만. 끝 주석이나 자식 컴포넌트의 주석까지 잡으면 엉뚱한 구간을 지우거나 남의 값을 덮어쓴다
      const type = (['html', 'text'] as const).find(it => data.startsWith(`ea:${id}:start:${it}`));
      if (!type) return;
      const script = data.split(' ').slice(1).join(' ');
      const endPrefix = `ea:${id}:end:${type}`;
      let next = node.nextSibling;
      while (next) {
        if (next.nodeType === this.window.Node.COMMENT_NODE && (next as Comment).data.trim().startsWith(endPrefix)) {
          return {nodeType: 'comment', type, start: node as Comment, end: next as Comment, script, variables: this.findVariables(script)};
        }
        next = next.nextSibling;
      }
    } else if (node.nodeType === this.window.Node.ELEMENT_NODE) {
      const aa = (node as Element).getAttributeNames().filter(name => {
        return name.startsWith(`ea:${id}:attribute:`) || name.startsWith(`ea:${id}:event:`) || name.startsWith(`ea:${id}:property:`);
      });
      const element = node as Element;
      const types = aa.map(attrName => {
        const [eaPrefix, eaId, type, name] = attrName?.split(':') ?? [];
        if (eaPrefix === 'ea' && eaId === id && (type === 'attribute' || type === 'event' || type === 'property') && name) {
          const script = element.getAttribute(attrName);
          const a: AttributeEaTargetType = {
            type,
            name,
            script: script,
            variables: this.findVariables(script)
          }
          return a;
        }
      }).filter(ValidUtils.isDefined);


      if (types?.length > 0) {
        const a: AttributeEaTarget = {
          nodeType: 'element',
          node: element,
          types
        }
        return a;
      }
    }
  }


  /** roots 를 주면 그 노드들만(자신 포함), 없으면 컴포넌트 전체를 훑는다 */
  findAllTarget(roots?: Node[]): (EaTarget)[] {
    const targetRoots: Node[] = roots ?? [this.el];
    if (!roots && this.el.shadowRoot) {
      targetRoots.push(this.el.shadowRoot);
    }
    const targets: EaTarget[] = [];
    targetRoots.forEach(el => {
      if (el.nodeType === this.window.Node.TEXT_NODE) return;
      const self = roots && this.getTarget(el, this.id);
      if (self) targets.push(self);
      const walker = this.document.createTreeWalker(el, this.window.NodeFilter.SHOW_ELEMENT | this.window.NodeFilter.SHOW_COMMENT, {
        acceptNode: (node) => {
          const target = this.getTarget(node, this.id);
          if (target) {
            targets.push(target);
            return this.window.NodeFilter.FILTER_ACCEPT;
          } else {
            return this.window.NodeFilter.FILTER_SKIP;
          }
        }
      });
      // 한바꾸 돌려준다 그래야지 진행되니깐 walker
      while (walker.nextNode()) {
      }
    })
    return targets;
  }


  private remember(targets: EaTarget[], reset: boolean) {
    let registry = registries.get(this.el);
    if (reset || !registry) registries.set(this.el, registry = {refs: [], targets: new WeakMap()});
    for (const it of targets) {
      const node = it.nodeType === 'comment' ? it.start : it.node;
      if (!registry.targets.has(node)) registry.refs.push(new WeakRef<Node>(node));
      registry.targets.set(node, it);
    }
  }

  /** 기억해 둔 지시문 중 지금 컴포넌트 안에 있는 것 (variableName 을 주면 그 이름을 쓰는 것만) */
  private findRemembered(registry: Registry, variableName?: string): EaTarget[] {
    const targets: EaTarget[] = [];
    registry.refs = registry.refs.filter(ref => {
      const node = ref.deref();
      const target = node && registry.targets.get(node);
      if (!target) return false;
      const used = !variableName || (target.nodeType === 'comment' ? target.variables : target.types.flatMap(it => it.variables)).includes(variableName);
      if (used && (this.el.contains(node) || this.el.shadowRoot?.contains(node))) targets.push(target);
      return true;
    });
    return targets;
  }

  replaceChildren(target: HtmlTextEaTarget, data: string) {
    let next = target.start.nextSibling;
    while (next && next !== target.end) {
      next.remove();
      next = target.start.nextSibling;
    }
    if (target.type === 'html') {
      const t = this.document.createElement('template');
      t.innerHTML = data;
      const content = t.content;
      target.start.parentNode?.insertBefore(content, target.end);
    } else if (target.type === 'text') {
      const content = this.document.createTextNode(data);
      target.start.parentNode?.insertBefore(content, target.end);
    }
  }


  apply(config?: {
    targetVariableName?: string,
    exclude?: {
      html?: boolean,
      text?: boolean,
      attribute?: boolean,
      event?: boolean,
      property?: boolean,
    },
    target?: 'noInitialized', context?: { [key: string]: any }, bind?: any,
    /** 방금 넣은 노드들 — 주면 그 안만 훑는다 */
    nodes?: Node[],
  }) {
    const element = this.el;
    const id = this.id;

    // 첫 렌더(전체 훑기) 전이나 연결이 끊긴 뒤에는 기억한 것이 없다 → 그때는 매번 훑는다
    const registry = registries.get(this.el);
    let targets: EaTarget[];
    if (config?.nodes) {
      targets = this.findAllTarget(config.nodes);
      if (registry) this.remember(targets, false);
    } else if (config?.targetVariableName) {
      targets = registry ? this.findRemembered(registry, config.targetVariableName) : this.findAllTarget();
    } else {
      targets = this.findAllTarget();
      this.remember(targets, true);
    }


    for (let it of targets) {
      const firstNode = (it.nodeType === 'comment' ? it.start : it.node) as Node & { __ea_initialized?: boolean };
      if (config?.target === 'noInitialized' && firstNode.__ea_initialized) {
        continue;
      } else if (!firstNode.__ea_initialized) {
        firstNode.__ea_initialized = true;
      }
      const variables = new Set<string>();
      if (it.nodeType === 'comment') {
        it.variables.forEach(v => variables.add(v));
      } else {
        it.types.forEach(type => {
          type.variables.forEach(v => variables.add(v));
        })
      }


      // context 에 없는 이름은 bind(컴포넌트)의 멤버에서 찾는다 — e::click="@increment@()" 처럼 메서드를 부를 수 있게.
      // DOM 이 원래 가진 속성(title, id, style …)까지 잡으면 전역 이름과 섞이므로 사용자 클래스/인스턴스 멤버만.
      const bind = config?.bind;
      const fromBind = (key: PropertyKey) => bind != null && typeof key === 'string' && !(key in (config?.context ?? {})) && ElementApply.isUserMember(bind, key);
      const context = new Proxy(config?.context ?? {}, {
        has(target, key) {
          return key in target || fromBind(key);
        },
        get(target, key) {
          // @ts-ignore
          const value = key in target ? target[key] : fromBind(key) ? bind[key] : undefined;
          return typeof value === 'function'
            ? value.bind(bind ?? target)
            : value
        }
      })

      if (!config?.targetVariableName || (config?.targetVariableName && variables.has(config?.targetVariableName))) {
        if (it.nodeType === 'comment') {
          const data: Function = (new Function('ctx', `
                  with(ctx) {
                    return function(){
                      return (${this.stripWrap(it.script)});
                    }
                  }
              `)(context)).bind(it.start);
          // const data = new Function('ctx', `with(ctx) { return (${this.stripWrap(it.script)}) }`)(context);
          if (config?.exclude?.html && it.type === 'html') continue;
          if (config?.exclude?.text && it.type === 'text') continue;
          this.replaceChildren(it, data());

        } else if (it.nodeType === 'element') {
          for (const tit of it.types) {
            if (!config?.targetVariableName || (config?.targetVariableName && tit.variables.find(v => v === config?.targetVariableName))) {
              const data: Function = (new Function('ctx', `
                  with(ctx) {
                    return function(event){
                      return (${this.stripWrap(tit.script)});
                    }
                  }
              `)(context)).bind(it.node);

              // if (typeof data === 'function') {
              //   data = data.bind(it.node);
              // }

              if (tit.type === 'attribute' && !config?.exclude?.attribute) {
                it.node.setAttribute(tit.name, data());
              } else if (tit.type === 'property' && !config?.exclude?.property) {
                it.node[tit.name] = data();
              } else if (tit.type === 'event' && !config?.exclude?.event) {
                if (it.node[`__ea_event_${tit.name}-callback`]) {
                  it.node.removeEventListener(tit.name, it.node[`__ea_event_${tit.name}-callback`]);
                }
                if (data) {

                  it.node[`__ea_event_${tit.name}-callback`] = data;
                  it.node.addEventListener(tit.name, data as any);
                }
              }
            }
          }

        }
      }
    }
  }

  /** key 가 네이티브(DOM/내장) prototype 이 아니라 사용자 클래스나 인스턴스에 정의돼 있으면 true */
  static isUserMember(obj: any, key: string): boolean {
    for (let p = obj; p; p = Object.getPrototypeOf(p)) {
      if (!Object.prototype.hasOwnProperty.call(p, key)) continue;
      const ctor = p === obj ? null : p.constructor;
      return !(typeof ctor === 'function' && /\[native code\]/.test(Function.prototype.toString.call(ctor)));
    }
    return false;
  }

  removeAllEventListener() {
    const registry = registries.get(this.el);
    const m = (registry ? this.findRemembered(registry) : this.findAllTarget()).filter(it => it.nodeType === 'element').flatMap(it => it.types.map(sit => ({...sit, node: it.node})).filter(it => it.type === 'event'));
    m.forEach(tit => {
      if (tit.node[`__ea_event_${tit.name}-callback`]) {
        tit.node.removeEventListener(tit.name, tit.node[`__ea_event_${tit.name}-callback`]);
      }
    })
    registries.delete(this.el); // 다시 연결되면 새로 렌더하며 다시 기억한다
  }

  static htmlDataSet(id: string, script: string) {
    return {start: `ea:${id}:start:html ${script} `, end: `ea:${id}:end:html `}
  }

  static html(id: string, script: string) {
    const s = ElementApply.htmlDataSet(id, script);
    return `<!--${s.start}--><!--${s.end}-->`
  }

  static textDataSet(id: string, script: string) {
    return {start: `ea:${id}:start:text ${script} `, end: `ea:${id}:end:text `}
  }

  static text(id: string, script: string) {
    const s = ElementApply.textDataSet(id, script);
    return `<!--${s.start}--><!--${s.end}-->`
  }

  static attribute(id: string, name: string, script: string) {
    return `ea:${id}:attribute:${name}="${script}"`
  }

  static event(id: string, name: string, script: string) {
    return `ea:${id}:event:${name}="${script}"`
  }

  static property(id: string, name: string, script: string) {
    return `ea:${id}:property:${name}="${script}"`
  }

  static attributeName(id: string, name: string) {
    return `ea:${id}:attribute:${name}`
  }

  static eventName(id: string, name: string) {
    return `ea:${id}:event:${name}`
  }

  static propertyName(id: string, name: string) {
    return `ea:${id}:property:${name}`
  }


  /**
   <div>
   <!-- ea-dddd-start-html
   this.asd + this.zzz;
   ddddddddddddddddasdasd
   asdasdasd
   -->
   <!-- ea-dddd-end-html -->

   <div ea-dddd-attribute-value="ddddddddd @this@.zz+this.gg"   ea-dddd-event-click="wwww">
   asdasd
   </div>
   </div>
   */
}
