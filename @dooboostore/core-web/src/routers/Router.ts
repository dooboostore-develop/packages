import {ConvertUtils} from '@dooboostore/core';
import {Observable} from '@dooboostore/core';
import {BehaviorSubject} from '@dooboostore/core';
import {Expression} from '@dooboostore/core';
import ToURLSearchParamsParams = ConvertUtils.ToURLSearchParamsParams;
import {ValidUtils} from "@dooboostore/core";

export type RouteData = {
  path: string;
  url: string;
  data?: any;
  search: string;
  searchParams: URLSearchParams;
  pathData?: any;
  router: Router;
}

/**
 * scrollRestoration: 뒤로/앞으로 가기에서 그 history entry 에서 보던 스크롤 위치로 되돌린다 (기본 꺼짐).
 * 내용이 늦게 오는 페이지(fetch 후 렌더)도 문서가 그만큼 길어질 때까지 timeoutMs(기본 3000) 동안 기다렸다 되돌린다.
 * 링크 이동(go/push)은 지금처럼 맨 위로 간다. PathRouter / HashRouter 용 (history.pushState 를 쓰는 라우터).
 */
export type RouterConfig<T = any> = { rootObject?: T, window: Window, firstUrl?: string, scrollRestoration?: boolean | { timeoutMs?: number } };
export type ChangeStateResult = { data?: any }
export type RouteAction = string | { path?: string, searchParams?: ToURLSearchParamsParams };
export type ChangeStateConfig = { noEventAndPublish?: boolean };
export type StateOptions = { data?: any, title?: string, config?: ChangeStateConfig };
export type RouterMethodOptions = { data?: any, title?: string, config?: ChangeStateConfig };

export type RouterEventType = RouteData & { triggerPoint: 'start' | 'end' | 'first-end' };
/** 이동 전에 불린다. false(또는 Promise<false>)를 리턴하면 이동을 취소한다. */
export type LeaveGuard = (to: RouteData, from: RouteData) => boolean | void | Promise<boolean | void>;

// popstate 이벤트 무시를 위한 마커
const ROUTER_NO_EVENT_MARKER = '__ROUTER_NO_EVENT__';
// scrollRestoration: history.state 에 넣는 entry 키, 위치를 남기는 sessionStorage 키
const ROUTER_SCROLL_KEY = '__ROUTER_SCROLL_KEY__';
const ROUTER_SCROLL_STORAGE = '__ROUTER_SCROLL_POSITIONS__';
const ROUTER_SCROLL_CANCEL_EVENTS = ['wheel', 'touchstart', 'keydown', 'mousedown'];

export abstract class Router<T = any> {
  private behaviorSubject: BehaviorSubject<RouterEventType>;
  private _config: RouterConfig<T>;
  private leaveGuards = new Set<LeaveGuard>();
  // scrollRestoration 이 켜졌을 때만 만들어진다: entry 키 → scrollY
  private scrollPositions?: Map<string, number>;
  private scrollKey?: string;
  private scrollRestoreCancel?: () => void;
  // window 에 건 리스너를 떼는 함수들 (destroy 용)
  private listenerOffs: (() => void)[] = [];

  constructor(config: RouterConfig<any>) {
    this._config = config;
    this.initScrollRestoration();

    let routeData: RouterEventType;
    if (config?.firstUrl) {
      const path = config.firstUrl.split('?');
      const urlSearchParams = new URLSearchParams(path[1] ?? '');
      routeData = {
        url: config.firstUrl,
        path: path[0],
        searchParams: urlSearchParams,
        router: this,
        search: urlSearchParams.size > 0 ? `?${urlSearchParams.toString()}` : '',
        triggerPoint: 'first-end'
      }
      this.behaviorSubject = new BehaviorSubject<RouterEventType>(routeData);
      this.go(config.firstUrl);
    } else {
      routeData = {...this.getRouteData(), triggerPoint: 'first-end'};
      this.behaviorSubject = new BehaviorSubject<RouterEventType>(routeData);
    }
    const onPopState = (event: PopStateEvent) => {
      // console.log('----->', event.state)
      this.saveScroll(); // 떠나는 entry 의 위치 (manual 이라 브라우저는 아직 스크롤 안 했다)
      // noEventAndPublish 마커가 있으면 이벤트 발행하지 않음
      // if (event.state && event.state[ROUTER_NO_EVENT_MARKER]) {
      // } else {
        const publish = () => {
          this.behaviorSubject.next({...this.getRouteData(), triggerPoint: 'end'});
          this.restoreScroll();
        };
        if (!this.leaveGuards.size) return publish();
        // 뒤로/앞으로 가기는 history 가 이미 바뀐 뒤라, 가드가 막으면 이전 url 로 되돌린다 (end 발행 안 함)
        const from = this.value;
        void this.canLeave(this.getRouteData(), from).then(ok => {
          if (ok) publish();
          else {
            this.config.window.history?.pushState(from.data ?? null, '', from.url);
            this.syncScrollKey();
            this.saveScroll();
          }
        });
      // }
    };
    this.config.window.addEventListener('popstate', onPopState);
    this.listenerOffs.push(() => this.config.window.removeEventListener('popstate', onPopState));
  }

