import {ReflectUtils} from '@dooboostore/core';
import { SpecialSelector, SwcQueryOptions, SwcFnSelector, SwcSelector, HelperHostSet } from '../types';
import { ensureInit } from './elementDefine';
import {SwcUtils} from '../utils/Utils';

export type EmitCustomEventFnSelector = SwcFnSelector;
export type EmitCustomEventSelector = SwcSelector;

export interface EmitCustomEventBaseOptions {
  bubbles?: boolean;
  composed?: boolean;
  cancelable?: boolean;
  filter?: (target: EventTarget, detail: any, meta: { currentThis: any, helper: HelperHostSet }) => boolean;
  /**
   * Custom key to extract value from return object.
   * If not provided, uses EMIT_CUSTOM_EVENT_METADATA_KEY by default.
   * Useful when multiple @emitCustomEvent decorators are on the same method.
   * 
   * Example:
   * @emitCustomEvent('$appHost', 'event1', { valueKey: 'detail1' })
   * @emitCustomEvent('$appHost', 'event2', { valueKey: 'detail2' })
   * myMethod() {
   *   return {
   *     detail1: { type: 'event1', data: 'value1' },
   *     detail2: { type: 'event2', data: 'value2' }
   *   };
   * }
   */
  valueKey?: symbol | string;
}

type Options = (EmitCustomEventBaseOptions & SwcQueryOptions) | (EmitCustomEventBaseOptions & SwcQueryOptions & { attributeName?: string });

// 문자열 셀렉터 전용 — root 허용
export type EmitCustomEventQueryOptions = Options;
// 함수 셀렉터 전용 — root 금지
export type EmitCustomEventNonQueryOptions = EmitCustomEventBaseOptions | (EmitCustomEventBaseOptions & { attributeName?: string });
// 셀렉터 종류에 따라 옵션 타입 분기
export type EmitCustomEventOptionsOf<S extends EmitCustomEventSelector> = S extends string ? EmitCustomEventQueryOptions : EmitCustomEventNonQueryOptions;

export interface EmitCustomEventMetadata {
  propertyKey: string | symbol;
  selector: EmitCustomEventSelector;
  type: string;
  options: Options;
}

export const EMIT_CUSTOM_EVENT_METADATA_KEY = Symbol.for('simple-web-component:emit-custom-event');

export function emitCustomEvent(selector: string, type: string, options?: EmitCustomEventQueryOptions): MethodDecorator;
export function emitCustomEvent(selector: EmitCustomEventFnSelector, type: string, options?: EmitCustomEventNonQueryOptions): MethodDecorator;
export function emitCustomEvent(type: string, options?: EmitCustomEventQueryOptions): MethodDecorator;
export function emitCustomEvent(target: Object, propertyKey: string | symbol, descriptor: PropertyDescriptor): PropertyDescriptor | void;
/**
 * @emitCustomEvent decorator to dispatch custom events to a target.
 * 
 * Usage:
 * - @emitCustomEvent('$this', 'event-name', options) - Emit from $this
 * - @emitCustomEvent('$appHost', 'event-name', options) - Emit from $appHost
 * - @emitCustomEvent((this, helper) => '.button', 'event-name', options) - Function-based selector
 * - @emitCustomEvent('event-name', options) - Emit from $this (defaults to $this)
 * - @emitCustomEvent('event-name') - Emit from $this with no options
 */
export function emitCustomEvent(selectorOrTarget: any, typeOrPropertyKey?: any, optionsOrDescriptor?: any): any {
  // Case 1: Bare decorator on property
  if (typeof selectorOrTarget === 'object' && typeof typeOrPropertyKey === 'string' && typeof optionsOrDescriptor === 'object' && 'value' in optionsOrDescriptor) {
    throw new Error(`@emitCustomEvent decorator cannot be used on properties. (Property: ${String(typeOrPropertyKey)})`);
  }

  // Case 2: With selector and type - @emitCustomEvent('selector', 'event-name', options)
  if ((typeof selectorOrTarget === 'string' || typeof selectorOrTarget === 'function') && typeof typeOrPropertyKey === 'string') {
    return createEmitDecorator(selectorOrTarget, typeOrPropertyKey, optionsOrDescriptor as Options);
  }

  // Case 3: Without selector (type only) - @emitCustomEvent('event-name', options)
  if (typeof selectorOrTarget === 'string' && typeOrPropertyKey !== 'string') {
    return createEmitDecorator('$this', selectorOrTarget, typeOrPropertyKey as Options);
  }

  // Fallback
  throw new Error('Invalid @emitCustomEvent usage');
}

