import { SimpleApplication } from '@dooboostore/simple-boot';
import { HashRouter, PathRouter, Router, RouterConfig, RouterEventType } from '@dooboostore/core-web';
import { ElementRouter } from './router/ElementRouter';
import { SimOption } from '@dooboostore/simple-boot';
import { ConstructorType, OptionalType, Subscription } from '@dooboostore/core';
import { SwcAppInterface } from './types';
import { SimConfig } from '@dooboostore/simple-boot';

export type SwcConfigType = {
  routeType: 'path' | 'hash' | 'element';
  // connectMode?: 'direct' | 'swap' | 'clear-swap'; // hydrate 아직 개발중
  container?: symbol;
  otherInstanceSim?: Map<ConstructorType<any> | Function | SimConfig | symbol, any>;
  path?: string;
  window: Window;
  scrollRestoration?: RouterConfig['scrollRestoration']; // path / hash 라우터: 뒤로·앞으로 가기에서 스크롤 위치 복원 (core-web Router 옵션 그대로)
  onEngineStarted?: (sp: SimpleApplication, app: SwcAppInterface) => Promise<void> | void;
  onConnectedChildAfter?: (swcEl: HTMLElement) => void;
  onConnectedChildBefore?: (swcEl: HTMLElement) => void;
  onDisconnectedChildAfter?: (swcEl: HTMLElement) => void;
  onDisconnectedChildBefore?: (swcEl: HTMLElement) => void;
  onConnected?: (app: SwcAppInterface) => void;
  onDisconnected?: (app: SwcAppInterface) => void;
  ssr?: boolean;
  onStartedLazyDefineComponent?: ((w: Window)=> Promise<CustomElementConstructor> | void | string | any | CustomElementConstructor)[];

  onChildrenConnectedDone?: (app: SwcAppInterface) => void;
  // onChildrenSwcAppStartedDone?: (app: SwcAppInterface) => void;
  // childrenSwcAppStartedDoneCheckIntervalTime?: number;
  onChildrenRouteChanged?: (event: RouterEventType, app: SwcAppInterface) => void;
  childrenRouteChangedCheckIntervalTime?: number; // 자식 연결 완료 이벤트 디바운스 타임 (ms)
  childrenConnectedDoneCheckIntervalTime?: number;
  messageReplayBufferSize?: number; // 타입별 과거 메시지 보관 개수. 늦게 연결된 인스턴스에 재생. 기본 10.
};

export type SwcAttributeConfigType = OptionalType<SwcConfigType, 'routeType' | 'window'>;

export class SwcAppEngine {
  public simpleApplication?: SimpleApplication;
  public router?: Router;
  private routerSubscription?: Subscription;
  private _config?: SwcConfigType;

  constructor(private host: HTMLElement) {}

  get config() {
    return this._config;
  }

  async connect(config: SwcConfigType) {
    try {
      this._config = config;

      // Router Selection
      this.router?.destroy(); // 다시 connect 되면 이전 라우터는 버린다
      if (this._config.routeType === 'path') {
        this.router = new PathRouter({ window: this._config.window, firstUrl: this._config.path, scrollRestoration: this._config.scrollRestoration });
      } else if (this._config.routeType === 'hash') {
        this.router = new HashRouter({ window: this._config.window, firstUrl: this._config.path, scrollRestoration: this._config.scrollRestoration });
      } else if (this._config.routeType === 'element') {
        this.router = new ElementRouter({ window: this._config.window, firstUrl: this._config.path });
      }

      // console.log('vvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvv', this.router)

      // App start
      this.simpleApplication = new SimpleApplication(
        new SimOption({
          excludeProxys: [(this._config.window as any).Node],
          container: this._config.container
        })
      );

      const otherInstanceSim = new Map<any, any>();
      this.config?.otherInstanceSim?.forEach((v, k) => {
        otherInstanceSim.set(k, v);
      });
      if (this.router) otherInstanceSim.set(Router, this.router);
      this.simpleApplication.run(otherInstanceSim);


      if (this._config.onStartedLazyDefineComponent) {
        // console.log('-------->', this._config.onStartedLazyDefineComponent)
        await Promise.all(this._config.onStartedLazyDefineComponent.map(it => {
          it(config.window);
        }))
      }
      if (this._config.onEngineStarted) {
        await this._config.onEngineStarted(this.simpleApplication, this.host as unknown as SwcAppInterface);
      }
    } catch (e) {
      console.error('[SWC-APP-ENGINE] Init failed:', e, this._config);
    }
  }

  disconnect() {
    this.routerSubscription?.unsubscribe();
  }
}
