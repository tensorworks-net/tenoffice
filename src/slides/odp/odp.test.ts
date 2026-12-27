import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { insertDiagram, pointPath } from '../../core/drawing/edit/diagram/index.ts';
import type { Drawing, Fill, Shape, TextLevel, TextMath } from '../../core/drawing/model.ts';
import { cascadeParagraph } from '../../core/drawing/paint/paragraphs.ts';
import { readZip, writeZip } from '../../core/package/zip.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { embedded, paragraph, plainText, richText, run, type Paragraph } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import type { Presentation, Slide } from '../model.ts';
import { ppt } from '../ppt/index.ts';
import { pptx } from '../pptx/index.ts';
import { sheetOf, stylesOf } from '../resolve/index.ts';
import { fodp, odp } from './index.ts';

const again = async (presentation: Presentation): Promise<Presentation> => odp.read!(await odp.write!(presentation));
const withSlide = (change: Partial<Slide>, presentation = createPresentation()): Presentation => ({ ...presentation, slides: [{ ...presentation.slides[0]!, ...change }] });
const textsIn = (drawings: readonly Drawing[]): string[] => drawings.flatMap((drawing) => (drawing.type === 'group' ? textsIn(drawing.children) : drawing.type === 'shape' && drawing.text && plainText(drawing.text) ? [plainText(drawing.text)] : []));

test('a diagram whose text was changed becomes a group of shapes with the new text', async () => {
  const start = withSlide({ shapes: [] }), points = ['One', 'Two'].map((text) => ({ id: `{${text}}`, level: 0, text: richText(text) }));
  const { ops, selection } = insertDiagram(start, ['slides', 0, 'shapes'], { x: 50, y: 50, width: 400, height: 300 }, { layout: 'process1' }, points), opened = await pptx.read!(await pptx.write!(applyAll(start, ops)));
  expect(textsIn((await again(opened)).slides[0]!.shapes)).toEqual(['One', 'Two']);
  const edited = applyAll(opened, [{ path: [...pointPath(selection.diagram.path, 1), 'text'], set: richText('Changed') }]), { shapes } = (await again(edited)).slides[0]!;
  expect(shapes).toMatchObject([{ type: 'group' }]);
  expect(textsIn(shapes)).toEqual(['One', 'Changed']);
});

test('a new presentation comes back as it was, from a package and from one XML file', async () => {
  const presentation = createPresentation(), back = await again(presentation), flat = await fodp.read!(await fodp.write!(presentation));
  expect(back.slides).toHaveLength(presentation.slides.length);
  expect([back.width, back.height]).toEqual([960, 540]);
  expect(back.slides[0]!.shapes.map(({ placeholder }) => placeholder?.type)).toEqual(presentation.slides[0]!.shapes.map(({ placeholder }) => (placeholder?.type === 'centeredTitle' ? 'title' : placeholder?.type)));
  expect(flat.slides).toEqual(back.slides);
});

const BOX = { x: 50, y: 50, width: 400, height: 300 };

test('Impress defaults to legacy overflow only in a package and keeps the choice after editing', async () => {
  const shape: Shape = { type: 'shape', textBox: true, id: '2', frame: { ...BOX, height: 30 }, body: { anchorSide: 'left', anchor: 'bottom' }, text: richText('First') };
  const modern = withSlide({ shapes: [shape] }), packed = await odp.write!(modern);
  const unset = (data: Uint8Array) => new TextEncoder().encode(new TextDecoder().decode(data).replace(/<config:config-item [^>]*config:name="AnchoredTextOverflowLegacy"[^>]*>[^<]*<\/config:config-item>/, ''));
  const old = await odp.read!(writeZip([...readZip(packed)].map(([name, file]) => ({ name, data: name === 'settings.xml' ? unset(file.read()) : file.read(), store: name === 'mimetype' }))));
  expect(old.legacyTextOverflow).toBe(true);
  expect((await odp.read!(packed)).legacyTextOverflow).toBeFalsy();
  expect((await fodp.read!(unset(await fodp.write!(old)))).legacyTextOverflow).toBeFalsy();

  const path = ['slides', 0, 'shapes', 0], text = richText(['First', 'Second', 'Third'].map((line) => paragraph(line)));
  const edited = applyAll(old, [{ path: [...path, 'text'], set: text }]), saved = await again(edited);
  for (const doc of [saved, await fodp.read!(await fodp.write!(edited))]) {
    expect(doc.legacyTextOverflow).toBe(true);
    expect(doc.slides[0]!.shapes[0]).toMatchObject({ body: { anchor: 'bottom', anchorSide: 'left' } });
  }
  for (const format of [pptx, ppt]) {
    const anchor = async (doc: Presentation) => ((await format.read!(await format.write!(doc))).slides[0]!.shapes[0] as Shape).body?.anchor ?? 'top';
    expect(await anchor(saved)).toBe('top');
    expect(await anchor({ ...saved, legacyTextOverflow: false })).toBe('bottom');
    expect(await anchor(applyAll(saved, [{ path: [...path, 'frame'], set: BOX }]))).toBe('bottom');
  }
});