  /**
   * window 에 건 리스너를 떼고 진행 중인 스크롤 복원을 멈춘다. 라우터를 버릴 때 부른다 —
   * 안 부르면 window 가 라우터를 계속 붙잡는다. 이후 뒤로/앞으로 가기는 이 라우터에 오지 않는다.
   */
  destroy(): void {
    this.scrollRestoreCancel?.();
    this.listenerOffs.splice(0).forEach(off => off());
  }

  get value() {
    return this.behaviorSubject.getValue()
  }

  /**
   * 이동 전 가드 등록. go() 와 뒤로/앞으로 가기(popstate)에 적용된다 (pushState/replaceState 직접 호출은 제외).
   * 리턴한 함수를 부르면 해제된다.
   */
  addLeaveGuard(guard: LeaveGuard): () => void {
    this.leaveGuards.add(guard);
    return () => {
      this.leaveGuards.delete(guard);
    };
  }

  /** 가드가 하나라도 있는지 (없으면 호출자가 동기로 진행해도 된다) */
  get hasLeaveGuards(): boolean {
    return this.leaveGuards.size > 0;
  }

  /** 등록된 가드를 순서대로 평가. 하나라도 false 면 false */
  async canLeave(to: RouteData, from: RouteData): Promise<boolean> {
    for (const guard of [...this.leaveGuards]) {
      if ((await guard(to, from)) === false) return false;
    }
    return true;
  }

  get observable(): Observable<RouterEventType> {
    return this.behaviorSubject.asObservable();
  }

  get searchParamObject() {
    return ConvertUtils.toObject(this.getSearchParams());
  }

  getSearchParamObject<T>() {
    return this.searchParamObject as unknown as T;
  }

  get config() {
    return this._config;
  }

  public getSearchFirstParamsObject<T = any>(defaultValue?: T) {
    const a = ConvertUtils.toObject<T>(this.getSearchParams(), {firstValue: true});
    return Object.assign({}, defaultValue, a);
  }

  public getHashSearchFirstParamsObject<T = any>() {
    return ConvertUtils.toObject<T>(this.getHashSearchParams(), {firstValue: true});
  }

  // async attach(): Promise<void> {
  //   // const proxy = getDomRenderProxy(this.config.rootObject)
  //   // if (proxy) {
  //   //   const key = `___${EventManager.ROUTER_VARNAME}`;
  //   //   await proxy.render(key);
  //   // }
  // }

  testRegexp(regexp?: string): boolean {
    if (regexp) {
      const b = RegExp(regexp).test(this.getPathName());
      return b;
    } else {
      return false;
    }
  }

  test(urlExpression?: string): boolean {
    if (urlExpression && this.getPathData(urlExpression)) {
      return true;
    } else {
      return false;
    }
  }

  getRouteData(config?: { pathOrUrl?: string, urlExpression?: string }): RouteData {

    let path =  this.getPathName();
    let url = this.getUrl();
    let searchParams = this.getSearchParams();
    let search = this.getSearch();

    // console.log('pppppppppppppp', path,url,searchParams,search);
    // 요청 URL이 있을경우 해당 URL로 파싱
    if (config?.pathOrUrl) {
      const paths = config.pathOrUrl.split('?');
      search = paths[1] ? `?${paths[1]}`: '';
      searchParams = new URLSearchParams(search);
      const firstUrl = paths[0];
      if (ValidUtils.isUrl(firstUrl)) {
        path = new URL(firstUrl).pathname;
      } else {
        path = firstUrl;
      }
      url = config.pathOrUrl;
      // }
    }
    // console.log('url', url);
    const newVar: RouteData = {
      path: path,
      url: url,
      searchParams: searchParams,
      // 이렇게 하면 진짜 문자열이 변형이 될수 있다 따라서 그냥 문자열 자른 원본을넣어줘야한다
      // search: searchParams.size > 0 ? `?${searchParams.toString()}` : '',
      search: search,
      router: this
    };

    const data = this.getData();
    if (data) {
      newVar.data = data;
    }
    if (config?.urlExpression) {
      const data = this.getPathData(config.urlExpression);
      if (data) {
        newVar.pathData = data;
      }
    }
    // newVar.router = this;
    // newVar.currentTarget = config?.currentTarget;
    return Object.freeze(newVar);
  }

