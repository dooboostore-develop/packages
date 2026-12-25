import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { clampView, shortenText, tickDistance } from '../src/TimeLine';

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

describe('shortenText', () => {
  const widthOf = (text: string) => [...text].length;
  it('cuts whole letters, or shows nothing', () => {
    assert.deepEqual([9, 7, 4, 1, 0].map((room) => shortenText('Meeting', room, widthOf)), ['Meeting', 'Meeting', 'Mee…', '', '']);
    assert.equal(shortenText('👍👍👍', 2, widthOf), '👍…');
  });
});
