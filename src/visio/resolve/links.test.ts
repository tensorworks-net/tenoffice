import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { richText } from '../../core/text/text.ts';
import { linksOf, selectShapes, setShapeLink } from '../edit/index.ts';
import { commonOf } from '../excalidraw/said.ts';
import { read, write } from '../files.ts';
import { paintPage } from '../layout/index.ts';
import { cellsOf, drawingOf, PLACED, shapeOf, viewIn } from '../testing.ts';
import { defaultLink, localTarget, shortcutLinks } from './links.ts';

const select = selectShapes(['pages', 0, 'shapes', 0]);
const rows = {
  First: { cells: cellsOf({ SubAddress: 'Page-1/Sea', SortKey: '10' }) },
  Second: { cells: cellsOf({ Address: 'https://example.org/help', Description: 'Help', Default: 1, Invisible: 1 }) },
  Third: { cells: cellsOf({ Address: 'https://example.org/third', SortKey: '2' }) },
  Fourth: { cells: cellsOf({ SubAddress: 'Page-1', SortKey: '2' }) },
  Bad: { cells: cellsOf({ Address: 'javascript:bad()', SubAddress: 'Page-1' }) },
};
const parts = { Hyperlink: { rows } }, help = { url: 'https://example.org/help', description: 'Help' };

test('the default link applies to the shape independently of its shortcut menu order and visibility', async () => {
  const source = drawingOf([shapeOf('1', PLACED, { sections: parts, text: richText('Help') })]);
  for (const doc of [source, await read(await write(source)), await read(await write(source, 'vdx'))]) {
    const view = viewIn(doc, '1');
    expect(linksOf(view)).toEqual([{ page: 'Page-1/Sea' }, help, { url: 'https://example.org/third' }, { page: 'Page-1' }, {}]);
    expect(defaultLink(view)).toEqual(help);
    expect(shortcutLinks(view)).toEqual([{ url: 'https://example.org/third' }, { page: 'Page-1' }, { page: 'Page-1/Sea' }]);
    expect(commonOf(view)['link']).toBe(help.url);
    expect(paintPage(doc, doc.pages[0]!, { fonts: fixedFonts() })[0]).toMatchObject({ type: 'group', link: { url: help.url } });
  }
});

test('editing and removing the default link of an instance keeps the other rows and the master', async () => {
  const original = drawingOf([shapeOf('1', PLACED, { master: '3' })], {
    masters: [{ id: '3', name: 'Resource', sheet: { cells: {}, sections: {} }, shapes: [shapeOf('5', {}, { sections: parts })] }],
  });
  const edited = applyAll(original, setShapeLink(original, select, { page: 'Page-1' }).ops);
  const removed = applyAll(edited, setShapeLink(edited, select, null).ops);
  for (const doc of [edited, await read(await write(edited))]) {
    expect(defaultLink(viewIn(doc, '1'))).toEqual({ page: 'Page-1' });
    expect(linksOf(viewIn(doc, '1'))[0]).toEqual({ page: 'Page-1/Sea' });
  }
  for (const doc of [removed, await read(await write(removed)), await read(await write(removed, 'vdx'))]) {
    expect(defaultLink(viewIn(doc, '1'))).toEqual({ page: 'Page-1/Sea' });
    expect(linksOf(viewIn(doc, '1'))).toHaveLength(4);
  }
  expect(defaultLink(viewIn(original, '1'))).toEqual(help);
  expect(removed.masters).toBe(original.masters);
});

test('internal destinations use page names and aliases, with a shape name after the slash', () => {
  const from = shapeOf('1', PLACED, { sections: { Hyperlink: { rows: { First: rows.First } } }, text: richText('To the map') });
  const doc = drawingOf([from]), first = doc.pages[0]!;
  const pages = [{ ...first, name: 'Carte', universalName: 'Page-1' }, { ...first, id: '1', name: 'Notes', universalName: 'Carte', shapes: [] }];
  expect(localTarget(pages, 'page-1/Sea')).toEqual({ page: 0, shape: 'Sea' });
  expect(localTarget(pages, 'Carte')).toEqual({ page: 0 });
  expect(localTarget(pages, 'Missing/Sea')).toBeUndefined();
  expect(paintPage({ ...doc, pages }, pages[0]!, { fonts: fixedFonts() })[0]).toMatchObject({ link: { anchor: 'Carte' } });
});

test('web link queries and named anchors are applied for navigation and kept separate for editing', async () => {
  const link = { url: 'https://example.org/docs?lang=en#old', page: 'More tips', extraInfo: 'x=41&y=7' };
  const base = drawingOf([shapeOf('1', PLACED, { text: richText('More') })]);
  const source = applyAll(base, setShapeLink(base, select, link).ops);
  const destination = 'https://example.org/docs?lang=en&x=41&y=7#More%20tips';
  for (const doc of [source, await read(await write(source)), await read(await write(source, 'vdx'))]) {
    expect(defaultLink(viewIn(doc, '1'))).toEqual(link);
    expect(commonOf(viewIn(doc, '1'))['link']).toBe(destination);
    expect(paintPage(doc, doc.pages[0]!, { fonts: fixedFonts() })[0]).toMatchObject({ link: { url: destination } });
    const other = { url: 'https://example.org/changed' };
    const changed = applyAll(doc, setShapeLink(doc, select, other).ops);
    expect(defaultLink(viewIn(changed, '1'))).toEqual(other);
  }
});