test('the generic Impress media type distinguishes an embedded sound from a movie on conversion to PowerPoint', async () => {
  const type = 'application/vnd.sun.star.media', sound = 'Chime.WAV', movie = 'Clip.AVI';
  const picture = (id: string, media: string, kind: 'audio' | 'video'): Drawing =>
    ({ type: 'picture', id, frame: BOX, image: { type: 'image' }, media: { kind, media } });
  const media = { [sound]: { type, data: Uint8Array.of(1) }, [movie]: { type, data: Uint8Array.of(2) } };
  const document = await again({ ...withSlide({ shapes: [picture('2', sound, 'audio'), picture('3', movie, 'video')] }), media });
  for (const doc of [document, await pptx.read!(await pptx.write!(document))]) {
    const [audio, video] = doc.slides[0]!.shapes;
    expect(audio).toMatchObject({ media: { kind: 'audio' } });
    expect(video).toMatchObject({ media: { kind: 'video' } });
    expect(Object.values(doc.media).map((file) => file.type).sort()).toEqual(['audio/wav', 'video/x-msvideo']);
  }
});

test('what only the end of a paragraph has does not come to its text', async () => {
  const mark: CharacterProps = { baseline: 0.5, highlight: { rgb: 'FFFF00' }, bold: true }, raised = { baseline: 0.5 };
  const shape: Drawing = { type: 'shape', id: '1', textBox: true, frame: BOX, text: richText([{ ...paragraph([run('Test'), run('up', raised)]), mark }]) };
  const [back] = (await again(withSlide({ shapes: [shape] }))).slides[0]!.shapes as [Shape], [{ content }] = back.text!.blocks as [Paragraph];
  expect(content.map(({ text, props: { baseline, highlight, bold } }) => [text, baseline || 0, highlight, bold || false])).toEqual([['Test', 0, undefined, false], ['up', 0.5, undefined, false]]);
});

test('the style of a table comes back if a table has it', async () => {
  const cell = (text: string) => ({ text: richText(text) }), red = { type: 'solid', color: { rgb: 'FF0000' } } as const;
  const table: Drawing = { type: 'table', id: '1', frame: BOX, table: { columns: [{ id: 'a', width: 200 }, { id: 'b', width: 200 }], rows: [{ id: 'r', height: 40, cells: [cell('A'), cell('B')] }], style: 'mine', parts: { firstRow: true } } };
  const styles = { mine: { name: 'mine', parts: { firstRow: { fill: red } } }, other: { name: 'other', parts: {} } };
  const back = await again({ ...withSlide({ shapes: [table] }), tableStyles: styles });
  expect(Object.keys(back.tableStyles)).toEqual(['mine']);
  expect(back.tableStyles['mine']!.parts.firstRow).toMatchObject({ fill: red });
});

test('layouts without slides stay, and guides', async () => {
  const start = createPresentation(), [id] = start.masterOrder, master = start.masters[id!]!, logo: Drawing = { type: 'shape', id: '9', frame: BOX, text: richText('Our logo') };
  const own = { ...start, masters: { [id!]: { ...master, layouts: [...master.layouts, 'mine'] } }, layouts: { ...start.layouts, mine: { ...start.layouts[master.layouts[0]!]!, name: 'Mine', shapes: [logo] } }, guides: [
    { direction: 'horizontal', at: start.height / 2 }, { direction: 'vertical', at: 72 }, { direction: 'horizontal', at: 144, userDrawn: true }] } as const satisfies Presentation;
  const { layouts, masters, guides } = await again(own);
  expect(Object.values(masters).filter(({ name }) => name === 'Mine')).toHaveLength(1);
  expect(JSON.stringify([layouts, masters])).toContain('Our logo');
  expect(guides).toEqual([{ direction: 'vertical', at: 72, userDrawn: true }, { direction: 'horizontal', at: 144, userDrawn: true }]); // not PowerPoint's own in the middle
});

test('what OpenDocument has no way to say is told', async () => {
  const start = createPresentation(), [id] = Object.keys(start.layouts), layout = start.layouts[id!]!, warnings: string[] = [], onWarning = ({ message }: { readonly message: string }): void => void warnings.push(message);
  await odp.write!(start, { onWarning });
  expect(warnings).toEqual([]);
  const asks: Shape = { type: 'shape', id: '9', placeholder: { type: 'body', index: 9, customPrompt: true }, text: richText('Who are you?') };
  await odp.write!({ ...start, firstSlideNumber: 5, layouts: { ...start.layouts, [id!]: { ...layout, shapes: [...layout.shapes, asks] } } }, { onWarning });
  expect(warnings).toEqual(['Slides are counted from 1', 'What placeholders ask for in words of the presentation\'s own is left out']);
});

