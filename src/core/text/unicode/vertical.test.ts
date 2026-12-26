import { expect, test } from 'vitest';
import { isHalfWide, standingOf } from './vertical.ts';

test('signs of East Asia in lines that run down', () => {
  expect([...'ー「」（…'].map((letter) => standingOf(letter))).toEqual(Array(5).fill({ turned: true }));
  expect(standingOf('。').right).toBeGreaterThan(0.5);
  expect(standingOf('っ')).toMatchObject({ right: 0.12, up: 0.12 });
  expect([standingOf('漢'), standingOf('A'), standingOf('(')]).toEqual([{}, {}, {}]);
});
test('by the language where the usual shapes stand elsewhere', () => {
  expect([standingOf('。', 'zh-TW'), standingOf('：', 'zh-Hant-HK')]).toEqual([{}, {}]);
  expect([standingOf('。', 'zh-CN').right, standingOf('！', 'zh-CN').right, standingOf('！', 'ja-JP')]).toEqual([0.62, 0.47, {}]);
});
test('what is half as wide is turned', () => expect(['ｱ', '｡', '漢', 'Ａ'].map((letter) => isHalfWide(letter.codePointAt(0)!))).toEqual([true, true, false, false]));
