import { ReflectUtils } from '@dooboostore/core';
import { SpecialSelector, SwcQueryOptions, SwcSelector, SwcFnSelector, HelperHostSet } from '../types';
import { buildSwcParameterArgs, buildCommonKindValues } from './parameter';

// 공통 옵션 — root·delegate 없음 (MutationObserverInit + filter/removeObserver)
export interface MutationObserverBaseOptions extends MutationObserverInit {
  /** 매칭 시 핸들러 실행 여부 게이트. Promise<boolean>도 되어 async 판정 가능. false면 스킵. */
  filter?: (matchedEls: HTMLElement[], meta: { currentThis: any, helper: HelperHostSet }) => boolean | Promise<boolean>;
  /** filter 통과 후 핸들러 직전 훅. await되고, 리턴값은 @mutationObserverBeforeReturn 으로 핸들러에 주입된다. */
  before?: (matchedEls: HTMLElement[], meta: { currentThis: any, helper: HelperHostSet }) => any | Promise<any>;
  /** 핸들러가 성공/실패해도 항상 실행되는 정리 훅. ctx로 결과/에러를 받는다. 에러는 로깅됨. */
  finally?: (matchedEls: HTMLElement[], meta: { currentThis: any, helper: HelperHostSet }, ctx: { args: any[]; result?: any; error?: any }) => any | Promise<any>;
  // observer 해제(disconnected) 시 호출되는 콜백. 첫 번째 인자는 observe된 target element, 두 번째는 사용자 옵션 객체.
  removeObserver?: (target: Element, optionValue: MutationObserverQueryOptions) => void;
}

// 문자열 셀렉터 전용 — root·delegate 허용 (셀렉터로 탐색/델리게이션)
export type MutationObserverQueryOptions = MutationObserverBaseOptions & SwcQueryOptions & { delegate?: boolean };
// 함수 셀렉터 전용 — root·delegate 금지 (이미 요소를 직접 반환)
export type MutationObserverNonQueryOptions = MutationObserverBaseOptions;

// 셀렉터 종류에 따라 옵션 타입 분기
export type MutationObserverOptionsOf<S extends SwcSelector> = S extends string ? MutationObserverQueryOptions : MutationObserverNonQueryOptions;

export interface MutationObserverMetadata {
  propertyKey: string | symbol;
  selector: SwcSelector;
  options: MutationObserverQueryOptions;
}

export const MUTATION_OBSERVER_METADATA_KEY = Symbol.for('simple-web-component:mutation-observer');

const applyMutationObserver = (selector: SwcSelector, options: MutationObserverQueryOptions, targetObj: Object, propertyKey: string | symbol): void => {
  const constructor = targetObj.constructor;
  let observers = ReflectUtils.getOwnMetadata(MUTATION_OBSERVER_METADATA_KEY, constructor) as MutationObserverMetadata[] | undefined;
  if (!observers) {
    observers = [];
    ReflectUtils.defineMetadata(MUTATION_OBSERVER_METADATA_KEY, observers, constructor);
  }
  observers.push({ propertyKey, selector, options });
};

const resolveMutationObserverArgs = (
  selectorOrOptions: SwcSelector | MutationObserverQueryOptions | undefined,
  maybeOptions: MutationObserverQueryOptions | undefined,
  extra: Partial<MutationObserverQueryOptions>
): { selector: SwcSelector; options: MutationObserverQueryOptions } => {
  if (typeof selectorOrOptions === 'string' || typeof selectorOrOptions === 'function') {
    return { selector: selectorOrOptions, options: { ...(maybeOptions ?? {}), ...extra } };
  }
  return { selector: '$this', options: { ...(selectorOrOptions ?? {}), ...extra } };
};

/**
 * selectorOrOptionsOrTarget/maybeOptionsOrPropertyKey/descriptor을 받아 bare(@decorator)와
 * factory(@decorator(...), 빈 괄호는 타입에서 막음) 호출을 모두 처리하는 공통 디스패처.
 * extra는 Light/Shadow/All/Delegate 변형이 강제로 덧씌우는 옵션(root, delegate 등)이다.
 */