test('one style of tables looks as the theme of each slide has it', async () => {
  const start = createPresentation(), [first] = start.masterOrder, master = start.masters[first!]!, theme = start.themes[master.theme]!, layout = start.layouts[master.layouts[0]!]!;
  const table: Drawing = { type: 'table', id: '1', frame: BOX, table: { columns: [{ id: 'a', width: 200 }], rows: [{ id: 'r', height: 40, cells: [{ text: richText('A') }] }], style: 'mine', parts: { firstRow: true } } };
  const slide = { ...start.slides[0]!, shapes: [table] };
  const written = new TextDecoder().decode(await fodp.write!({
    ...start, masters: { ...start.masters, two: { ...master, theme: 'blue', layouts: ['two-1'] } }, masterOrder: [first!, 'two'], layouts: { ...start.layouts, 'two-1': { ...layout, master: 'two' } },
    themes: { ...start.themes, blue: { ...theme, colors: { ...theme.colors, accent1: { rgb: '0000FF' } } } }, tableStyles: { mine: { name: 'mine', parts: { firstRow: { fill: { type: 'solid', color: { theme: 'accent1' } } } } } },
    slides: [slide, { ...slide, id: 'second', layout: 'two-1' }],
  }));
  const names = [...written.matchAll(/table:template-name="([^"]*)"/g)].map(([, name]) => name!), looks = names.map((name) => new RegExp(`table:name="${name}"[^]*?<table:first-row table:style-name="([^"]*)"`).exec(written)?.[1]);
  expect(looks.map((look) => new RegExp(`style:name="${look}"[^]*?draw:fill-color="([^"]*)"`).exec(written)?.[1])).toEqual(['#156082', '#0000ff']);
});

test('East Asian text goes by what the styles say of it, also those of the shape', async () => {
  const start = createPresentation(), [title] = start.slides[0]!.shapes, written = new TextDecoder().decode(await fodp.write!(withSlide({ shapes: [{ ...title, text: richText('A 가') } as Shape] })));
  const file = written.replace(/<style:style [^>]*style:name="[^"]*-title"[^]*?<\/style:style>/, (style) => style.replace(/style:font-(size|weight)-asian="[^"]*"/g, '').replace(/fo:font-(size|weight)="[^"]*"/g, '')
    .replace('<style:text-properties ', '<style:text-properties fo:font-size="40pt" fo:font-weight="bold" style:font-size-asian="24pt" '));
  const [shape] = (await fodp.read!(new TextEncoder().encode(file))).slides[0]!.shapes, [first] = (shape as Shape).text!.blocks as Paragraph[];
  expect(first!.content).toMatchObject([{ text: 'A ', props: {} }, { text: '가', props: { size: 24, bold: false } }]);
});

test('black text stays black when what is behind it becomes dark', async () => {
  const file = new TextDecoder().decode(await fodp.write!(withSlide({ shapes: [{ type: 'shape', id: 's', frame: BOX, text: richText('a') }] }))).replace(/<loext:theme .*?<\/loext:theme>/g, '').replace(/fo:color="#000000"/g, 'style:use-window-font-color="true"').replace(/<loext:char-complex-color [^>]*\/>/g, '');
  const plain = await fodp.read!(new TextEncoder().encode(file)), slide = plain.slides[0]!, dark: Fill = { type: 'solid', color: { rgb: '101010' } };
  expect((slide.shapes[0] as Shape).text).toEqual(richText('a'));
  expect(new TextDecoder().decode(await fodp.write!(plain))).toMatch(/<text:p>a</);
  const shapeOf = async (more: Partial<Slide>): Promise<Shape> => (await again({ ...plain, slides: [{ ...slide, ...more }] })).slides[0]!.shapes[0] as Shape;
  const colorOf = ({ listStyle, text }: Shape): unknown => (text!.blocks[0] as Paragraph).content[0]!.props.color ?? listStyle?.base?.character?.color ?? { theme: 'tx1' };
  expect([await shapeOf({ background: { fill: dark } }), await shapeOf({ shapes: [{ ...slide.shapes[0] as Shape, fill: dark }] })].map(colorOf)).toEqual([{ theme: 'dk1' }, { theme: 'dk1' }]);
});

test('contents that a layout has no place for keep their bullets beside a subtitle', async () => {
  const document = createPresentation(), { slides: [slide] } = document, bulletOf = ({ slides: [one] }: Presentation, from: Presentation): string | undefined => {
    const shape = one!.shapes.find(({ placeholder }) => placeholder?.type === 'object') as Shape;
    return cascadeParagraph(stylesOf(shape, sheetOf(from, one!), {}), 0, {}).bullet?.type;
  };
  const start = withSlide({ shapes: [...slide!.shapes, { type: 'shape', id: '9', frame: BOX, placeholder: { type: 'object', index: 4294967295 }, text: richText('a') }] }), back = await again(start);
  expect(start.layouts[slide!.layout]!.shapes.some(({ placeholder }) => placeholder?.type === 'subtitle')).toBe(true);
  expect([bulletOf(start, start), bulletOf(back, back)]).toEqual(['character', 'character']);
});

test('an equation is as large as the letters of its box', async () => {
  const omml = '<m:oMath><m:r><m:t>x</m:t></m:r></m:oMath>', text = { blocks: [paragraph([embedded({ type: 'math', omml } as TextMath, {})])] };
  const [own, usual] = (await again(withSlide({ shapes: [{ type: 'shape', id: '8', frame: BOX, text, listStyle: { base: { character: { size: 24 } }, levels: [] } }, { type: 'shape', id: '9', frame: BOX, text }] }))).slides[0]!.shapes as Shape[];
  expect([own, usual].map((shape) => (shape!.text!.blocks[0] as Paragraph).content[0]!.props.size)).toEqual([24, 18]);
});