  pushState(data: any, title: string | undefined, path: string, config?: ChangeStateConfig): ChangeStateResult {
    // noEventAndPublish가 true이면 마커 추가
    let stateData = config?.noEventAndPublish 
      ? { ...data, [ROUTER_NO_EVENT_MARKER]: true }
      : data;
    
    if (!config?.noEventAndPublish) {
      this.behaviorSubject.next({...this.getRouteData({pathOrUrl: path}), triggerPoint: 'start'});
    }
    
    this.saveScroll();
    stateData = this.withScrollKey(stateData, this.newScrollKey());
    this.config.window.history?.pushState(stateData, title ?? '', path);
    
    if (!config?.noEventAndPublish) {
      this.behaviorSubject.next({...this.getRouteData({pathOrUrl: path}), triggerPoint: 'end'});
    }
    
    return {data: stateData};
  }

  replaceState(data: any, title: string | undefined, path: string, config?: ChangeStateConfig): ChangeStateResult {
    // console.log('-re?->', data, title, path, config);
    // noEventAndPublish가 true이면 마커 추가
    let stateData = config?.noEventAndPublish 
      ? { ...data, [ROUTER_NO_EVENT_MARKER]: true }
      : data;
    
    if (!config?.noEventAndPublish) {
      this.behaviorSubject.next({...this.getRouteData({pathOrUrl: path}), triggerPoint: 'start'});
    }
    
    // 같은 entry 를 바꾸는 것이니 키도 그대로
    stateData = this.withScrollKey(stateData, this.scrollKey ?? this.newScrollKey());
    this.config.window.history?.replaceState(stateData, title ?? '', path);
    
    if (!config?.noEventAndPublish) {
      this.behaviorSubject.next({...this.getRouteData({pathOrUrl: path}), triggerPoint: 'end'});
    }
    
    return {data: stateData};
  }

  getData(): any {
    const state = this.config.window.history?.state;
    // scrollRestoration 키는 라우터 내부용이라 호출자에게는 안 보인다 (키만 있던 state 는 원래대로 null)
    if (state && typeof state === 'object' && ROUTER_SCROLL_KEY in state) {
      const {[ROUTER_SCROLL_KEY]: _, ...rest} = state;
      return Object.keys(rest).length ? rest : null;
    }
    return state;
  }

  // ---- scrollRestoration (config.scrollRestoration 이 꺼져 있으면 아래는 전부 아무것도 안 한다) ----

  private initScrollRestoration() {
    const w = this._config?.window;
    if (!this._config?.scrollRestoration || !w?.history || typeof w.addEventListener !== 'function') return;
    // 브라우저가 뒤로/앞으로에서 먼저 스크롤하지 않게 (그때는 새 화면이 아직 짧을 수 있다) — restoreScroll 이 한다
    try { w.history.scrollRestoration = 'manual'; } catch (e) {}
    this.scrollPositions = new Map();
    try {
      // 새로고침해도 이전 entry 들의 위치가 남게
      const saved = JSON.parse(w.sessionStorage?.getItem(ROUTER_SCROLL_STORAGE) ?? '[]');
      if (Array.isArray(saved)) this.scrollPositions = new Map(saved);
    } catch (e) {}
    this.syncScrollKey(); // 처음 entry 에도 키
    const store = () => {
      try { w.sessionStorage?.setItem(ROUTER_SCROLL_STORAGE, JSON.stringify([...this.scrollPositions!])); } catch (e) {}
    };
    const onPageHide = () => {
      this.saveScroll();
      store();
    };
    w.addEventListener('pagehide', onPageHide);
    this.listenerOffs.push(() => {
      w.removeEventListener('pagehide', onPageHide);
      store(); // 다음 라우터가 이어서 쓰게
    });
  }

  private newScrollKey() {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  }

