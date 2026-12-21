import { describe, expect, test } from 'bun:test';
import { fitStatus, lineAt, parseLrc } from '../src/lyrics';

describe('lyrics parser', () => {
  test('parses and sorts timed lines', () => {
    expect(parseLrc('[00:02.00]second\n[00:01.00]first')).toEqual([
      { at: 1000, text: 'first' },
      { at: 2000, text: 'second' },
    ]);
  });

  test('supports multiple timestamps on one line', () => {
    expect(parseLrc('[00:01.00][00:03.00]repeat')).toEqual([
      { at: 1000, text: 'repeat' },
      { at: 3000, text: 'repeat' },
    ]);
  });

  test('returns the last line that has started', () => {
    const lines = parseLrc('[00:01.00]one\n[00:02.00]two');
    expect(lineAt(lines, 1999)?.text).toBe('one');
    expect(lineAt(lines, 2000)?.text).toBe('two');
  });

  test('keeps status text within Discord limit', () => {
    expect(fitStatus('x'.repeat(200))).toHaveLength(128);
  });
});