test('what is on a layer that is not shown is hidden', async () => {
  const written = new TextDecoder().decode(await fodp.write!(withSlide({ shapes: [{ type: 'shape', id: '1', geometry: { preset: 'rect' }, frame: BOX }] })));
  const file = written.replace('</draw:layer-set>', '<draw:layer draw:name="mine" draw:display="none"/></draw:layer-set>').replace(/(<draw:custom-shape[^>]*draw:layer=")layout/, '$1mine'), said: string[] = [];
  expect((await fodp.read!(new TextEncoder().encode(file), { onWarning: ({ message }) => { said.push(message); } })).slides[0]!.shapes).toMatchObject([{ hidden: true }]);
  expect(said).toEqual([expect.stringContaining('Layers')]);
});

test('a row without a height is as high as its text', async () => {
  const table: Drawing = { type: 'table', id: '1', frame: BOX, table: { columns: [{ id: 'a', width: 400 }], rows: [{ id: 'r', height: 0, cells: [{ text: richText('A') }] }] } }, start = withSlide({ shapes: [table] });
  expect(new TextDecoder().decode(await fodp.write!(start))).toMatch(/<style:table-row-properties style:use-optimal-row-height="true"\/>/);
  expect((await again(start)).slides[0]!.shapes).toMatchObject([{ table: { rows: [{ height: 0 }] } }]);
});

test('the text of a shape in a chart has its style in the file of the chart', async () => {
  const shapes = [{ from: [0, 0], to: [0.5, 0.5], drawing: { type: 'shape', id: '1', geometry: { preset: 'rect' }, text: { blocks: [paragraph([run('in it', { bold: true })])] } } }];
  const chart = { plots: [{ id: 'a', type: 'pie' }], axes: [], series: [{ plot: 'a', index: 0, values: { values: [1, 2] } }], shapes } as const;
  const zip = readZip(await odp.write!(withSlide({ shapes: [{ type: 'chart', id: '1', frame: BOX, chart }] } as unknown as Partial<Slide>))), inner = new TextDecoder().decode(zip.get('Object 1/content.xml')!.read());
  const [, style] = /<text:p text:style-name="([^"]*)">(?:<text:span[^>]*>)?in it/.exec(inner)!;
  expect(inner).toContain(`style:name="${style}"`);
});

test('the lines of a chart title are in one paragraph', async () => {
  const chart = { plots: [{ id: 'a', type: 'pie' }], axes: [], series: [{ plot: 'a', index: 0, values: { values: [1, 2] } }], title: { text: { blocks: [paragraph([run('One')]), paragraph([run('Two')])] } } } as const;
  const written = new TextDecoder().decode(await fodp.write!(withSlide({ shapes: [{ type: 'chart', id: '1', frame: BOX, chart }] })));
  expect(/<chart:title[^]*?<\/chart:title>/.exec(written)?.[0].replace(/<text:span[^>]*>|<\/text:span>/g, '')).toMatch(/<text:p[^>]*>One<text:line-break\/>Two<\/text:p><\/chart:title>$/);
});

test('categories of a chart in groups come back', async () => {
  const categories = { values: ['Q1', 'Q2', 'Q1', 'Q2'], levels: [['2024', null, '2025', null]] };
  const chart = { plots: [{ id: 'a', type: 'bar', axes: ['x', 'y'] }], axes: [{ id: 'x', type: 'category', position: 'bottom', crosses: 'y' }, { id: 'y', type: 'value', position: 'left', crosses: 'x' }], series: [{ plot: 'a', index: 0, categories, values: { values: [1, 2, 3, 4] } }] } as const;
  const [back] = (await again(withSlide({ shapes: [{ type: 'chart', id: '1', frame: BOX, chart }] }))).slides[0]!.shapes;
  expect(back).toMatchObject({ type: 'chart', chart: { series: [{ categories, values: { values: [1, 2, 3, 4] } }] } });
});

const file = (automatic: string, shapes: string, generator = '', common = ''): Uint8Array => new TextEncoder().encode(`<?xml version="1.0"?><office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"
  xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"
  xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0" office:mimetype="application/vnd.oasis.opendocument.presentation" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" office:version="1.3">
  <office:meta><meta:generator>${generator}</meta:generator></office:meta><office:styles><style:style style:name="standard" style:family="graphic"><style:text-properties fo:font-size="18pt" fo:color="#0000ff"/></style:style>${common}</office:styles><office:automatic-styles>${automatic}</office:automatic-styles>
  <office:master-styles><style:master-page style:name="Default"/></office:master-styles>
  <office:body><office:presentation><draw:page draw:name="page1" draw:master-page-name="Default">${shapes}</draw:page></office:presentation></office:body></office:document>`);
const firstText = ({ slides: [slide] }: Presentation) => { const [shape] = slide!.shapes, sheet = [shape?.type === 'shape' && shape.text?.blocks[0], shape?.type === 'shape' && shape.listStyle?.base]; return sheet; };