function createEmitDecorator(selector: EmitCustomEventSelector, type: string, options?: Options) {
  return (targetObj: Object, propertyKey: string | symbol, descriptor: PropertyDescriptor) => {
    const constructor = targetObj.constructor;

    const fullOptions: any = {...(options || {}), type};

    if (fullOptions.bubbles === undefined) fullOptions.bubbles = true;
    if (fullOptions.composed === undefined) fullOptions.composed = true;

    let list = ReflectUtils.getOwnMetadata(EMIT_CUSTOM_EVENT_METADATA_KEY, constructor) as EmitCustomEventMetadata[] | undefined;
    if (!list) {
      list = [];
      ReflectUtils.defineMetadata(EMIT_CUSTOM_EVENT_METADATA_KEY, list, constructor);
    }
    list.push({propertyKey, selector, type, options: fullOptions});

    const original = descriptor.value;
    descriptor.value = function (this: HTMLElement, ...args: any[]) {
      ensureInit(this);
      const res = original.apply(this, args);

      // 리턴값이 객체이고 valueKey(기본 EMIT_CUSTOM_EVENT_METADATA_KEY) 를 가지면 그 값, 아니면 리턴값 전체를 detail 로
      const extractValue = (v: any) => {
        const keyToUse = fullOptions.valueKey ?? EMIT_CUSTOM_EVENT_METADATA_KEY;
        if (v && typeof v === 'object' && keyToUse in v) return v[keyToUse];
        return v;
      };

      const handleResult = (result: any) => {
        const detail = extractValue(result);
        const event = new CustomEvent(type, {
          detail,
          bubbles: fullOptions.bubbles,
          composed: fullOptions.composed,
          cancelable: fullOptions.cancelable
        });

        const currentWin = SwcUtils.resolveWindow(this);
        const hostSet = SwcUtils.getHelperAndHostSet(this as any);

        const eventTargets: EventTarget[] = [];
        
        // Resolve selector if it's a function
        let resolvedSelector: string | Node | Element | NodeList | Element[] | null = selector as any;
        if (typeof selector === 'function') {
          resolvedSelector = selector(this, hostSet);
        }

        // If selector function returned elements directly, use them
        if (resolvedSelector instanceof currentWin.Element) {
          eventTargets.push(resolvedSelector as EventTarget);
        } else if (resolvedSelector instanceof currentWin.NodeList) {
          eventTargets.push(...Array.from(resolvedSelector as NodeList));
        } else if (Array.isArray(resolvedSelector)) {
          eventTargets.push(...(resolvedSelector as EventTarget[]));
        } else if (resolvedSelector === null) {
          // No targets
        } else {
          // Handle string selector
          const stringSelector = resolvedSelector as string;
          
          if (stringSelector === '$window') eventTargets.push(currentWin);
          else if (stringSelector === '$document') eventTargets.push(currentWin.document);
          else if (stringSelector === '$host') {
            if (hostSet.$host) eventTargets.push(hostSet.$host);
          } else if (stringSelector === '$parentHost') {
            if (hostSet.$parentHost) eventTargets.push(hostSet.$parentHost);
          } else if (stringSelector === '$appHost') {
            if (hostSet.$appHost) eventTargets.push(hostSet.$appHost);
          } else if (stringSelector === '$firstHost') {
            if (hostSet.$firstHost) eventTargets.push(hostSet.$firstHost);
          } else if (stringSelector === '$lastHost') {
            if (hostSet.$lastHost) eventTargets.push(hostSet.$lastHost);
          } else if (stringSelector === '$firstAppHost') {
            if (hostSet.$firstAppHost) eventTargets.push(hostSet.$firstAppHost);
          } else if (stringSelector === '$lastAppHost') {
            if (hostSet.$lastAppHost) eventTargets.push(hostSet.$lastAppHost);
          } else if (stringSelector === '$hosts') {
            hostSet.$hosts.forEach(h => eventTargets.push(h));
          } else if (stringSelector === '$appHosts') {
            hostSet.$appHosts.forEach(h => eventTargets.push(h));
          } else if (stringSelector === '$this' || !stringSelector) {
            eventTargets.push(this as any);
          } else {
            const r = fullOptions.root || 'auto';
            const searchRoots: (HTMLElement | ShadowRoot)[] = [];
            if (r === 'auto') searchRoots.push(this.shadowRoot || (this as any));
            else if (r === 'light') searchRoots.push(this as any);
            else if (r === 'shadow' && this.shadowRoot) searchRoots.push(this.shadowRoot);
            else if (r === 'all') {
              searchRoots.push(this as any);
              if (this.shadowRoot) searchRoots.push(this.shadowRoot);
            }

            searchRoots.forEach(sr => {
              sr.querySelectorAll(stringSelector).forEach(el => eventTargets.push(el));
            });
          }
        }

        eventTargets.forEach(t => {
          if (fullOptions.filter && !fullOptions.filter(t, detail, {currentThis: this, helper: hostSet})) {
            return;
          }
          t.dispatchEvent(event);
        });

        return result;
      };

      if (res instanceof Promise) {
        return res.then(handleResult);
      } else {
        return handleResult(res);
      }
    };
  };
}