const dispatchMutationObserver = (
  selectorOrOptionsOrTarget: SwcSelector | MutationObserverQueryOptions | Object | undefined,
  maybeOptionsOrPropertyKey: MutationObserverQueryOptions | string | symbol | undefined,
  descriptor: PropertyDescriptor | undefined,
  extra: Partial<MutationObserverQueryOptions>
): MethodDecorator | void => {
  if ((typeof maybeOptionsOrPropertyKey === 'string' || typeof maybeOptionsOrPropertyKey === 'symbol') && descriptor !== undefined) {
    // 옵션 없이: @decorator — 자기 자신의 하위 전체(childList + subtree)를 본다. 범위를 좁히려면 옵션을 명시.
    applyMutationObserver('$this', { subtree: true, ...extra }, selectorOrOptionsOrTarget as Object, maybeOptionsOrPropertyKey);
    return;
  }
  // 옵션과 함께: @decorator(selector, options) / @decorator(options)
  const { selector, options } = resolveMutationObserverArgs(
    selectorOrOptionsOrTarget as SwcSelector | MutationObserverQueryOptions | undefined,
    maybeOptionsOrPropertyKey as MutationObserverQueryOptions | undefined,
    extra
  );
  return (targetObj: Object, propertyKey: string | symbol) => {
    applyMutationObserver(selector, options, targetObj, propertyKey);
  };
};

export function mutationObserver(target: SpecialSelector, options?: MutationObserverQueryOptions): MethodDecorator;
export function mutationObserver(selector: string, options?: MutationObserverQueryOptions): MethodDecorator;
export function mutationObserver(selector: SwcFnSelector, options?: MutationObserverNonQueryOptions): MethodDecorator;
export function mutationObserver(options: MutationObserverQueryOptions): MethodDecorator;
export function mutationObserver(target: Object, propertyKey: string | symbol, descriptor: PropertyDescriptor): void;
/**
 * @mutationObserver decorator to observe DOM mutations.
 * 옵션 없이 `@mutationObserver` 그대로 붙여도 되고, `@mutationObserver(...)`처럼 셀렉터/옵션을 줄 수도 있다.
 */
export function mutationObserver(selectorOrOptionsOrTarget?: SwcSelector | MutationObserverQueryOptions | Object, maybeOptionsOrPropertyKey?: MutationObserverQueryOptions | string | symbol, descriptor?: PropertyDescriptor): MethodDecorator | void {
  return dispatchMutationObserver(selectorOrOptionsOrTarget, maybeOptionsOrPropertyKey, descriptor, {});
}


// ─── root별 delegate 헬퍼 (addEventListener와 동일 패턴) ───

export function mutationObserverDelegateLight(selector: string, options?: MutationObserverBaseOptions): MethodDecorator;
export function mutationObserverDelegateLight(options: MutationObserverBaseOptions): MethodDecorator;
export function mutationObserverDelegateLight(target: Object, propertyKey: string | symbol, descriptor: PropertyDescriptor): void;
export function mutationObserverDelegateLight(selectorOrOptionsOrTarget?: string | Omit<MutationObserverQueryOptions, 'root'> | Object, maybeOptionsOrPropertyKey?: Omit<MutationObserverQueryOptions, 'root'> | string | symbol, descriptor?: PropertyDescriptor): MethodDecorator | void {
  return dispatchMutationObserver(selectorOrOptionsOrTarget as any, maybeOptionsOrPropertyKey as any, descriptor, { root: 'light', delegate: true });
}