test('an OLE icon stays distinct from an object showing its contents in ODP and PPTX', async () => {
  const styles = [4, 1].map((aspect) => `<style:style style:name="s${aspect}" style:family="graphic"><style:graphic-properties draw:ole-draw-aspect="${aspect}"/></style:style>`);
  const frames = [4, 1].map((aspect) => `<draw:frame draw:style-name="s${aspect}" svg:width="1cm" svg:height="1cm"><draw:object-ole><office:binary-data>AQID</office:binary-data></draw:object-ole></draw:frame>`);
  const doc = await fodp.read!(file(styles.join(''), frames.join('')));
  for (const copy of [doc, await again(doc), await pptx.read!(await pptx.write!(doc))]) {
    const [icon, content] = copy.slides[0]!.shapes;
    expect(icon).toMatchObject({ type: 'object', icon: true });
    expect(content?.type === 'object' && content.icon).toBeUndefined();
  }
});

test('the suffix of an Impress layout gives its type, and speaker notes cannot fill the slide', async () => {
  const read = (name: string, slots: string[]) => {
    const layout = `<style:presentation-page-layout style:name="${name}">${slots.map((slot) => `<presentation:placeholder presentation:object="${slot}"/>`).join('')}</style:presentation-page-layout>`;
    const source = new TextDecoder().decode(file('', '', '', layout)).replace('<draw:page ', `<draw:page presentation:presentation-page-layout-name="${name}" `);
    return fodp.read!(new TextEncoder().encode(source));
  };
  const on = (doc: Presentation) => doc.layouts[doc.slides[0]!.layout]!;
  const notes = await read('AL1T21', ['page', 'notes']);
  for (const deck of [notes, await again(notes), await pptx.read!(await pptx.write!(notes))]) {
    expect(on(deck).type).toBe('blank');
    expect(on(deck).shapes.some((item) => item.placeholder?.type === 'body')).toBe(false);
  }
  expect(on(await read('AL4T32', ['subtitle'])).type).toBe('objOnly');
  expect(on(await read('AL15T0', ['outline', 'outline', 'outline'])).type).toBe('twoObjAndObj'); // an older save
});

test('links to named group members stay named in ODP and jump to the containing slide in PowerPoint', async () => {
  const box: Shape = { type: 'shape', id: '2', name: 'Box', frame: BOX, geometry: { preset: 'rect' } };
  const base = createPresentation(), first = base.slides[0]!;
  const deck: Presentation = { ...base, slides: [
    { ...first, shapes: [{ ...box, link: { anchor: 'Inside' } }] },
    { ...first, id: '300', shapes: [{ type: 'group', id: '3', frame: BOX, inner: BOX, children: [{ ...box, name: 'Inside' }] }] },
  ] };
  const fromOdf = await again(deck);
  expect(fromOdf.slides[0]!.shapes[0]!.link?.anchor).toBe('Inside');
  for (const format of [pptx, ppt]) {
    const saved = await format.read!(await format.write!(fromOdf));
    expect(saved.slides[0]!.shapes[0]!.link?.anchor).toBe(saved.slides[1]!.id);
  }
});

test('what the automatic style of a shape says of its text counts for nothing, but for the height of its lines', async () => {
  const style = '<style:style style:name="gr1" style:family="graphic" style:parent-style-name="standard"><style:paragraph-properties fo:text-align="center" style:font-independent-line-spacing="true"/><style:text-properties fo:color="#ff0000" fo:font-size="40pt"/></style:style>';
  const [block, base] = firstText(await fodp.read!(file(style, '<draw:frame draw:style-name="gr1" svg:x="1cm" svg:y="1cm" svg:width="8cm" svg:height="4cm"><draw:text-box><text:p>One</text:p></draw:text-box></draw:frame>')));
  expect(block).toMatchObject({ props: {}, content: [{ text: 'One', props: {} }] });
  expect(base).toEqual({ paragraph: { lineHeight: 'size' } });
});

test('words are divided where the style of the shape or of the paragraph wants it, and that comes back', async () => {
  const hyphens = (name: string, family: string, value: boolean) => `<style:style style:name="${name}" style:family="${family}"><style:text-properties fo:hyphenate="${value}"/></style:style>`;
  const shape = (style: string, words: string) => `<draw:frame draw:style-name="${style}" svg:x="1cm" svg:y="1cm" svg:width="8cm" svg:height="4cm"><draw:text-box><text:p text:style-name="${words}">One</text:p></draw:text-box></draw:frame>`;
  const read = await fodp.read!(file(['true', 'false'].map((value) => hyphens(`p-${value}`, 'paragraph', value === 'true')).join(''),
    shape('divided', 'p-none') + shape('divided', 'p-false') + shape('standard', 'p-true') + shape('standard', 'p-false'), '', hyphens('divided', 'graphic', true)));
  const divided = ({ slides: [slide] }: Presentation) => slide!.shapes.map((found) => (found.type === 'shape' ? cascadeParagraph([found.listStyle], 0, (found.text!.blocks[0] as Paragraph).props).suppressHyphens === false : undefined));
  expect(divided(read)).toEqual([true, false, true, false]);
  expect((read.slides[0]!.shapes[3] as Shape).text!.blocks[0]).toMatchObject({ props: {} });
  expect(divided(await odp.read!(await odp.write!(read) as Uint8Array))).toEqual([true, false, true, false]);
});

