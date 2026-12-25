[English](README.md) · 한국어

# @dooboostore/simple-web-component-library

[SWC](../simple-web-component/README.md) 로 만든 웹 컴포넌트 모음. 설치 · 등록 방법과 차트 다섯 · `<range-slider>` 는 [영어 README](README.md) 에 있다. 여기에는 `<time-line>` 과 `<pick-list>` 를 적는다.

### `<time-line>` (TimeLine)

숫자 범위 위의 줄, 줄 위의 구간, 움직이는 머리 하나. 숫자와 상태가 무슨 뜻인지는 쓰는 쪽이 정한다: 하루의 분, 소리의 초, 테이프의 위치.

자료의 주인은 밖이다. 고른 구간의 가장자리를 끌면 `canChange` 에 묻고 `span-change` 를 낸다. 구간은 밖에서 새 값을 넣어야 바뀌므로 되돌리기도 밖에서 한다. 속성이나 프로퍼티를 넣을 때는 이벤트가 나지 않는다.

호스트 속성: `min`, `max` (기본 `0`, `100`), `value` (머리), `step` (화살표 키, 기본 `1`). 순서는 상관없다. 화면 읽기 프로그램에는 `slider` 로 읽히니 이름은 쓰는 쪽이 `aria-label` 로 준다.

자식 태그:

| 태그 | 속성 | 그리는 것 |
|---|---|---|
| `<time-track>` | `id`, `label`, `note` (작은 둘째 줄), `height` (px, 기본 `32`) | 줄 하나 |
| `<time-span>` | `id`, `track`, `start`, `end`, `label`, `state` (`states` 의 열쇠), `fixed` (그리기만, 고르거나 바꿀 수 없음) | 줄 위의 구간 |

프로퍼티 (태그로 쓰기에 많은 자료와 함수):

| 프로퍼티 | 타입 | |
|---|---|---|
| `tracks`, `spans` | `TimeLineTrack[]`, `TimeLineSpan[]` | 태그와 같은 칸. 새 배열을 넣으면 다시 그린다 |
| `states` | `{ [열쇠]: { label?, color } }` | 상태마다의 색과 글 |
| `selected` | `string \| null` | 고른 구간의 id |
| `formatTick` | `(value, step?) => string` | 눈금 글 |
| `tickSteps` | `number[]` | 쓸 수 있는 눈금 간격, 작은 것부터 (기본 1, 2, 5 × 10ⁿ) |
| `renderSpan` | `(ctx, span, rect) => boolean \| void` | 구간을 직접 그린다. `false` 면 기본 모양 |
| `canChange` | `({ id, start, end, previous }) => boolean` | `false` 면 구간이 그대로 있다 |

메서드: `zoom(factor)` (1 보다 크면 머리를 가운데로 크게), `redraw()` (`renderSpan` 이 쓰는 것이 바뀌었을 때).

| 이벤트 | `detail` | 언제 |
|---|---|---|
| `input` / `change` | `{ value }` | 손으로 머리를 옮기는 동안 / 옮긴 뒤 |
| `span-select` | `{ id }` | 구간을 눌렀을 때 |
| `span-change` | `{ id, start, end, previous }` | 가장자리를 다른 자리에 놓았을 때 |

끌면 머리가 움직이고, 휠은 옆으로 옮기고, `Ctrl` + 휠이나 두 손가락은 확대한다. `←` `→` `Home` `End` 는 머리를 옮긴다. `↑` `↓` 는 앞 · 뒤 구간을 (시작 차례로) 고르고 머리를 그 시작에 둔다. `[` `]` 는 고른 구간의 시작 · 끝을 머리 자리로 옮긴다. 머리를 옮길 때 줄은 다시 그리지 않으므로 `value` 는 매 프레임 넣어도 된다.

CSS 변수: `--time-line-text`, `--time-line-muted`, `--time-line-grid`, `--time-line-head`, `--time-line-focus`, `--time-line-label-width` (기본 `120px`).

예제 코드는 [영어 README](README.md#time-line-timeline) 와 [`examples/`](examples/index.ts) 에 있다. `pnpm run build` 뒤 `pnpm run example` 로 연다.

### `<pick-list>` (PickList)

이름과 작은 설명이 있는 줄들, 그 가운데 하나가 지금 것. 호스트 속성: `value` (지금 줄의 id, 붙을 때 한 번 읽음).

| 자식 태그 | 속성 |
|---|---|
| `<pick-item>` | `id`, `label`, `note` |

프로퍼티: `items` (`{ id, label, note? }[]`, 새 배열을 넣으면 다시 그린다) 와 `value`. 줄을 누르면 `detail: { id }` 와 함께 `pick` 이 난다. 지금 줄은 밖에서 `value` 를 넣어야 바뀐다. CSS 변수: `--pick-list-hover`, `--pick-list-current`, `--pick-list-muted`, `--pick-list-focus`.

두 부품의 이름과 설명은 언제나 글로만 보이므로 바깥에서 온 글을 넣어도 된다.