export function mutationObserverDelegateShadow(selector: string, options?: MutationObserverBaseOptions): MethodDecorator;
export function mutationObserverDelegateShadow(options: MutationObserverBaseOptions): MethodDecorator;
export function mutationObserverDelegateShadow(target: Object, propertyKey: string | symbol, descriptor: PropertyDescriptor): void;
export function mutationObserverDelegateShadow(selectorOrOptionsOrTarget?: string | Omit<MutationObserverQueryOptions, 'root'> | Object, maybeOptionsOrPropertyKey?: Omit<MutationObserverQueryOptions, 'root'> | string | symbol, descriptor?: PropertyDescriptor): MethodDecorator | void {
  return dispatchMutationObserver(selectorOrOptionsOrTarget as any, maybeOptionsOrPropertyKey as any, descriptor, { root: 'shadow', delegate: true });
}

export function mutationObserverDelegateAll(selector: string, options?: MutationObserverBaseOptions): MethodDecorator;
export function mutationObserverDelegateAll(options: MutationObserverBaseOptions): MethodDecorator;
export function mutationObserverDelegateAll(target: Object, propertyKey: string | symbol, descriptor: PropertyDescriptor): void;
export function mutationObserverDelegateAll(selectorOrOptionsOrTarget?: string | Omit<MutationObserverQueryOptions, 'root'> | Object, maybeOptionsOrPropertyKey?: Omit<MutationObserverQueryOptions, 'root'> | string | symbol, descriptor?: PropertyDescriptor): MethodDecorator | void {
  return dispatchMutationObserver(selectorOrOptionsOrTarget as any, maybeOptionsOrPropertyKey as any, descriptor, { root: 'all', delegate: true });
}

export function mutationObserverDelegate(selector: string, options?: MutationObserverBaseOptions): MethodDecorator;
export function mutationObserverDelegate(options: MutationObserverBaseOptions): MethodDecorator;
export function mutationObserverDelegate(target: Object, propertyKey: string | symbol, descriptor: PropertyDescriptor): void;
export function mutationObserverDelegate(selectorOrOptionsOrTarget?: string | Omit<MutationObserverQueryOptions, 'root'> | Object, maybeOptionsOrPropertyKey?: Omit<MutationObserverQueryOptions, 'root'> | string | symbol, descriptor?: PropertyDescriptor): MethodDecorator | void {
  return dispatchMutationObserver(selectorOrOptionsOrTarget as any, maybeOptionsOrPropertyKey as any, descriptor, { root: 'auto', delegate: true });
}

// ─── root별 일반 헬퍼 (delegate 없이, 셀렉터 생략 시 $this) ───

export function mutationObserverLight(selector: string, options?: Omit<MutationObserverQueryOptions, 'root'>): MethodDecorator;
export function mutationObserverLight(options: Omit<MutationObserverQueryOptions, 'root'>): MethodDecorator;
export function mutationObserverLight(target: Object, propertyKey: string | symbol, descriptor: PropertyDescriptor): void;
export function mutationObserverLight(selectorOrOptionsOrTarget?: string | Omit<MutationObserverQueryOptions, 'root'> | Object, maybeOptionsOrPropertyKey?: Omit<MutationObserverQueryOptions, 'root'> | string | symbol, descriptor?: PropertyDescriptor): MethodDecorator | void {
  return dispatchMutationObserver(selectorOrOptionsOrTarget as any, maybeOptionsOrPropertyKey as any, descriptor, { root: 'light' });
}

export function mutationObserverShadow(selector: string, options?: Omit<MutationObserverQueryOptions, 'root'>): MethodDecorator;
export function mutationObserverShadow(options: Omit<MutationObserverQueryOptions, 'root'>): MethodDecorator;
export function mutationObserverShadow(target: Object, propertyKey: string | symbol, descriptor: PropertyDescriptor): void;
export function mutationObserverShadow(selectorOrOptionsOrTarget?: string | Omit<MutationObserverQueryOptions, 'root'> | Object, maybeOptionsOrPropertyKey?: Omit<MutationObserverQueryOptions, 'root'> | string | symbol, descriptor?: PropertyDescriptor): MethodDecorator | void {
  return dispatchMutationObserver(selectorOrOptionsOrTarget as any, maybeOptionsOrPropertyKey as any, descriptor, { root: 'shadow' });
}