test('draw:text-style-name says what the height of lines depends on, over the style of the shape', async () => {
  const automatic = ['true', 'false'].map((value) => `<style:style style:name="${value}" style:family="paragraph"><style:paragraph-properties style:font-independent-line-spacing="${value}"/></style:style><style:style style:name="shape-${value}" style:family="graphic"><style:paragraph-properties style:font-independent-line-spacing="${value}"/></style:style>`).join('');
  const heightOf = async (shape: string, words: string) => {
    const [, base] = firstText(await fodp.read!(file(automatic, `<draw:frame draw:style-name="shape-${shape}" draw:text-style-name="${words}" svg:x="1cm" svg:y="1cm" svg:width="8cm" svg:height="4cm"><draw:text-box><text:p>a</text:p></draw:text-box></draw:frame>`)));
    return (base as TextLevel | undefined)?.paragraph?.lineHeight;
  };
  expect([await heightOf('false', 'true'), await heightOf('true', 'false'), await heightOf('true', 'none')]).toEqual(['size', 'fonts', 'size']);
});

// As in Blue_Curve.otp, whose numbers stand at the right in 14 points, and as LibreOffice shows it for every class of placeholder.
test('draw:text-style-name counts for footers and numbers of slides, and for nothing else', async () => {
  const automatic = `<style:style style:name="words" style:family="paragraph"><style:paragraph-properties fo:text-align="end"/><style:text-properties fo:font-size="14pt"/></style:style>
    <style:style style:name="shape" style:family="presentation"><style:text-properties fo:font-size="20pt" fo:font-weight="bold"/></style:style><style:style style:name="middle" style:family="paragraph"><style:paragraph-properties fo:text-align="center"/></style:style>`;
  const lookOf = async (attributes: string, paragraph = '<text:p>a</text:p>') => {
    const presentation = await fodp.read!(file(automatic, `<draw:frame ${attributes} presentation:style-name="shape" draw:text-style-name="words" svg:x="1cm" svg:y="1cm" svg:width="8cm" svg:height="4cm"><draw:text-box>${paragraph}</draw:text-box></draw:frame>`));
    const [block, base] = firstText(presentation), { align, size, bold } = { ...(base as TextLevel | undefined)?.paragraph, ...(base as TextLevel | undefined)?.character, ...(block as Paragraph).props } as ParagraphProps & CharacterProps;
    return [align, size, bold];
  };
  for (const name of ['footer', 'page-number', 'date-time']) expect(await lookOf(`presentation:class="${name}"`)).toEqual(['end', 14, true]);
  expect(await lookOf('presentation:class="footer"', '<text:p text:style-name="middle">a</text:p>')).toEqual(['center', 14, true]);
  for (const other of ['', 'presentation:class="title"', 'presentation:class="outline"', 'presentation:class="subtitle"']) expect(await lookOf(other)).toEqual([undefined, undefined, undefined]);
});

test('text that has its formatting from the list style of its shape has it itself in the file', async () => {
  const shape: Drawing = { type: 'shape', id: '1', frame: BOX, text: richText('One'), listStyle: { base: { character: { size: 40, bold: true }, paragraph: { align: 'center' } }, levels: [] } };
  const [block] = firstText(await again(withSlide({ shapes: [shape] })));
  expect(block).toMatchObject({ props: { align: 'center' }, content: [{ props: { size: 40, bold: true } }] });
});

test('fonts in the file and what is known of them come back', async () => {
  const text = richText([paragraph([{ text: 'One', props: { font: { latin: 'Own Font' } } }])]);
  const start = withSlide({ shapes: [{ type: 'shape', id: '1', frame: BOX, text }] }), data = new Uint8Array([0, 1, 0, 0, 5, 6, 7]);
  const back = await again({ ...start, media: { ...start.media, own: { type: 'font/ttf', data } }, fonts: { 'Own Font': { family: 'swiss', pitch: 'variable', embedded: { bold: 'own' } } } });
  const { embedded, ...info } = back.fonts!['Own Font']!;
  expect(info).toEqual({ family: 'swiss', pitch: 'variable' });
  expect(back.media[embedded!.bold!]!.data).toEqual(data);
});

const box = (text: string): string => `<draw:frame svg:x="1cm" svg:y="1cm" svg:width="8cm" svg:height="4cm"><draw:text-box>${text}</draw:text-box></draw:frame>`;
const runsOf = (presentation: Presentation): unknown => { const [block] = firstText(presentation); return block && 'content' in block ? block.content : undefined; };

