import assert from 'node:assert/strict';
import { resolveColor, toHex } from '../../src/core/color.ts';
import type { Picture, Shape } from '../../src/core/drawing/model.ts';
import { IDENTITY, multiply, transformPoint, type Scene, type TextItem } from '../../src/core/paint/scene.ts';
import { plainText } from '../../src/core/text/text.ts';
import { fromEmu, himetric } from '../../src/core/units.ts';
import type { Presentation } from '../../src/slides/model.ts';
import { bodyOf, frameOf, paragraphOf, sheetOf } from '../../src/slides/resolve/index.ts';
import type { Example } from './example.ts';
import { checkPosition, exported, folder, imported, nodes, paragraphs, qa, shape } from './slides-qa.ts';

function painted(scene: Scene, matrix = IDENTITY): TextItem[] {
  return scene.flatMap((item) => {
    if (item.type === 'group') return painted(item.items, item.transform ? multiply(matrix, item.transform) : matrix);
    if (item.type !== 'text' || !item.fill) return [];
    const [x, y] = transformPoint(matrix, item.x, item.y);
    return [{ ...item, x, y }];
  });
}

function firstRun(doc: Presentation, item: Shape, slide = 0) {
  const sheet = sheetOf(doc, doc.slides[slide]!), p = paragraphs(item)[0]!;
  const props = { ...paragraphOf(item, p.props, sheet).character, ...(p.content[0]?.props ?? p.mark) };
  assert.ok(props.color);
  return [props.size, toHex(resolveColor(props.color, { theme: sheet.theme.colors, map: sheet.colorMap }))];
}

function picture(doc: Presentation, index = 0, slide = 0): Picture {
  const item = doc.slides[slide]!.shapes[index];
  assert.ok(item?.type === 'picture', 'Missing picture');
  return item;
}

