import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { clampView, shortenText, spanBeside, tickDistance } from '../src/TimeLine';

describe('tickDistance', () => {
  it('1, 2, 5 × 10ⁿ', () => {
    assert.deepEqual([0.03, 1, 3, 70, 600].map((least) => +tickDistance(least).toPrecision(6)), [0.05, 1, 5, 100, 1000]);
  });
  it('from the list, and past its end', () => {
    assert.deepEqual([10, 15, 16, 400].map((least) => tickDistance(least, [15, 30, 60])), [15, 15, 30, 500]);
  });
});

describe('clampView', () => {
  it('stays inside and shows at least a little', () => {
    assert.deepEqual(clampView(-5, 20, 0, 100, 10), [0, 20]);
    assert.deepEqual(clampView(95, 20, 0, 100, 10), [80, 100]);
    assert.deepEqual(clampView(50, 1, 0, 100, 10), [50, 60]);
    assert.deepEqual(clampView(50, 500, 0, 100, 10), [0, 100]);
    assert.deepEqual(clampView(0, 1, 0, 4, 10), [0, 4]);
  });
});

describe('spanBeside', () => {
  const span = (id: string, start: number, more = {}) => ({ id, track: 'work', start, end: start + 1, ...more });
  const spans = [span('late', 9), span('early', 1), span('drawn', 5, { fixed: true }), span('nowhere', 6, { track: 'gone' }), span('home', 7, { track: 'home' })];
  const beside = (picked: string | null, direction: 1 | -1) => spanBeside(spans, [{ id: 'work', label: '' }, { id: 'home', label: '' }], picked, direction)?.id;
  it('goes by start over all tracks, past what cannot be picked, and stops at the ends', () => {
    assert.deepEqual(['early', 'home', 'late'].map((id) => beside(id, 1)), ['home', 'late', undefined]);
    assert.deepEqual(['early', 'home', 'late'].map((id) => beside(id, -1)), [undefined, 'early', 'home']);
    assert.deepEqual([beside(null, 1), beside(null, -1), beside('drawn', 1)], ['early', 'late', 'early']);
    assert.equal(spanBeside([], [], null, -1), undefined);
  });
});

describe('shortenText', () => {
  const widthOf = (text: string) => [...text].length;
  it('cuts whole letters, or shows nothing', () => {
    assert.deepEqual([9, 7, 4, 1, 0].map((room) => shortenText('Meeting', room, widthOf)), ['Meeting', 'Meeting', 'Mee…', '', '']);
    assert.equal(shortenText('👍👍👍', 2, widthOf), '👍…');
  });
});