test('presentation fields keep their roles and PowerPoint gets the current slide count and name after editing', async () => {
  const fields = '<text:page-count>9</text:page-count><text:page-name>Old</text:page-name>'
    + '<text:file-name text:display="name">Deck</text:file-name><text:author-name text:fixed="false">Editor</text:author-name>'
    + '<text:author-name text:fixed="true">Previous</text:author-name>';
  const source = await fodp.read!(file('', box(`<text:p>${fields}</text:p>`))), first = source.slides[0]!;
  const edited = { ...source, slides: [{ ...first, name: 'Overview' }, { ...first, id: '302' }] };
  const expected = (count: string, name: string) => [
    { embed: { field: 'slidecount', text: count } }, { embed: { field: 'slidename', text: name } },
    { embed: { field: 'file2', text: 'Deck' } }, { embed: { field: 'author', text: 'Editor' } }, { text: 'Previous' },
  ];
  expect(runsOf(source)).toMatchObject(expected('1', 'Slide 1'));
  const office = await pptx.read!(await pptx.write!(edited));
  for (const doc of [await again(edited), await fodp.read!(await fodp.write!(edited)), office]) {
    expect(runsOf(doc)).toMatchObject(expected('2', 'Overview'));
    expect(firstText({ ...doc, slides: [doc.slides[1]!] })[0]).toMatchObject({ content: expected('2', 'Slide 2') });
  }
  // PowerPoint retains the displayed text in these non-native fields when a slide changes.
  const renamed = { ...office, slides: [{ ...office.slides[0]!, name: 'Changed' }] };
  expect(runsOf(await pptx.read!(await pptx.write!(renamed)))).toMatchObject(expected('2', 'Overview'));
});

test('a text link has a name of its own, separate from the visible label', async () => {
  const link = '<text:a xlink:type="simple" xlink:href="https://example.org/" office:name="Home page">Visit</text:a>';
  const opened = await fodp.read!(file('', box(`<text:p>${link}</text:p>`)));
  for (const deck of [opened, await again(opened), await pptx.read!(await pptx.write!(opened))])
    expect(runsOf(deck)).toMatchObject([{ text: 'Visit', props: { link: { url: 'https://example.org/', tooltip: 'Home page' } } }]);
});

test('a single mirror of a custom shape reverses its rotation around the same center', async () => {
  const mirror = (axis: string) => `draw:mirror-${axis}="true"`;
  const shapes = ['', mirror('vertical'), mirror('horizontal'), mirror('horizontal') + ' ' + mirror('vertical')].map((flags) =>
    `<draw:custom-shape svg:width="60pt" svg:height="100pt" draw:transform="rotate (-0.3490658504) translate (50pt 60pt)">
      <draw:enhanced-geometry draw:type="rectangle" ${flags}/></draw:custom-shape>`).join('');
  const opened = await fodp.read!(file('', shapes));
  const { x, y } = opened.slides[0]!.shapes[0]!.frame!;
  for (const deck of [opened, await again(opened), await pptx.read!(await pptx.write!(opened))]) {
    const frames = deck.slides[0]!.shapes.map(({ frame }) => frame!);
    expect(frames.map(({ rotation }) => rotation)).toEqual([20, 340, 340, 20]);
    for (const frame of frames) {
      expect(frame.x).toBeCloseTo(x, 2);
      expect(frame.y).toBeCloseTo(y, 2);
    }
  }
});

test('links have the color of the text around them if that has one, and a line only if it says so', async () => {
  const styles = '<style:style style:name="red" style:family="text"><style:text-properties fo:color="#ff0000"/></style:style>', link = '<text:a xlink:type="simple" xlink:href="https://example.com/">a link</text:a>';
  const opened = await fodp.read!(file(styles, box(`<text:p>${link} <text:span text:style-name="red">${link}</text:span></text:p>`)));
  const runs = [{ text: 'a link', props: { color: { rgb: '000080' }, underline: 'none', link: { url: 'https://example.com/', color: 'text' } } }, { text: ' ' }, { props: { color: { rgb: 'FF0000' }, underline: 'none' } }];
  expect(runsOf(opened)).toMatchObject(runs);
  expect(runsOf(await again(opened))).toMatchObject(runs);
});

test('links of other formats keep the color of the theme and their line', async () => {
  const text = richText([paragraph([{ text: 'a link', props: { link: { url: 'https://example.com/' } } }])]);
  expect(runsOf(await again(withSlide({ shapes: [{ type: 'shape', id: '1', frame: BOX, text }] })))).toMatchObject([{ props: { color: { theme: 'hlink' }, underline: 'single', link: { url: 'https://example.com/' } } }]);
});

const firstShape = ({ slides: [slide] }: Presentation): Shape => slide!.shapes[0] as Shape;
const styled = (graphic: string, element: string, shapes = `<draw:${element} draw:style-name="G" svg:width="5cm" svg:height="2cm" svg:x="1cm" svg:y="1cm"><text:p>One</text:p></draw:${element}>`): readonly [string, string] =>
  [`<style:style style:name="G" style:family="graphic"><style:graphic-properties ${graphic}/></style:style>`, shapes];

test('text goes on in another line where the version that wrote it means that, and never in the shapes of before 2005', async () => {
  const wrapOf = async (project: string, said = '', element = 'custom-shape') => firstShape(await fodp.read!(file(...styled(said, element), `OpenOffice.org/3.0$Unix OpenOffice.org_project/${project}`))).body?.wrap ?? true;
  const all = (project: string) => Promise.all(['', 'fo:wrap-option="wrap"', 'fo:wrap-option="no-wrap"'].map((said) => wrapOf(project, said)));
  expect([await all('680m7$Build-9044'), await all('300m1$Build-9300')]).toEqual([[false, false, true], [false, false, true]]);
  expect([await all('300m9$Build-9358'), await all('330m20$Build-9567'), await all('340m1$Build-9590')]).toEqual([[false, true, false], [false, true, false], [true, true, false]]);
  expect(await wrapOf('340m1$Build-9590', 'fo:wrap-option="wrap"', 'rect')).toBe(false);
});

