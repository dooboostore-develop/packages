// <time-line>: tracks over a number range, spans on them, one head. It knows nothing about what the numbers or the states mean.
// The data belongs to the outside: a drag asks canChange, then says 'span-change'; what is shown next is what the outside sets.
import {
  changedAttribute, elementDefine, event, mutationObserverLight, onConnectedAfter, onConnectedBodyShadow, queryShadow, replaceChildren, resizeObserverLight,
} from '@dooboostore/simple-web-component';

const tagName = 'time-line';

/** child <time-track>: one row */
export interface TimeLineTrack { id: string; label: string; note?: string; height?: number }

/** child <time-span>: a piece of a row. fixed = only drawn, cannot be picked or changed */
export interface TimeLineSpan { id: string; track: string; start: number; end: number; state?: string; label?: string; fixed?: boolean }

export type TimeLineStates = Record<string, { label?: string; color: string }>;
export interface TimeLineChange { id: string; start: number; end: number; previous: { start: number; end: number } }
export interface TimeLineRect { x: number; y: number; width: number; height: number }

/** Events: 'input' / 'change' { value } while / after the head is moved by hand, 'span-select' { id }, 'span-change' TimeLineChange. Setting a property says nothing. */
export interface TimeLine extends HTMLElement {
  min: number;
  max: number;
  value: number;
  step: number;
  selected: string | null;
  tracks: TimeLineTrack[];
  spans: TimeLineSpan[];
  states: TimeLineStates;
  /** distances allowed between ticks, small to large. Empty = 1, 2, 5 × 10ⁿ */
  tickSteps: number[];
  formatTick: (value: number, step?: number) => string;
  /** draws inside a span: its start is at rect.x, its end at rect.x + rect.width. Return false for the plain look */
  renderSpan?: (ctx: CanvasRenderingContext2D, span: TimeLineSpan, rect: TimeLineRect) => boolean | void;
  /** false = the span stays as it is */
  canChange?: (change: TimeLineChange) => boolean;
  redraw(): void;
  /** factor > 1 looks closer, around the head */
  zoom(factor: number): void;
}

export interface TimeLineCtor { new (): TimeLine }

const RULER = 24;
const ROW = 32;

/** the text, cut with … when it is wider than the room; nothing when not even one letter fits */
export function shortenText(text: string, room: number, widthOf: (text: string) => number): string {
  if (widthOf(text) <= room) return text;
  const letters = [...text];
  while (letters.length && widthOf(letters.join('') + '…') > room) letters.pop();
  return letters.length ? letters.join('') + '…' : '';
}

/** the smallest allowed distance between ticks that is at least `least`: from the list, else 1, 2, 5 × 10ⁿ */
export function tickDistance(least: number, listed: number[] = []): number {
  const found = listed.find((s) => s >= least);
  if (found) return found;
  const ten = 10 ** Math.floor(Math.log10(least));
  return [1, 2, 5, 10].map((n) => n * ten).find((s) => s >= least)!;
}

/** a view of `size` from `from`, moved and resized so that it stays inside min … max and shows at least `least` */
export function clampView(from: number, size: number, min: number, max: number, least: number): [from: number, to: number] {
  const whole = max - min;
  const shown = Math.min(whole, Math.max(Math.min(whole, least), size));
  const start = Math.min(max - shown, Math.max(min, from));
  return [start, start + shown];
}

/** the span before (-1) or after (1) the picked one, by start; the first or the last when none is picked. Fixed ones, and those of no track, cannot be picked */
export function spanBeside(spans: TimeLineSpan[], tracks: TimeLineTrack[], picked: string | null, direction: 1 | -1): TimeLineSpan | undefined {
  const free = spans.filter((s) => !s.fixed && tracks.some((t) => t.id === s.track)).sort((a, b) => a.start - b.start);
  const now = free.findIndex((s) => s.id === picked);
  return free[now < 0 && direction < 0 ? free.length - 1 : now + direction];
}