export const getEmitCustomEventMetadataList = (target: any): EmitCustomEventMetadata[] | undefined => {
  const constructor = typeof target === 'function' ? target : target.constructor;
  return ReflectUtils.findAllMetadata<any[]>(EMIT_CUSTOM_EVENT_METADATA_KEY, constructor).flat();
};

// --- Aliases: emit... ---
export const emit = emitCustomEvent;

// ─── 편의 헬퍼 (selector/root 생략) ───

export function emitAppHost(type: string, options?: EmitCustomEventQueryOptions): MethodDecorator {
  return emitCustomEvent('$appHost', type, options);
}
export function emitWindow(type: string, options?: EmitCustomEventQueryOptions): MethodDecorator {
  return emitCustomEvent('$window', type, options);
}
export function emitDocument(type: string, options?: EmitCustomEventQueryOptions): MethodDecorator {
  return emitCustomEvent('$document', type, options);
}
export function emitLight(selector: string, type: string, options?: Omit<EmitCustomEventQueryOptions, 'root'>): MethodDecorator {
  return emitCustomEvent(selector, type, {...options ?? {}, root: 'light'} as any);
}
export function emitShadow(selector: string, type: string, options?: Omit<EmitCustomEventQueryOptions, 'root'>): MethodDecorator {
  return emitCustomEvent(selector, type, {...options ?? {}, root: 'shadow'} as any);
}
export function emitAll(selector: string, type: string, options?: Omit<EmitCustomEventQueryOptions, 'root'>): MethodDecorator {
  return emitCustomEvent(selector, type, {...options ?? {}, root: 'all'} as any);
}

// ─────────────────────────────────────────────────────────────────────────────
// EmitCustomEventLifeCycler
// ─────────────────────────────────────────────────────────────────────────────
import { ElementDefineLifeCycler } from '../types';

export class EmitCustomEventLifeCycler implements ElementDefineLifeCycler {
  private hostEmitMeta: EmitCustomEventMetadata[] | null = null;

  private getHostEmitMeta(inst: any): EmitCustomEventMetadata[] {
    if (!this.hostEmitMeta) {
      const all = getEmitCustomEventMetadataList(inst) ?? [];
      this.hostEmitMeta = all.filter(m => m.selector === '$this' || m.selector === '');
    }
    return this.hostEmitMeta;
  }

  /** observedAttributes 에 포함할 attributeName 목록 */
  getObservedAttributeNames(inst: any): string[] {
    return this.getHostEmitMeta(inst).map(m => (m.options as any).attributeName).filter(Boolean) as string[];
  }

  onConnected(_helperHostSet: HelperHostSet): void {
    // emit 처리는 descriptor.value 래핑으로 이미 완료. connected 시 별도 작업 없음
  }

  /** attributeChangedCallback 에서 elementDefine 이 직접 호출 */
  onAttributeChanged(helperHostSet: HelperHostSet, name: string, _old: string | null, newVal: string | null): void {
    const inst = helperHostSet.$this;
    const matched = this.getHostEmitMeta(inst).find(m => (m.options as any).attributeName === name);
    if (matched && newVal !== null) {
      inst._bindAttributeEvent?.(inst, name, newVal, matched.type);
    }
  }
}