test('how far a text shrinks is found out where the file does not say it', async () => {
  const fitOf = async (more: string) => firstShape(await fodp.read!(file(...styled(`style:shrink-to-fit="true" ${more}`, 'rect')))).body?.fit;
  expect(await fitOf('')).toEqual({ type: 'text', isOpen: true });
  expect(await fitOf('draw:fit-to-size-font-scale="62.5%"')).toEqual({ type: 'text', scale: 0.625 });
});

test('an outline in another is a hole, a picture that is not there has no look, and an empty last line is as high as the break before it', async () => {
  const [path, picture, text] = (await fodp.read!(file('<style:style style:name="T" style:family="text"><style:text-properties fo:font-size="7pt"/></style:style>', `
    <draw:path svg:width="5cm" svg:height="5cm" svg:x="0cm" svg:y="0cm" svg:viewBox="0 0 10 10" svg:d="M0 0h10v10h-10zM2 2h6v6h-6z"/>
    <draw:frame svg:width="5cm" svg:height="5cm" svg:x="0cm" svg:y="0cm"><draw:image xlink:href="https://example.com/a.png"/></draw:frame>
    <draw:rect svg:width="5cm" svg:height="5cm" svg:x="0cm" svg:y="0cm"><text:p>One<text:span text:style-name="T"><text:line-break/></text:span></text:p></draw:rect>`))).slides[0]!.shapes;
  expect(path).toMatchObject({ geometry: { custom: { paths: [{ rule: 'evenodd' }] } } });
  expect(picture).toMatchObject({ type: 'picture', fill: { type: 'none' }, line: { fill: { type: 'none' } } });
  expect(text).toMatchObject({ text: { blocks: [{ mark: { size: 7 } }] } });
});

test('files of OpenOffice 2 have bullets only where a paragraph asks for them, others where none refuses', async () => {
  const list = '<text:list-style style:name="L"><text:list-level-style-bullet text:level="1" text:bullet-char="•"><style:list-level-properties text:min-label-width="0.6cm"/></text:list-level-style-bullet></text:list-style>';
  const shapes = box('<text:list text:style-name="L"><text:list-item><text:p>One</text:p></text:list-item></text:list>');
  const bulletIn = async (generator: string): Promise<unknown> => { const [block] = firstText(await fodp.read!(file(list, shapes, generator))); return block && 'props' in block && 'bullet' in block.props ? block.props.bullet?.type : undefined; };
  expect(await bulletIn('OpenOffice.org/2.0$Linux OpenOffice.org_project/680m1$Build-8990')).toBeUndefined();
  expect(await bulletIn('OpenOffice.org/3.0$Unix OpenOffice.org_project/300m9$Build-9358')).toBe('character');
});

test('the text of a list begins where the room of the list and both indents of its paragraph come together', async () => {
  const styles = '<text:list-style style:name="L"><text:list-level-style-bullet text:level="1" text:bullet-char="•"><style:list-level-properties text:min-label-width="1cm"/></text:list-level-style-bullet></text:list-style>'
    + '<style:style style:name="P" style:family="paragraph"><style:paragraph-properties fo:margin-left="1cm" fo:text-indent="-1cm"/></style:style>';
  const shape = '<draw:frame svg:width="9cm" svg:height="9cm"><draw:text-box><text:list text:style-name="L"><text:list-item><text:p text:style-name="P">One</text:p></text:list-item></text:list></draw:text-box></draw:frame>';
  const places = await Promise.all(['LibreOffice/26.8', 'MicrosoftOffice/16.0'].map(async (generator) => {
    const [block] = firstText(await fodp.read!(file(styles, shape, generator))), { indentStart = 0, indentFirst = 0 } = (block as Paragraph).props;
    return [Math.round(indentStart), Math.round(indentFirst)];
  }));
  expect(places).toEqual([[28, -28], [28, -28]]);
});

test('round corners leave the text of a box where it is', async () => {
  const automatic = '<style:style style:name="gr1" style:family="graphic"><style:graphic-properties fo:padding="2pt"/></style:style>';
  const read = await fodp.read!(file(automatic, '<draw:frame draw:style-name="gr1" svg:x="1cm" svg:y="1cm" svg:width="200pt" svg:height="100pt"><draw:text-box draw:corner-radius="10pt"><text:p>One</text:p></draw:text-box></draw:frame>'));
  const [box] = read.slides[0]!.shapes, [back] = (await again(read)).slides[0]!.shapes;
  expect(box).toMatchObject({ geometry: { preset: 'roundRect', adjust: { adj: 10_000 } }, body: { insetLeft: -0.929, insetTop: -0.929 } });
  expect(back).toMatchObject({ geometry: (box as Shape).geometry, body: (box as Shape).body });
});
