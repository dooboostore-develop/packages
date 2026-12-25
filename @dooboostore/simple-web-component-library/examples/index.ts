import 'reflect-metadata';
import definePickList, { type PickList } from '../src/PickList';
import defineTimeLine, { type TimeLine, type TimeLineChange, type TimeLineSpan } from '../src/TimeLine';

defineTimeLine(window);
definePickList(window);
const find = <T extends Element>(selector: string) => document.querySelector(selector) as T;
const clock = (minutes: number) => `${Math.floor(minutes / 60)}:${String(Math.round(minutes % 60)).padStart(2, '0')}`;

// ── a day: the plans live here, so undo does too ──
const plans: Record<string, TimeLineSpan[]> = {
  mon: [
    { id: 'sleep', track: 'home', start: 0, end: 420, label: 'Sleep', fixed: true },
    { id: 'meeting', track: 'work', start: 600, end: 660, label: 'Meeting with everybody', state: 'set' },
    { id: 'report', track: 'work', start: 780, end: 960, label: 'Report', state: 'open' },
    { id: 'dinner', track: 'home', start: 1110, end: 1200, label: 'Dinner', state: 'open' },
  ],
  tue: [{ id: 'trip', track: 'work', start: 480, end: 1080, label: 'Trip', state: 'set' }],
};
const undo: [day: string, spans: TimeLineSpan[]][] = [];
const line = find<TimeLine>('#day'), list = find<PickList>('pick-list'), said = find<HTMLOutputElement>('output');

line.formatTick = clock;
line.tickSteps = [15, 30, 60, 180, 360, 720];
line.states = { open: { label: 'can move', color: '#a7f3d0' }, set: { label: 'cannot move', color: '#fca5a5' } };
line.canChange = ({ id, start, end }) => plans[list.value!].find((s) => s.id === id)?.state !== 'set' && end - start >= 15;
line.addEventListener('span-change', (e) => {
  const { id, start, end } = (e as CustomEvent<TimeLineChange>).detail, day = list.value!, round = (v: number) => Math.round(v / 15) * 15;
  undo.push([day, plans[day]]);
  plans[day] = plans[day].map((s) => (s.id === id ? { ...s, start: round(start), end: round(end) } : s));
  show(day);
});
line.addEventListener('input', () => { said.textContent = clock(line.value); });
list.addEventListener('pick', (e) => show((e as CustomEvent<{ id: string }>).detail.id));

function show(day: string) {
  list.value = day;
  line.spans = plans[day];
  said.textContent = clock(line.value);
}
show('mon');
find('#undo').addEventListener('click', () => {
  const [day, spans] = undo.pop() ?? [];
  if (day && spans) { plans[day] = spans; show(day); }
});
find('#closer').addEventListener('click', () => line.zoom(2));
find('#wider').addEventListener('click', () => line.zoom(0.5));

// ── a sound ──
const sound = find<TimeLine>('#sound');
sound.formatTick = (seconds) => `${seconds.toFixed(1)} s`;
sound.renderSpan = (ctx, _span, rect) => {
  ctx.fillStyle = '#6366f1';
  for (let x = Math.max(0, rect.x); x < Math.min(rect.x + rect.width, ctx.canvas.clientWidth); x += 3) {
    const at = ((x - rect.x) / rect.width) * 12, loud = Math.abs(Math.sin(at * 5) * Math.sin(at * 0.9)) * rect.height;
    ctx.fillRect(x, rect.y + (rect.height - loud) / 2, 2, Math.max(1, loud));
  }
};
