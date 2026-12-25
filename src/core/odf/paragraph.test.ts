import { expect, test } from 'vitest';
import { serialize } from '../package/xml.ts';
import type { TabStop } from '../text/properties.ts';
import { writeTabs } from './paragraph.ts';

test('a tab stop with a leader that is none is written without', () => {
  const written = (leader: string): string => serialize(writeTabs([{ at: 72, leader: leader as TabStop['leader'] }]));
  expect(written('dot')).toContain('style:leader-style="dotted" style:leader-text="."');
  for (const none of ['none', 'x', 'constructor']) expect(written(none), none).not.toContain('leader');
});