export const legacySlides: readonly Example<Presentation>[] = [
  // The first two LibreOffice tests use the layout files in sd/qa/unit/data/xml.
  {
    file: folder + 'fdo64586.ppt', issue: 'fdo#64586', source: imported(1, 168), office: true,
    title: 'The subtitle retains the 32-point master text and its own placeholder frame',
    check(doc) {
      const item = shape(doc, 1), frame = frameOf(item, sheetOf(doc, doc.slides[0]!));
      assert.equal(item.placeholder?.type, 'subtitle');
      assert.equal(plainText(item.text!), 'Blah');
      assert.deepEqual(firstRun(doc, item), [32, '000000']);
      assert.ok(frame);
      const expected = [1397, 4912, 25198, 12180]; // fdo64586_0.xml, hundredths of a millimeter
      for (const [i, value] of [frame.x, frame.y, frame.width, frame.height].entries())
        assert.ok(Math.abs(value - himetric(expected[i]!)) <= himetric(2));
    },
  },
  {
    file: folder + 'n758621.ppt', issue: 'bnc#758621', source: imported(1, 163), office: true,
    title: 'Empty title and content placeholders retain the different fonts and colors of both layouts',
    check(doc) {
      assert.equal(doc.slides.length, 2);
      const styles = (slide: number) => [0, 1].map((i) => firstRun(doc, shape(doc, i, slide), slide));
      assert.deepEqual(styles(0), [[60, '004990'], [36, '92D050']]);
      assert.deepEqual(styles(1), [[40, 'FF0000'], [24, '000000']]);
    },
  },
  {
    file: folder + 'ppt/fdo68594.ppt', issue: 'fdo#68594', source: imported(3, 145), office: true,
    title: 'The black placeholder heading stays black on each side of the blue list item',
    async check(_, _stage, pages) {
      const words = painted((await pages())[0]!.scene);
      for (const title of ['Black title2', 'Black title3']) {
        assert.deepEqual(words.find((word) => word.text === title)?.fill, { type: 'solid', color: [0, 0, 0, 1] });
      }
      assert.deepEqual(words.find((word) => word.text === 'Blue')?.fill, { type: 'solid', color: [51, 51, 255, 1] });
    },
  },
  {
    file: folder + 'ppt/tdf49561.ppt', issue: 'tdf#49561', source: imported(2, 262), office: true,
    title: 'The rendered footer inherits 12-point Stencil from the master',
    async check(_, _stage, pages) {
      const footer = painted((await pages())[0]!.scene).find((word) => word.text === 'Footer_Text');
      assert.equal(footer?.font.family, 'Stencil');
      assert.equal(footer.font.size, 12);
    },
  },
  {
    file: folder + 'ppt/tdf93124.ppt', issue: 'tdf#93124', source: qa + 'PNGExportTests.cxx#L750', office: true,
    title: 'The first word of a bottom-aligned title remains near the top after three line breaks',
    async check(_, _stage, pages) {
      const [page] = await pages();
      assert.ok(page);
      const words = painted(page.scene), top = words.find((word) => word.text === 'top');
      assert.ok(top);
      // Baseline of the word in the region of the 320 by 180 image checked by Impress.
      const x = top.x * 320 / page.width, y = top.y * 180 / page.height;
      assert.ok(x >= 34 && x < 77 && y >= 4 && y < 30);
      assert.ok(words.some((word) => word.text === 'bottom' && word.y > top.y));
    },
  },

  // Early OpenOffice documents added to LibreOffice's crash tests
  {
    file: folder + 'odp/pass/ooo56974-1.odp', issue: 'i#56974', office: true,
    source: 'https://github.com/LibreOffice/core/commit/9cd24ca96340506e5ecd028e3a8d37de17aae3e9',
    title: 'A presentation using StartWithNavigator loads both pages with intact form labels',
    check(doc, stage) {
      if (stage !== 'office') assert.match(doc.show?.extra ?? '', /presentation:start-with-navigator="true"/);
      assert.equal(doc.slides.length, 2);
      const texts = doc.slides.map((s) => s.shapes.map((item) => {
        const text = item.type === 'object' ? item.instead?.text : item.type === 'shape' ? item.text : undefined;
        assert.ok(text);
        return plainText(text);
      }));
      assert.deepEqual(texts, [
        ['Erste Seite', 'Eine normale Textbox.', 'Einzeilig', 'Schaltfläche'],
        ['zweite Seite', 'mehrzeilig\neine Zeile\nund noch eine Zeile'],
      ]);
    },
  },
  {
    file: folder + 'odp/pass/ooo72169-1.odp', issue: 'i#72169', office: true,
    source: 'https://github.com/LibreOffice/core/commit/3a933c3af6c82eef9cbb88cfc4040ab94ebb9de0',
    title: 'Transition and property effects preserve their targets without empty animation attribute names',
    check(doc) {
      assert.equal(doc.slides.length, 2);
      const effects = doc.slides.map((s) => {
        assert.ok(s.timing?.root);
        const steps = nodes(s.timing.root);
        for (const node of steps) {
          if (node.attribute) assert.ok(node.attribute.length && node.attribute.every((name) => name.trim()));
        }
        return steps.filter((node) => node.target?.shape === s.shapes[0]?.id);
      });
      assert.ok(effects[0]!.some((node) => node.type === 'effect' && node.target?.paragraphs?.[0] === 2));
      const props = effects[1]!.flatMap((node) => node.attribute ?? []);
      for (const name of ['ppt_h', 'ppt_w', 'ppt_x', 'ppt_y', 'style.opacity', 'stroke.color']) assert.ok(props.includes(name));
    },
  },

  // Converting old Impress documents
  {
    file: folder + 'fdo71961.odp', issue: 'fdo#71961', source: exported(1, 635), office: true,
    title: 'Text frames and custom shapes preserve their individual wrapping choices',
    check(doc) {
      const sheet = sheetOf(doc, doc.slides[0]!);
      const items = [1, 2, 3].map((i) => shape(doc, i));
      assert.deepEqual(items.map((item) => plainText(item.text!)),
        ['Text to be always wrapped', 'Custom shape non-wrapped text', 'Custom shape wrapped text']);
      assert.deepEqual(items.map((item) => bodyOf(item, sheet).wrap ?? true), [true, false, true]);
    },
  },
  {
    file: folder + 'fdo71075.odp', issue: 'fdo#71075', source: imported(3, 294), office: true,
    title: 'The embedded chart keeps all three values in its Size series',
    check(doc) {
      const item = doc.slides[0]!.shapes[0];
      assert.ok(item?.type === 'chart');
      const [series] = item.chart.series;
      assert.deepEqual(series?.name?.values, ['Size']);
      assert.deepEqual(series?.values?.values, [12, 13, 14]);
    },
  },
  {
    file: folder + 'odp/tdf53970.odp', issue: 'tdf#53970', source: exported(2, 1963), office: true,
    title: 'The embedded AVI retains its video type and movie data',
    check(doc) {
      const { media } = picture(doc);
      assert.equal(media?.kind, 'video');
      assert.ok(media.media);
      const video = doc.media[media.media];
      assert.equal(video?.type, 'video/x-msvideo');
      assert.equal(String.fromCharCode(...video.data.slice(8, 12)), 'AVI ');
    },
  },
  {
    file: folder + 'odp/tdf53970_linked.odp', issue: 'tdf#53970', source: exported(2, 1973), office: true,
    title: 'The linked AVI keeps its relative movie URL',
    check(doc) {
      const { media } = picture(doc);
      assert.equal(media?.kind, 'video');
      assert.equal(media.url, '../FILEMOVE.AVI');
      assert.equal(media.media, undefined);
    },
  },
  {
    file: folder + 'odp/tdf59046.odp', issue: 'tdf#59046', source: exported(2, 999), office: true,
    title: 'The custom geometry stays a single drawing path',
    check(doc) {
      const { geometry } = shape(doc);
      assert.ok(geometry && 'custom' in geometry);
      assert.equal(geometry.custom.paths.length, 1);
      assert.ok(geometry.custom.paths[0]!.commands.length);
    },
  },
  {
    file: folder + 'odp/tdf68759.odp', issue: 'tdf#68759', source: exported(3, 193), office: true,
    title: 'Three copies of a picture keep their positions, mirroring and rotation',
    check(doc) {
      const a = picture(doc), b = picture(doc, 1), c = picture(doc, 2);
      checkPosition(a, 1687320, 1615320);
      checkPosition(b, 3847320, 1614600);
      checkPosition(c, 5934960, 1615320);
      assert.deepEqual([a, b, c].map((image) => !!image.frame?.flipH), [false, true, true]);
      assert.equal(b.frame?.rotation, 160);
    },
  },
  {
    file: folder + 'odp/tdf74670.odp', issue: 'tdf#74670', source: exported(4, 1106), office: true,
    title: 'Two uses of the same PNG share a single embedded picture',
    check(doc) {
      const id = picture(doc).image.media;
      assert.ok(id && doc.media[id]?.data.length);
      assert.equal(picture(doc, 1).image.media, id);
      assert.equal(Object.values(doc.media).filter(({ type }) => type === 'image/png').length, 1);
    },
  },
  {
    file: folder + 'odp/tdf80224.odp', issue: 'tdf#80224', source: exported(2, 522), office: true,
    title: 'The first paragraph starts in the original purple',
    check(doc) {
      assert.equal(firstRun(doc, shape(doc))[1], '6562AC');
    },
  },
  {
    file: folder + 'odp/tdf93883.odp', issue: 'tdf#93883', source: exported(2, 254), office: true,
    title: 'An empty paragraph before a list has no active bullet',
    check(doc) {
      const item = shape(doc), sheet = sheetOf(doc, doc.slides[0]!);
      const bullets = paragraphs(item).map(({ props }) => paragraphOf(item, props, sheet).paragraph?.bullet?.type);
      assert.deepEqual(bullets, ['none', 'character']);
    },
  },
  {
    file: folder + 'n828390_5.odp', issue: 'bnc#828390', source: exported(1, 523), office: true,
    title: 'The final nested bullet is three quarters of the text size',
    check(doc) {
      const props = paragraphs(shape(doc))[3]!.props;
      assert.deepEqual(props.bullet?.size, { relative: 0.75 });
    },
  },

  // Office XML regressions reported before 2016
  {
    file: folder + 'pptx/fdo83751.pptx', issue: 'fdo#83751', source: exported(1, 779),
    title: 'The custom document property Testing keeps its value',
    check(doc) {
      assert.equal(doc.properties?.custom?.['Testing'], 'Document');
    },
  },
  {
    file: folder + 'pptx/bnc591147.pptx', issue: 'bnc#591147', source: imported(3, 522),
    title: 'The first slide plays a movie and the second uses a different embedded audio file',
    check(doc) {
      const movie = picture(doc).media, sound = picture(doc, 0, 1).media;
      assert.equal(movie?.kind, 'video');
      assert.equal(sound?.kind, 'audio');
      assert.ok(sound.media && doc.media[sound.media]?.data.length);
      assert.ok(movie.media && doc.media[movie.media]?.data.length);
      assert.notEqual(movie.media, sound.media);
    },
  },
  {
    file: folder + 'pptx/n80340.pptx', issue: 'tdf#80340', source: imported(3, 925),
    title: 'The first table row stays 5.08 millimeters high',
    check(doc) {
      const item = doc.slides[0]!.shapes[0];
      assert.ok(item?.type === 'table');
      assert.equal(item.table.rows[0]?.height, himetric(508));
    },
  },
  {
    file: folder + 'pptx/tdf51340.pptx', issue: 'tdf#51340', source: imported(4, 61),
    title: 'Line spacing cascades from master and layout unless a paragraph sets its own',
    check(doc) {
      const item = shape(doc, 1), sheet = sheetOf(doc, doc.slides[0]!);
      const spacing = paragraphs(item).map(({ props }) => paragraphOf(item, props, sheet).paragraph?.lineSpacing);
      assert.deepEqual(spacing, [0.9, 1.25, 0.7, 1.9].map((multiple) => ({ multiple })));
    },
  },
  {
    file: folder + 'pptx/tdf54037.pptx', issue: 'tdf#54037', source: exported(1, 375),
    title: 'A jump to the second slide remains distinct from an instruction to advance one slide',
    check(doc) {
      const links = paragraphs(shape(doc, 1)).map((p) => p.content[0]?.props.link);
      assert.deepEqual(links, [{ anchor: doc.slides[1]!.id }, { action: 'nextslide' }]);
    },
  },
  {
    file: folder + 'pptx/tdf79082.pptx', issue: 'tdf#79082', source: exported(4, 526),
    title: 'All five tab stops retain their distances and left, centered, right and decimal alignments',
    check(doc) {
      const { tabs } = paragraphs(shape(doc, 1))[0]!.props;
      assert.deepEqual(tabs?.map(({ at }) => fromEmu(at)), [360000, 756000, 1440000, 1800000, 3240000]);
      assert.deepEqual(tabs?.map(({ align }) => align), ['start', 'start', 'center', 'end', 'decimal']);
    },
  },
  {
    file: folder + 'pptx/tdf84205.pptx', issue: 'tdf#84205', source: exported(2, 1743),
    title: 'The master retains the second dark and third accent colors of its theme',
    check(doc) {
      const { colors } = sheetOf(doc, doc.slides[0]!).theme;
      assert.deepEqual(colors.dk2, { rgb: '44546A' });
      assert.deepEqual(colors.accent3, { rgb: 'A5A5A5' });
    },
  },
  {
    file: folder + 'pptx/tdf92222.pptx', issue: 'tdf#92222', source: exported(3, 142),
    title: 'The three theme line widths stay at half, one and one-and-a-half points',
    check(doc) {
      const { lines } = sheetOf(doc, doc.slides[0]!).theme;
      assert.deepEqual(lines.map(({ width }) => width), [0.5, 1, 1.5]);
    },
  },
];