  /** 호출자의 state 에 키를 합친다. 객체(또는 비어있는) state 만 — 원시값·배열은 그대로 둔다 (그 entry 는 복원 안 함) */
  private withScrollKey(data: any, key: string): any {
    if (!this.scrollPositions) return data;
    if (data == null || (typeof data === 'object' && !Array.isArray(data))) {
      this.scrollKey = key;
      return {...data, [ROUTER_SCROLL_KEY]: key};
    }
    this.scrollKey = undefined;
    return data;
  }

  /** 현재 entry 의 키를 읽는다. 키가 없는 entry (처음 페이지, 라우터 밖에서 push 된 것) 는 state 를 지키며 키를 붙인다 */
  private syncScrollKey() {
    if (!this.scrollPositions) return;
    const history = this._config.window.history;
    const state = history.state;
    if (state && typeof state === 'object' && state[ROUTER_SCROLL_KEY]) {
      this.scrollKey = state[ROUTER_SCROLL_KEY];
      return;
    }
    const tagged = this.withScrollKey(state, this.newScrollKey());
    if (tagged !== state) {
      try { history.replaceState(tagged, ''); } catch (e) { this.scrollKey = undefined; }
    }
  }

  private saveScroll() {
    this.scrollRestoreCancel?.();
    if (this.scrollPositions && this.scrollKey) this.scrollPositions.set(this.scrollKey, this._config.window.scrollY ?? 0);
  }

  /** popstate 뒤: 그 entry 의 위치로. 문서가 그만큼 길어질 때까지 (늦게 오는 내용) timeoutMs 까지 매 프레임 기다린다. 사용자가 손대면 그만 */
  private restoreScroll() {
    if (!this.scrollPositions) return;
    this.syncScrollKey();
    const w = this._config.window;
    const target = (this.scrollKey && this.scrollPositions.get(this.scrollKey)) || 0;
    const option = this._config.scrollRestoration;
    const timeoutMs = (typeof option === 'object' ? option.timeoutMs : undefined) ?? 3000;
    const started = Date.now();
    let lastHeight = -1;
    let stableFrames = 0;
    this.eachFrame(() => {
      const height = w.document.documentElement.scrollHeight;
      const max = height - w.innerHeight;
      const timeout = Date.now() - started > timeoutMs;
      if (max >= target || timeout) {
        if (Math.abs((w.scrollY ?? 0) - target) >= 1) w.scrollTo(0, Math.min(target, Math.max(0, max)));
        // 막 그려진 화면은 높이가 몇 프레임 더 바뀔 수 있다 (스크롤 앵커링으로 밀린다) — 높이가 10 프레임 그대로일 때까지 다시 맞춘다
        stableFrames = height === lastHeight ? stableFrames + 1 : 0;
        if (timeout || stableFrames >= 10) return true;
      }
      lastHeight = height;
      return false;
    });
  }

  /**
   * go() 로 맨 위에 온 뒤: 폰에서 미끄러지던 스크롤이 scrollTo(0, 0) 을 덮어 떠나온 자리(left)로 돌아갈 수 있어 30 프레임 동안 다시 올린다.
   * left 에서 한 화면 넘게 떨어진 곳은 앱이 일부러 스크롤한 것으로 보고 두어 둔다.
   */
  private keepTop(left: number) {
    const w = this._config.window;
    if (left < 1 || typeof w.requestAnimationFrame !== 'function' || typeof w.addEventListener !== 'function') return;
    let frames = 0;
    this.eachFrame(() => {
      const y = w.scrollY ?? 0;
      const max = Math.max(0, w.document.documentElement.scrollHeight - w.innerHeight);
      if (y >= 1 && Math.abs(y - Math.min(left, max)) < w.innerHeight) w.scrollTo(0, 0);
      return ++frames >= 30;
    });
  }

  /** step 이 true 를 줄 때까지 매 프레임 부른다. 사용자가 손대거나 다른 이동이 시작되면 그만 */
  private eachFrame(step: () => boolean) {
    this.scrollRestoreCancel?.();
    const w = this._config.window;
    let frame: any;
    const cancel = () => {
      if (frame !== undefined) w.cancelAnimationFrame?.(frame);
      ROUTER_SCROLL_CANCEL_EVENTS.forEach(it => w.removeEventListener(it, cancel));
      if (this.scrollRestoreCancel === cancel) this.scrollRestoreCancel = undefined;
    };
    const tick = () => {
      if (step()) return cancel();
      frame = w.requestAnimationFrame(tick);
    };
    ROUTER_SCROLL_CANCEL_EVENTS.forEach(it => w.addEventListener(it, cancel, {passive: true}));
    this.scrollRestoreCancel = cancel;
    frame = w.requestAnimationFrame(tick);
  }

