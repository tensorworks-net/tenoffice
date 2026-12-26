import { expect, test } from 'vitest';
import { serialize, xml } from '../package/xml.ts';
import type { TabStop } from '../text/properties.ts';
import { readParagraph, writeParagraph, writeTabs } from './paragraph.ts';

test('a tab stop with a leader that is none is written without', () => {
  const written = (leader: string): string => serialize(writeTabs([{ at: 72, leader: leader as TabStop['leader'] }]));
  expect(written('dot')).toContain('style:leader-style="dotted" style:leader-text="."');
  for (const none of ['none', 'x', 'constructor']) expect(written(none), none).not.toContain('leader');
});

test('how far default tabs are apart is said in the name that LibreOffice reads too, which counts more', () => {
  const read = (attributes: Record<string, string>): number | undefined => readParagraph(xml('style:paragraph-properties', attributes)).defaultTabSize;
  expect(writeParagraph({ defaultTabSize: 72 }, { rgb: () => '' })!.attributes).toEqual({ 'style:tab-stop-distance': '72pt', 'loext:tab-stop-distance': '72pt' });
  expect([read({ 'style:tab-stop-distance': '36pt', 'loext:tab-stop-distance': '1in' }), read({ 'style:tab-stop-distance': '36pt' }), read({ 'loext:tab-stop-distance': '0cm' })]).toEqual([72, 36, undefined]);
});
