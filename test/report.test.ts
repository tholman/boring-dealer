import { expect, it } from 'vitest';
import { report } from './report.ts';

it('looks into a deal, by seed, by text or by table', () => {
  const { text, wrong } = report('klondike-draw3', 'hello');
  expect(wrong).toEqual([]);
  const table = /```json\n(.*)\n```/.exec(text)![1]!;
  expect(report('klondike-draw3', table).text).toBe(text);
  expect(report('golf', '3').wrong).toEqual([]);
});

it('says which games there are', () => {
  expect(() => report('snap', '1')).toThrow(/only freecell/);
});