export function mutationObserverAll(selector: string, options?: Omit<MutationObserverQueryOptions, 'root'>): MethodDecorator;
export function mutationObserverAll(options: Omit<MutationObserverQueryOptions, 'root'>): MethodDecorator;
export function mutationObserverAll(target: Object, propertyKey: string | symbol, descriptor: PropertyDescriptor): void;
export function mutationObserverAll(selectorOrOptionsOrTarget?: string | Omit<MutationObserverQueryOptions, 'root'> | Object, maybeOptionsOrPropertyKey?: Omit<MutationObserverQueryOptions, 'root'> | string | symbol, descriptor?: PropertyDescriptor): MethodDecorator | void {
  return dispatchMutationObserver(selectorOrOptionsOrTarget as any, maybeOptionsOrPropertyKey as any, descriptor, { root: 'all' });
}

export function getMutationObserverMetadata(target: any): MutationObserverMetadata[] | undefined {
  const constructor = typeof target === 'function' ? target : target.constructor;
  return ReflectUtils.findAllMetadata<any[]>(MUTATION_OBSERVER_METADATA_KEY, constructor).flat();
}

// ─────────────────────────────────────────────────────────────────────────────
// MutationObserverLifeCycler
// observer 를 직접 생성하지 않고 OnConnectedResult 를 반환한다.
// elementDefine 이 수집된 MutationObserverSet 으로 observer 를 생성한다.
// ─────────────────────────────────────────────────────────────────────────────
import { ElementDefineLifeCycler, inObserverScope, MutationObserverSet, MutationObserverSetEntry, ObserverObserveTarget, ObserverScope, OnConnectedResult, ResizeObserverSet } from '../types';
import { SwcUtils } from '../utils/Utils';

export class MutationObserverLifeCycler implements ElementDefineLifeCycler {
  private readonly removeObserverCallbacksMap = new WeakMap<Element, Array<{ fn: NonNullable<MutationObserverMetadata['options']['removeObserver']>; target: any; opts: MutationObserverMetadata['options'] }>>();