export default (w: Window): TimeLineCtor => {
  const existing = w.customElements.get(tagName);
  if (existing) return existing as unknown as TimeLineCtor;

  @elementDefine(tagName, { window: w })
  class TimeLineImpl extends w.HTMLElement implements TimeLine {
    private _min = 0;
    private _max = 100;
    private _value = 0;
    private _step = 1;
    private _tracks: TimeLineTrack[] = [];
    private _spans: TimeLineSpan[] = [];
    private _states: TimeLineStates = {};
    private _selected: string | null = null;
    private from = 0;
    private to = 100;
    private frame = 0;
    private pointers = new Map<number, number>();
    private pinched = false;
    private edge: { span: TimeLineSpan; side: 'start' | 'end'; start: number; end: number } | null = null;
    private scrubbing = false;
    private tagged = false; // the spans came from tags: when the last tag goes, so do they

    tickSteps: number[] = [];
    formatTick: TimeLine['formatTick'] = (value) => String(parseFloat(value.toPrecision(6)));
    renderSpan?: TimeLine['renderSpan'];
    canChange?: TimeLine['canChange'];

    get min() { return this._min; }
    set min(v: number) { if (Number.isFinite(v) && v !== this._min) { this._min = v; this.lookAtAll(); } }
    get max() { return this._max; }
    set max(v: number) { if (Number.isFinite(v) && v !== this._max) { this._max = v; this.lookAtAll(); } }
    get step() { return this._step; }
    set step(v: number) { if (v > 0) this._step = v; }
    get tracks() { return this._tracks; }
    set tracks(v: TimeLineTrack[]) { this._tracks = v; if (this.canvas) this.labels(); this.redraw(); }
    get spans() { return this._spans; }
    set spans(v: TimeLineSpan[]) { this._spans = v; this.redraw(); }
    get states() { return this._states; }
    set states(v: TimeLineStates) { this._states = v; this.redraw(); }
    get selected() { return this._selected; }
    set selected(v: string | null) { if (v !== this._selected) { this._selected = v; this.redraw(); } }
    /** inside min … max; what was set is kept, so it does not matter whether value or max comes first */
    get value() { return Math.min(this._max, Math.max(this._min, this._value)); }
    set value(v: number) {
      if (!Number.isFinite(v)) return;
      this._value = v;
      const { value } = this, size = this.to - this.from;
      if (!this.scrubbing && (value < this.from || value > this.to)) this.look(value - size * 0.05, size);
      this.moveHead();
    }

    @changedAttribute('min', { type: Number }) onMin(v: number) { this.min = v; }
    @changedAttribute('max', { type: Number }) onMax(v: number) { this.max = v; }
    @changedAttribute('step', { type: Number }) onStep(v: number) { this.step = v; }
    @changedAttribute('value', { type: Number }) onValue(v: number) { this.value = v; }

    @queryShadow('canvas') private canvas!: HTMLCanvasElement;
    @queryShadow('#head') private head!: HTMLElement;

    @onConnectedBodyShadow
    render() {
      return `
        <style>
          :host { display: grid; grid-template-columns: var(--time-line-label-width, 120px) 1fr; user-select: none; -webkit-user-select: none; color: var(--time-line-text, #1e293b); outline: none; }
          #labels { padding-top: ${RULER}px; min-width: 0; }
          #labels div { box-sizing: border-box; display: flex; flex-direction: column; justify-content: center; overflow: hidden; padding: 0 8px; border-top: 1px solid var(--time-line-grid, #e2e8f0); line-height: 1.25; }
          #labels span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
          #labels .note { color: var(--time-line-muted, #64748b); font-size: .85em; }
          #view { position: relative; overflow: hidden; touch-action: pan-y; cursor: pointer; }
          canvas { display: block; width: 100%; }
          #head { position: absolute; inset: 0 auto 0 -1px; width: 2px; background: var(--time-line-head, #dc2626); pointer-events: none; }
          #head::before { content: ''; position: absolute; top: 0; left: -5px; border: 6px solid transparent; border-top: 8px solid var(--time-line-head, #dc2626); }
          :host(:focus-visible) #view { box-shadow: inset 0 0 0 2px var(--time-line-focus, #2563eb); }
        </style>
        <div id="labels"></div>
        <div id="view"><canvas></canvas><div id="head"></div></div>`;
    }

    @onConnectedAfter
    ready() {
      if (!this.hasAttribute('tabindex')) this.tabIndex = 0;
      this.setAttribute('role', 'slider');
      this.range();
      this.collect();
      this.labels();
      this.redraw();
    }

    @mutationObserverLight({ childList: true, attributes: true, subtree: true })
    collect(changes?: MutationRecord[]) {
      if (changes?.every((c) => c.target === this && c.type === 'attributes')) return; // our own aria-value…, on every move of the head
      const text = (el: Element, name: string) => el.getAttribute(name) ?? undefined;
      const tracks = [...this.querySelectorAll(':scope > time-track')], spans = [...this.querySelectorAll(':scope > time-span')];
      // tags of one kind do not wipe what was set as a property of the other
      if (tracks.length) this.tracks = tracks.map((el) => ({ id: el.id, label: text(el, 'label') ?? el.id, note: text(el, 'note'), height: Number(text(el, 'height')) || undefined }));
      if (spans.length || this.tagged) this.spans = spans.map((el) => ({ id: el.id, track: text(el, 'track') ?? '', start: Number(text(el, 'start')), end: Number(text(el, 'end')), state: text(el, 'state'), label: text(el, 'label'), fixed: el.hasAttribute('fixed') }));
      this.tagged = spans.length > 0;
    }

    @replaceChildren('#labels')
    private labels() {
      return this._tracks.map((track) => {
        const row = w.document.createElement('div');
        row.style.height = `${track.height ?? ROW}px`;
        for (const [name, words] of [['label', track.label], ['note', track.note]] as const) {
          if (!words) continue;
          const span = w.document.createElement('span');
          span.className = name;
          span.textContent = span.title = words;
          row.append(span);
        }
        return row;
      });
    }

    private range() {
      if (!this.head) return;
      this.setAttribute('aria-valuemin', String(this._min));
      this.setAttribute('aria-valuemax', String(this._max));
    }

    // ── range on screen ──
    private lookAtAll() { this.from = this._min; this.to = this._max; this.value = this._value; this.range(); this.redraw(); }

    private look(from: number, size: number) {
      [this.from, this.to] = clampView(from, size, this._min, this._max, this._step * 10);
      this.redraw();
    }

    private zoomAt(factor: number, at: number) {
      const size = (this.to - this.from) / factor;
      this.look(at - ((at - this.from) / (this.to - this.from)) * size, size);
    }

    zoom(factor: number) { this.zoomAt(factor, this.value); }

    private get width() { return this.canvas?.clientWidth || 1; }
    private x(value: number) { return ((value - this.from) / (this.to - this.from || 1)) * this.width; }
    private at(x: number) { return this.from + (x / this.width) * (this.to - this.from); }

    // ── drawing: the head moves by itself, so playing does not draw the tracks again ──
    @resizeObserverLight
    redraw() {
      if (this.frame || !this.canvas) return;
      this.frame = w.requestAnimationFrame(() => { this.frame = 0; if (this.isConnected) this.draw(); });
    }

    private moveHead() {
      if (!this.head) return;
      this.head.style.transform = `translateX(${this.x(this.value)}px)`;
      this.setAttribute('aria-valuenow', String(this.value));
      const picked = this._spans.find((s) => s.id === this._selected);
      this.setAttribute('aria-valuetext', [this.formatTick(this.value), picked?.label].filter(Boolean).join(', '));
    }

    private draw() {
      const { canvas, width } = this;
      const height = RULER + this._tracks.reduce((sum, t) => sum + (t.height ?? ROW), 0);
      const ratio = w.devicePixelRatio || 1;
      canvas.style.height = `${height}px`;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      const ctx = canvas.getContext('2d')!;
      const style = w.getComputedStyle(this);
      const color = (name: string, other: string) => style.getPropertyValue(`--time-line-${name}`).trim() || other;
      const text = color('text', '#1e293b'), muted = color('muted', '#64748b'), grid = color('grid', '#e2e8f0');
      ctx.scale(ratio, ratio);
      ctx.font = `11px ${style.fontFamily}`;
      ctx.textBaseline = 'middle';

      const step = tickDistance(((this.to - this.from) / width) * 70, this.tickSteps);
      ctx.strokeStyle = grid;
      ctx.fillStyle = muted;
      for (let v = Math.ceil(this.from / step) * step; v <= this.to; v += step) {
        const x = Math.round(this.x(v)) + 0.5;
        ctx.beginPath(); ctx.moveTo(x, RULER - 6); ctx.lineTo(x, height); ctx.stroke();
        ctx.fillText(this.formatTick(v, step), x + 4, RULER / 2);
      }
      let y = RULER;
      for (const track of this._tracks) {
        const row = track.height ?? ROW;
        ctx.strokeStyle = grid;
        ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(width, y + 0.5); ctx.stroke();
        for (const span of this._spans) {
          if (span.track !== track.id) continue;
          const { start, end } = this.edge?.span.id === span.id ? this.edge : span;
          const rect = { x: this.x(start), y: y + 3, width: this.x(end) - this.x(start), height: row - 5 };
          if (rect.x > width || rect.x + rect.width < 0) continue;
          ctx.save();
          ctx.beginPath(); ctx.roundRect(rect.x, rect.y, Math.max(1, rect.width), rect.height, span.fixed ? 0 : 4); ctx.clip();
          if (!this.renderSpan || this.renderSpan(ctx, span, rect) === false) this.drawSpan(ctx, span, rect, text);
          ctx.restore();
          if (span.id === this._selected) this.drawSelected(ctx, rect, text);
        }
        y += row;
      }
      this.moveHead();
    }

    private drawSpan(ctx: CanvasRenderingContext2D, span: TimeLineSpan, rect: TimeLineRect, text: string) {
      const state = this._states[span.state ?? ''];
      ctx.fillStyle = state?.color ?? '#94a3b8';
      ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
      ctx.fillStyle = text;
      const left = Math.max(rect.x, 0) + 9, middle = rect.y + rect.height / 2;
      const words = [span.label, state?.label].filter(Boolean) as string[], room = rect.x + rect.width - left - 6;
      const widthOf = (line: string) => ctx.measureText(line).width;
      if (rect.height < 34) ctx.fillText(shortenText(words.join(' · '), room, widthOf), left, middle);
      else words.forEach((line, i) => ctx.fillText(shortenText(line, room, widthOf), left, middle + (i - (words.length - 1) / 2) * 15));
    }

    private drawSelected(ctx: CanvasRenderingContext2D, rect: TimeLineRect, text: string) {
      ctx.strokeStyle = ctx.fillStyle = text;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.roundRect(rect.x + 1, rect.y + 1, Math.max(1, rect.width - 2), rect.height - 2, 4); ctx.stroke();
      ctx.fillRect(rect.x, rect.y, 5, rect.height);
      ctx.fillRect(rect.x + rect.width - 5, rect.y, 5, rect.height);
      ctx.lineWidth = 1;
    }

    // ── pointer: one = head, or an edge of the picked span; two = closer / along ──
    private spanAt(x: number, y: number, reach: number) {
      let top = RULER;
      const track = this._tracks.find((t) => (top += t.height ?? ROW) > y);
      if (!track || y < RULER) return null;
      const near = this._spans.filter((s) => s.track === track.id && !s.fixed && x >= this.x(s.start) - reach && x <= this.x(s.end) + reach);
      const picked = near.find((s) => s.id === this._selected);
      if (picked) {
        const left = Math.abs(x - this.x(picked.start)), right = Math.abs(x - this.x(picked.end));
        if (Math.min(left, right) <= reach) return { span: picked, side: left < right ? 'start' as const : 'end' as const };
      }
      const inside = near.find((s) => x >= this.x(s.start) && x <= this.x(s.end));
      return inside ? { span: inside, side: null } : null;
    }

    private place(e: MouseEvent) { const box = this.canvas.getBoundingClientRect(); return { x: e.clientX - box.left, y: e.clientY - box.top }; }

    @event('#view', 'pointerdown', { root: 'shadow' })
    onDown(e: PointerEvent) {
      if (e.button) return;
      const { x, y } = this.place(e);
      this.canvas.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, x);
      if (this.pointers.size > 1) {
        if (this.scrubbing) this.emit('change', { value: this.value }); // the head was let go for the pinch
        this.pinched = true;
        this.edge = null;
        this.scrubbing = false;
        this.redraw();
        return;
      }
      const hit = this.spanAt(x, y, e.pointerType === 'mouse' ? 6 : 16);
      if (hit?.side) { this.edge = { span: hit.span, side: hit.side, start: hit.span.start, end: hit.span.end }; return; }
      if (hit && hit.span.id !== this._selected) { this.selected = hit.span.id; this.emit('span-select', { id: hit.span.id }); }
      this.scrubbing = true;
      this.scrub(x);
    }

    @event('#view', 'pointermove', { root: 'shadow' })
    onMove(e: PointerEvent) {
      const { x, y } = this.place(e);
      if (!this.pointers.has(e.pointerId)) {
        this.canvas.style.cursor = this.spanAt(x, y, 6)?.side ? 'ew-resize' : '';
        return;
      }
      if (this.pinched) {
        const before = [...this.pointers.values()];
        this.pointers.set(e.pointerId, x);
        const after = [...this.pointers.values()];
        if (after.length < 2) return;
        const middle = (before[0] + before[1]) / 2, moved = (after[0] + after[1]) / 2 - middle;
        this.zoomAt(Math.max(1, Math.abs(after[0] - after[1])) / Math.max(1, Math.abs(before[0] - before[1])), this.at(middle));
        this.look(this.from - (moved / this.width) * (this.to - this.from), this.to - this.from);
      } else if (this.edge) {
        const { span, side } = this.edge;
        const range = { start: this.edge.start, end: this.edge.end, [side]: Math.min(this._max, Math.max(this._min, this.at(x))) };
        if (this.changeTo(span, range)) { Object.assign(this.edge, range); this.redraw(); }
      } else if (this.scrubbing) this.scrub(x);
    }

    @event('#view', 'pointerup', { root: 'shadow' })
    onUp(e: PointerEvent) { this.release(e, true); }

    @event('#view', 'pointercancel', { root: 'shadow' })
    onCancel(e: PointerEvent) { this.release(e, false); }

    private release(e: PointerEvent, keep: boolean) {
      if (!this.pointers.delete(e.pointerId)) return;
      const { edge, scrubbing } = this;
      this.edge = null;
      this.scrubbing = false;
      if (!this.pointers.size) this.pinched = false;
      if (scrubbing) this.emit('change', { value: this.value });
      if (!edge) return;
      this.redraw();
      const { span, start, end } = edge;
      if (keep && (start !== span.start || end !== span.end)) this.emit('span-change', { id: span.id, start, end, previous: { start: span.start, end: span.end } });
    }

    /** the change to tell, or null when it is not allowed */
    private changeTo(span: TimeLineSpan, { start, end }: { start: number; end: number }) {
      const change = { id: span.id, start, end, previous: { start: span.start, end: span.end } };
      return start < end && (this.canChange?.(change) ?? true) ? change : null;
    }

    private scrub(x: number) { this.value = this.at(Math.min(this.width, Math.max(0, x))); this.emit('input', { value: this.value }); }

    @event('#view', 'wheel', { root: 'shadow' })
    onWheel(e: WheelEvent) {
      const along = e.shiftKey ? e.deltaX || e.deltaY : e.deltaX;
      if (e.ctrlKey || e.metaKey) this.zoomAt(Math.exp(-e.deltaY / 300), this.at(this.place(e).x));
      else if (along) this.look(this.from + (along / this.width) * (this.to - this.from), this.to - this.from);
      else return;
      e.preventDefault();
    }

    @event('keydown', { root: 'light' })
    onKey(e: KeyboardEvent) {
      if (e.defaultPrevented) return;
      const side = ({ '[': 'start', ']': 'end' } as Record<string, 'start' | 'end'>)[e.key];
      if (side) {
        const span = this._spans.find((s) => s.id === this._selected && !s.fixed);
        if (!span || e.metaKey || this.pointers.size) return;
        e.preventDefault();
        const change = this.changeTo(span, { start: span.start, end: span.end, [side]: this.value });
        if (change && change[side] !== span[side]) this.emit('span-change', change);
        return;
      }
      const beside = e.key === 'ArrowUp' || e.key === 'ArrowDown' ? spanBeside(this._spans, this._tracks, this._selected, e.key === 'ArrowUp' ? -1 : 1) : undefined;
      const move = beside?.start ?? ({ ArrowLeft: this.value - this._step, ArrowRight: this.value + this._step, Home: this._min, End: this._max } as Record<string, number>)[e.key];
      if (move === undefined) return;
      e.preventDefault();
      if (beside) { this.selected = beside.id; this.emit('span-select', { id: beside.id }); }
      this.value = move;
      this.emit('input', { value: this.value });
      this.emit('change', { value: this.value });
    }

    private emit(type: string, detail: object) { this.dispatchEvent(new (w as any).CustomEvent(type, { bubbles: true, composed: true, detail })); }
  }

  return TimeLineImpl as unknown as TimeLineCtor;
};