  getPathData(urlExpression: string, currentUrl = this.getPathName()): any {
    return Expression.Path.pathNameData(currentUrl, urlExpression);
  }

  back(config?: ChangeStateConfig): void {
    if (!config?.noEventAndPublish) {
      this.behaviorSubject.next({...this.getRouteData(), triggerPoint: 'start'});
    }
    this.config.window.history.back();
    // end부분은 constructor의 this.config.window.addEventListener('popstate')에서 받아서 처리된다
  }

  forward(config?: ChangeStateConfig): void {
    if (!config?.noEventAndPublish) {
      this.behaviorSubject.next({...this.getRouteData(), triggerPoint: 'start'});
    }
    this.config.window.history?.forward();
    // end부분은 constructor의 this.config.window.addEventListener('popstate')에서 받아서 처리된다
  }

  go(i: number, config?: ChangeStateConfig): void;
  async go(config: string | { path: RouteAction, state?: RouterMethodOptions, replace?: boolean, scrollToTop?: boolean }): Promise<void>;
  go(config: number | string | { path: RouteAction, state?: RouterMethodOptions, replace?: boolean, scrollToTop?: boolean }, changeStateConfig?: ChangeStateConfig): Promise<void> | void {
    if (typeof config === 'number') {
      if (!changeStateConfig?.noEventAndPublish) {
        this.behaviorSubject.next({...this.getRouteData(), triggerPoint: 'start'});
      }
      this.config.window.history?.go(config);
      // end부분은 constructor의 this.config.window.addEventListener('popstate')에서 받아서 처리된다
      return;
    }

    if (typeof config === 'string') {
      config = {path: config};
    }
    const target = config;

    const navigate = () => {
      const left = this._config.window?.scrollY ?? 0;
      if (target?.replace) {
        this.replace(target.path, target.state);
      } else {
        this.push(target.path, target.state);
      }

      // 스크롤 제어 (기본값: true - 맨 위로 스크롤)
      if (target.scrollToTop !== false) {
        try {
          this._config.window?.scrollTo?.(0, 0);
          this.keepTop(left);
        } catch (e) {
        }
      }
    };

    // 가드가 없으면 기존처럼 동기로 이동 (타이밍 변화 없음)
    if (!this.leaveGuards.size) return navigate();
    return this.canLeave(this.getRouteData({pathOrUrl: this.toUrl(target.path)}), this.value).then(ok => {
      if (ok) navigate();
    });
  }

  toUrl(data: RouteAction) {
    // console.log('toUrl', data);
    let targetPath: string;
    if (typeof data === 'string') {
      targetPath = data;
    } else {
      const tpath = data.path ?? this.getPathName();
      const s = data.searchParams ? ConvertUtils.toRawQueryString(data.searchParams, {valueEncodeURIComponent: true}) : '';
      // data.searchParams
      targetPath = `${tpath}${s.length > 0 ? '?' : ''}${s}`;
    }
    return targetPath;
  }


  abstract push(path: RouteAction, state?: RouterMethodOptions): void;

  abstract replace(path: RouteAction, state?: RouterMethodOptions): void;

  abstract pushDeleteSearchParam(name: string | string[], state?: RouterMethodOptions): void;

  abstract pushDeleteHashSearchParam(name: string | string[], state?: RouterMethodOptions): void;

  abstract pushAddSearchParam(params: [[string, string]], state?: RouterMethodOptions): void;

  abstract pushUpsertSearchParam(params: Record<string, string | string[]>, state?: RouterMethodOptions): void;

  abstract replaceDeleteSearchParam(name: string | string[], state?: RouterMethodOptions): void;

  abstract replaceDeleteHashSearchParam(name: string | string[], state?: RouterMethodOptions): void;

  abstract replaceAddSearchParam(params: [[string, string]], state?: RouterMethodOptions): void;

  abstract replaceUpsertSearchParam(params: Record<string, string | string[]>, state?: RouterMethodOptions): void;

  abstract getSearchParams(data?: { delete?: string[], append?: [[string, string]] }): URLSearchParams;

  abstract getHashSearchParams(data?: { delete?: string[], append?: [[string, string]] }): URLSearchParams;

  abstract getUrl(): string;

  abstract getHref(): string;

  abstract getPathName(): string;

  abstract getSearch(): string;

  reload(): void {
    const currentUrl = this.getUrl();
    this.replace(currentUrl);
  }
}