  onConnected(helperHostSet: HelperHostSet, _set?: ResizeObserverSet, scope?: ObserverScope): OnConnectedResult | void {
    const inst = helperHostSet.$this;
    const currentWin = helperHostSet.$w;

    // 'rest' 는 같은 connect 의 'self' 뒤에 오므로 이어 붙이고, 그 외(새 connect)는 새로 시작한다.
    const removeObserverCallbacks = (scope === 'rest' && this.removeObserverCallbacksMap.get(inst)) || [];
    this.removeObserverCallbacksMap.set(inst, removeObserverCallbacks);

    const allMeta = (getMutationObserverMetadata(inst) ?? []).filter(m => inObserverScope(m, scope));
    // 처리할 메타가 없으면 observer 불필요
    if (allMeta.length === 0) return;

    // ── shadow / light 루트별 분류 ──
    const shadowMetas = allMeta.filter(m => {
      const r = m.options.root || 'auto';
      return inst.shadowRoot && (r === 'shadow' || r === 'all' || r === 'auto');
    });
    const lightMetas = allMeta.filter(m => {
      const r = m.options.root || 'auto';
      return r === 'light' || r === 'all' || (!inst.shadowRoot && r === 'auto');
    });
    // ── MutationObserverSet 생성 헬퍼 (루트별) ──
    const buildSet = (
      root: HTMLElement | ShadowRoot,
      metas: MutationObserverMetadata[],
    ): { callback: MutationObserverSetEntry['callback']; observeTargets: ObserverObserveTarget<MutationObserverInit>[] } | null => {
      if (metas.length === 0) return null;

      const initFrom = (o: MutationObserverBaseOptions): MutationObserverInit => {
        const init: MutationObserverInit = {
          childList: o.childList, attributes: o.attributes, characterData: o.characterData,
          subtree: o.subtree, attributeFilter: o.attributeFilter,
          attributeOldValue: o.attributeOldValue, characterDataOldValue: o.characterDataOldValue,
        };
        if (!init.childList && !init.attributes && !init.characterData) init.childList = true;
        return init;
      };

      // non-delegate 메타별 observe 대상. MO 는 인스턴스당 1개를 모든 메타가 공유하므로(옵션도 합집합),
      // 메타는 자기 대상(subtree 면 그 하위)에서 온 레코드만 받는다.
      const observedNodes = new Map<MutationObserverMetadata, Set<Node>>();
      /** 레코드가 속한 observe 대상들. 대상 목록을 훑지 않고 target 에서 위로 올라가며 찾는다 (대상이 많아도 레코드당 비용이 일정) */
      const owners = (meta: MutationObserverMetadata, m: MutationRecord): Node[] => {
        const nodes = observedNodes.get(meta);
        const found: Node[] = [];
        for (let n: Node | null = m.target; nodes && n; n = meta.options.subtree ? n.parentNode : null) if (nodes.has(n)) found.push(n);
        return found;
      };
      const owns = (meta: MutationObserverMetadata, m: MutationRecord): boolean => owners(meta, m).length > 0;

      const callback = (mutations: MutationRecord[], obs: MutationObserver) => {
        // ── MutationObserver 메타 콜백 ──
        for (const meta of metas) {
          const { selector, options } = meta;
          let matchedEls: HTMLElement[] = [];
          // 핸들러에 넘길 레코드 — non-delegate 는 자기 대상 레코드만 (옵저버는 공유라 배치에 다른 대상 레코드가 섞인다)
          let records = mutations;

          const typeMatches = (m: MutationRecord): boolean => {
            const has = !!(options.childList || options.attributes || options.characterData);
            if (m.type === 'childList')     return has ? !!options.childList : true;
            if (m.type === 'attributes')    return !!options.attributes;
            if (m.type === 'characterData') return !!options.characterData;
            return true;
          };

          const collect = (matchesSel: (n: any) => boolean, records: MutationRecord[] = mutations) =>
            records.flatMap(m => {
              if (!typeMatches(m)) return [];
              const els: HTMLElement[] = [];
              if (matchesSel(m.target)) els.push(m.target as HTMLElement);
              Array.from(m.addedNodes   || []).filter(matchesSel).forEach(n => els.push(n as HTMLElement));
              Array.from(m.removedNodes || []).filter(matchesSel).forEach(n => els.push(n as HTMLElement));
              return els;
            });

          if (typeof selector === 'string' && (selector === '$this' || selector === '')) {
            // 자기 자신을 볼 때는 바뀐/추가된 노드가 아니라 자기 자신 하나 — 해당 종류의 변화가 있었으면 [inst]
            records = mutations.filter(m => typeMatches(m) && owns(meta, m));
            matchedEls = records.length ? [inst as HTMLElement] : [];
          } else if (options.delegate && typeof selector === 'string') {
            matchedEls = collect(n => {
              if (!n || n.nodeType !== 1) return false;
              const el = n as HTMLElement;
              return el.matches?.(selector) || !!el.closest?.(selector);
            });
          } else if (typeof selector === 'string') {
            records = mutations.filter(m => owns(meta, m));
            matchedEls = records.length ? collect(n => {
              if (!n || n.nodeType !== 1) return false;
              return (n as HTMLElement).matches?.(selector);
            }, records) : [];
          } else if (typeof selector === 'function') {
            // 레코드가 속한 observe 대상 요소 (subtree 면 하위 변경도 그 대상으로 묶는다)
            records = mutations.filter(m => typeMatches(m) && owns(meta, m));
            const changed = new Set(records.flatMap(m => owners(meta, m)));
            matchedEls = [...(observedNodes.get(meta) ?? [])].filter(o => changed.has(o)) as HTMLElement[];
          } else {
            matchedEls = mutations.filter(m => typeMatches(m))
              .map(m => m.target as HTMLElement)
              .filter(t => t && t.nodeType === 1);
          }

          if (matchedEls.length === 0) continue;
          // fire-and-forget async 러너 — filter(async)/before/finally + @mutationObserverBeforeReturn 주입.
          void (async () => {
            const helper = SwcUtils.getHelperAndHostSet(inst);
            if (options.filter && !(await options.filter(matchedEls, { currentThis: inst, helper }))) return;
            const common = buildCommonKindValues(inst, helperHostSet.$w);
            const legacyArgs = [matchedEls, records, obs, { ...common.hostSet, $root: root }];
            const buildArgs = (beforeReturn: any) => buildSwcParameterArgs(inst, meta.propertyKey, {
              ...common, mutationObserverBeforeReturn: beforeReturn
            }, [...legacyArgs, beforeReturn]);
            let args = buildArgs(undefined);
            if (options.before) { const br = await options.before(matchedEls, { currentThis: inst, helper }); args = buildArgs(br); }
            let result: any, error: any;
            try { result = await inst[meta.propertyKey](...args); }
            catch (e) { error = e; }
            finally { if (options.finally) await options.finally(matchedEls, { currentThis: inst, helper }, { args, result, error }); }
            if (error) throw error;
          })().catch(e => console.error('[SWC] mutationObserver handler error:', e));
        }

      };

      // ── observe 대상 목록 구성 ──
      const observeTargets: ObserverObserveTarget<MutationObserverInit>[] = [];

      // delegate 있으면 루트 전체 subtree observe
      if (metas.some(m => m.options.delegate)) {
        observeTargets.push({ target: root, options: { childList: true, subtree: true } });
      }

      // non-delegate: 셀렉터 매칭 요소 직접 observe
      for (const m of metas.filter(m => !m.options.delegate)) {
        const { selector, options } = m;
        const mInit = initFrom(options);
        if (typeof selector === 'string') {
          const nodes: Node[] = selector === '$this' || selector === '' ? [root] : Array.from(root.querySelectorAll(selector));
          for (const n of nodes) observeTargets.push({ target: n as Element, options: mInit });
          observedNodes.set(m, new Set(nodes));
        } else if (typeof selector === 'function') {
          const res = (selector as any)(inst, helperHostSet);
          let targets: HTMLElement[] = [];
          if (res instanceof currentWin.HTMLElement) targets = [res as HTMLElement];
          else if (res instanceof currentWin.NodeList) targets = Array.from(res as NodeList).filter((e: any) => e instanceof currentWin.HTMLElement) as HTMLElement[];
          else if (Array.isArray(res)) targets = res.filter((e: any) => e instanceof currentWin.HTMLElement) as HTMLElement[];
          for (const el of targets) observeTargets.push({ target: el, options: mInit });
          observedNodes.set(m, new Set(targets));
        }
      }

      // removeObserver 콜백 수집
      for (const m of metas) {
        if (m.options.removeObserver) removeObserverCallbacks.push({ fn: m.options.removeObserver, target: root, opts: m.options });
      }

      return { callback, observeTargets };
    };

    const shadowSet = inst.shadowRoot ? buildSet(inst.shadowRoot, shadowMetas) : null;
    const lightSet  = buildSet(inst as any, lightMetas);

    // 두 루트의 observe 대상 + 콜백을 엔트리 배열(MutationObserverSet)로 병합
    // 같은 루트의 여러 대상은 같은 callback 을 공유한다.
    const mutationObserverSet: MutationObserverSet = [
      ...(shadowSet?.observeTargets ?? []).map(t => ({ ...t, callback: shadowSet!.callback })),
      ...(lightSet?.observeTargets  ?? []).map(t => ({ ...t, callback: lightSet!.callback })),
    ];
    if (mutationObserverSet.length === 0) return;

    return { mutationObserverSet };
  }

  onDisconnected(helperHostSet: HelperHostSet): void {
    const inst = helperHostSet.$this;
    for (const cb of this.removeObserverCallbacksMap.get(inst) ?? []) {
      try { cb.fn(cb.target, cb.opts); } catch (e) { console.error('[SWC] removeObserver error:', e); }
    }
    this.removeObserverCallbacksMap.delete(inst);
  }
}
