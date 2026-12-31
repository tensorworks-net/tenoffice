import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { newChart } from '../../core/chart/edit/data.ts';
import { digestOf, drawnShapes } from '../../core/drawing/diagram-shapes.ts';
import { addPoint, insertDiagram, removePoints, selectPoints } from '../../core/drawing/edit/diagram/index.ts';
import type { DiagramFrame, Drawing, Group, Shape } from '../../core/drawing/model.ts';
import { little, u16, u32, u8, type Part } from '../../core/image/testing.ts';
import { writeRecord } from '../../core/ole/records.ts';
import { Package } from '../../core/package/opc.ts';
import { child, elements, parseXml, serialize } from '../../core/package/xml.ts';
import { tinyFont } from '../../../test/tiny-font.ts';
import { unwrapFont } from '../../core/fonts/sfnt.ts';
import { embedded, embeds, EMPTY_TEXT, paragraph, plainText, richText } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import type { Presentation, Slide, TimeNode, Transition } from '../model.ts';
import { stepsOf } from '../animate/index.ts';
import { addAnimation } from '../edit/animations.ts';
import { EFFECTS } from '../edit/effects/index.ts';
import { settled } from '../edit/settle.ts';
import { fitting, loadPainters } from '../layout/index.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { frameOf, paragraphOf, sheetOf } from '../resolve/index.ts';
import { potx, pptm, pptx } from './index.ts';

// What StarOffice's pictures are made of: a version, a length, and that
const versioned = (version: number, ...parts: Part[]): Uint8Array => { const data = little(...parts); return little(u16(version), u32(data.length), data); };

const blank = createPresentation();
const box = (id: string): Shape => ({ type: 'shape', id, name: `Box ${id}`, frame: { x: 10, y: 20, width: 100, height: 50 }, geometry: { preset: 'rect' }, text: richText('Text'), body: {} });
const withSlide = (changes: Partial<Slide>, others: Partial<Presentation> = {}): Presentation => ({ ...blank, ...others, slides: [{ ...blank.slides[0]!, ...changes }] });
const back = async (presentation: Presentation): Promise<Presentation> => await pptx.read!(await pptx.write!(presentation));
const parts = async (presentation: Presentation): Promise<Package> => Package.read(await pptx.write!(presentation));
const xmlOf = (file: Package, part: string): string => serialize(file.xml(part)!);

test('a new presentation comes back as it was', async () => {
  expect(await back(blank)).toEqual(blank);
});

test('PowerPoint needs a supported language on custom line break lists and accepts its name regardless of case', async () => {
  const main = '/ppt/presentation.xml', file = await parts(blank), original = xmlOf(file, main);
  for (const lang of ['', 'en-US', 'ja-jp', 'zh-cn']) {
    const warnings: string[] = [], lists = `<p:kinsoku${lang && ` lang="${lang}"`} invalStChars="林" invalEndChars="山"/>`;
    file.set(main, file.type(main), original.replace('<p:defaultTextStyle', `${lists}<p:defaultTextStyle`));
    const opened = await pptx.read!(file.write(), { onWarning: ({ message }) => warnings.push(message) });
    const language = lang === 'zh-cn' ? 'zh-CN' : 'ja-JP';
    expect(opened.lineBreakRules).toEqual({ strict: language !== 'ja-JP', custom: { language, notAtStart: '林', notAtEnd: '山' } });
    expect(warnings.some((message) => message.includes('line breaking language'))).toBe(!lang || lang === 'en-US');
    const saved = (await parts(opened)).xml(main)!;
    expect([...elements(saved, 'p:kinsoku')].map((node) => node.attributes.lang)).toEqual([language]);
  }
});

test('PowerPoint requires a connector preset even when its four turns lie outside the span of its ends', async () => {
  const connector = { start: { shape: '2', site: 0 }, end: { shape: '3', site: 2 } };
  const paths = [{ width: 200, height: 100, fill: 'none', commands: [
    ['moveTo', 0, 25], ['lineTo', 0, 0], ['lineTo', 80, 0], ['lineTo', 80, 100], ['lineTo', 200, 100], ['lineTo', 200, 75],
  ] }] as const;
  const line: Shape = { type: 'shape', id: '4', frame: { x: 10, y: 20, width: 200, height: 100 }, geometry: { custom: { paths } }, connector };
  const warnings: string[] = [], file = await pptx.write!(withSlide({ shapes: [box('2'), box('3'), line] }), { onWarning: ({ message }) => warnings.push(message) });
  expect((await pptx.read!(file)).slides[0]!.shapes[2]).toMatchObject({
    connector, frame: { x: 85, y: -30, width: 50, height: 200, rotation: 270, flipH: true },
    geometry: { preset: 'bentConnector5', adjust: { adj1: -50000, adj2: 40000, adj3: 150000 } },
  });
  expect(warnings).toContainEqual(expect.stringContaining('standard route'));
});

test('a reversed line keeps its direction as a PowerPoint connector', async () => {
  const shape: Shape = { type: 'shape', id: '2', geometry: { preset: 'lineInv' }, frame: { x: 0, y: 0, width: 40, height: 60 }, connector: {} };
  const [line] = (await back(withSlide({ shapes: [shape] }))).slides[0]!.shapes;
  expect(line).toMatchObject({ geometry: { preset: 'straightConnector1' }, frame: { flipV: true } });
});

test('a connector keeps the end on a shape later in a group and releases just the missing end', async () => {
  const start = { shape: '2', site: 1 }, frame = { x: 10, y: 20, width: 100, height: 50 };
  const line: Shape = { type: 'shape', id: '4', frame, geometry: { preset: 'straightConnector1' }, connector: { start, end: { shape: '5', site: 2 } } };
  const group: Group = { type: 'group', id: '3', frame, inner: frame, children: [box('2')] };
  const [saved] = (await back(withSlide({ shapes: [line, group] }))).slides[0]!.shapes;
  expect(saved).toMatchObject({ frame });
  expect((saved as Shape).connector).toEqual({ start });
  expect(line.connector?.end).toBeDefined();
});

test('a master missing its only theme gets the same fallback as the slide renderer', async () => {
  const file = await parts({ ...blank, themes: {} });
  const master = '/ppt/slideMasters/slideMaster1.xml', theme = file.related(master, 'theme');
  expect(theme).toBeDefined();
  expect(file.xml(theme!)?.name).toBe('a:theme');
  expect(Object.keys((await pptx.read!(file.write())).themes)).toHaveLength(1);
});

test('themes of different masters may have the same filename in different folders', async () => {
  const master = blank.masters[blank.masterOrder[0]!]!, theme = blank.themes[master.theme]!;
  const ocean = { ...theme, name: 'Ocean', colors: { ...theme.colors, accent1: { rgb: '00BBDD' } } };
  const file = await parts({ ...blank, themes: { ...blank.themes, theme2: ocean }, notesMaster: { theme: 'theme2', colorMap: master.colorMap, shapes: [] } });
  const source = '/ppt/notesMasters/notesMaster1.xml', other = '/ppt/notesMasters/theme1.xml';
  const rel = file.relationships(source).find(({ type }) => type === 'theme')!;
  file.set(other, file.type(rel.target), file.data(rel.target)!);
  file.delete(rel.target);
  file.unrelate(source, rel.id);
  file.relate(source, 'theme', other);
  const read = await pptx.read!(file.write());
  for (const deck of [read, await back(read)]) {
    expect(deck.themes[deck.masters[deck.masterOrder[0]!]!.theme]).toEqual(theme);
    expect(deck.themes[deck.notesMaster!.theme]).toEqual(ocean);
  }
});

test('a custom XML part can occupy the usual path of a slide', async () => {
  const file = await parts(blank), main = '/ppt/presentation.xml', slide = '/ppt/slides/slide1.xml', moved = '/ppt/other/presentation.xml';
  const rel = file.relationships(main).find(({ type }) => type === 'slide')!;
  file.set(moved, file.type(slide), file.data(slide)!);
  file.relate(moved, 'slideLayout', file.related(slide, 'slideLayout')!);
  file.delete(slide);
  file.unrelate(main, rel.id);
  file.relate(main, 'slide', moved, { id: rel.id });
  file.set(slide, 'application/xml', '<custom/>');
  file.relate(main, 'customXml', slide);
  const saved = await parts(await pptx.read!(file.write()));
  expect(saved.xml(saved.related(main, 'customXml')!)?.name).toBe('custom');
  expect(saved.xml(saved.related(main, 'slide')!)?.name).toBe('p:sld');
});

test('a link back to a relocated presentation stays with the presentation, without a second copy', async () => {
  const file = await parts(blank), main = '/ppt/presentation.xml', other = '/other/main.xml';
  const rel = file.relationships('').find(({ type }) => type === 'officeDocument')!;
  file.unrelate('', rel.id);
  file.relate('', 'officeDocument', other);
  file.set(other, file.type(main), file.data(main)!);
  for (const link of file.relationships(main)) file.relate(other, link.type, link.target, link);
  file.delete(main);
  file.set(main, 'application/xml', '<custom/>');
  file.relate(other, 'customXml', main);
  file.relate(main, 'backToDocument', other, { uri: 'https://example.org/backToDocument' });
  let saved = file;
  for (let i = 0; i < 2; i++) {
    saved = await parts(await pptx.read!(saved.write()));
    const data = saved.related(main, 'customXml')!;
    expect(saved.xml(data)?.name).toBe('custom');
    expect(saved.related(data, 'backToDocument')).toBe(main);
    expect(saved.names.filter((part) => saved.type(part) === saved.type(main))).toEqual([main]);
  }
});

test('the parts and ids that PowerPoint expects', async () => {
  const file = await parts(blank);
  const root = file.xml('/ppt/presentation.xml')!;
  expect(root.children.map((node) => (node as { name: string }).name)).toEqual(['p:sldMasterIdLst', 'p:sldIdLst', 'p:sldSz', 'p:notesSz', 'p:defaultTextStyle']);
  expect(child(root, 'p:sldIdLst', 'p:sldId')?.attributes['id']).toBe('256');
  expect(child(root, 'p:sldMasterIdLst', 'p:sldMasterId')?.attributes['id']).toBe('2147483648');
  expect([...elements(child(file.xml('/ppt/slideMasters/slideMaster1.xml'), 'p:sldLayoutIdLst'))]).toHaveLength(11);
  expect(file.related('/ppt/slides/slide1.xml', 'slideLayout')).toBe('/ppt/slideLayouts/slideLayout1.xml');
  expect(file.type('/ppt/presentation.xml')).toBe('application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml');
  expect(Package.read(await potx.write!(blank)).type('/ppt/presentation.xml')).toBe('application/vnd.openxmlformats-officedocument.presentationml.template.main+xml');
});

test('a layout listed twice belongs once to its own master, with a separate number even when both have the same id', async () => {
  const id = blank.masterOrder[0]!, master = blank.masters[id]!, layout = blank.layouts[master.layouts[0]!]!;
  const file = await parts({
    ...blank, masterOrder: ['other', id], masters: { other: { ...master, layouts: [id] }, [id]: { ...master, layouts: [id, id] } },
    layouts: { [id]: layout }, slides: [{ ...blank.slides[0]!, layout: id }],
  });
  expect(child(file.xml('/ppt/slideMasters/slideMaster1.xml'), 'p:sldLayoutIdLst')).toBeUndefined();
  const listed = [...elements(child(file.xml('/ppt/slideMasters/slideMaster2.xml'), 'p:sldLayoutIdLst'))];
  expect(listed).toHaveLength(1);
  const masters = [...elements(child(file.xml('/ppt/presentation.xml'), 'p:sldMasterIdLst'))];
  expect(new Set([...masters, ...listed].map(({ attributes }) => attributes['id'])).size).toBe(3);
  expect(file.related('/ppt/slideLayouts/slideLayout1.xml', 'slideMaster')).toBe('/ppt/slideMasters/slideMaster2.xml');
});

test('a presentation without a master, or with one that has no layout, gets what PowerPoint does not open it without', async () => {
  const [[id, master]] = Object.entries(blank.masters) as [[string, Presentation['masters'][string]]], slide = { ...blank.slides[0]!, shapes: [box('7')] };
  const bare = { ...blank, slides: [slide], layouts: {} }, without = await parts({ ...bare, masters: {}, masterOrder: [], themes: {} }), alone = await parts({ ...bare, masters: { [id]: { ...master, layouts: [] } } });
  for (const file of [without, alone]) {
    expect(file.names.filter((name) => /slideMasters\/s|slideLayouts\/s|theme\/t/.test(name)).toSorted()).toEqual(['/ppt/slideLayouts/slideLayout1.xml', '/ppt/slideMasters/slideMaster1.xml', '/ppt/theme/theme1.xml']);
    expect(file.related('/ppt/slides/slide1.xml', 'slideLayout')).toBe('/ppt/slideLayouts/slideLayout1.xml');
    expect((await pptx.read!(file.write())).slides[0]!.shapes).toEqual([box('7')]);
  }
  expect(xmlOf(alone, '/ppt/slideMasters/slideMaster1.xml')).toContain('type="title"');
});

test('placeholder roles depend on where a drawing occurs in PowerPoint', async () => {
  const masterId = blank.masterOrder[0]!, master = blank.masters[masterId]!, layoutId = master.layouts[0]!;
  const shapes = (['centeredTitle', 'subtitle', 'header', 'slideImage', 'footer'] as const)
    .map((type, index) => ({ ...box(String(index + 5)), placeholder: { type, index } }));
  const slide = blank.slides[0]!, notesMaster = { theme: master.theme, colorMap: master.colorMap, shapes };
  const deck = { ...blank, notesMaster, handoutMaster: notesMaster, slides: [{ ...slide, shapes, notes: { shapes } }],
    masters: { [masterId]: { ...master, shapes } }, layouts: { ...blank.layouts, [layoutId]: { ...blank.layouts[layoutId]!, shapes } } };
  const warnings: string[] = [], read = await pptx.read!(await pptx.write!(deck, { onWarning: ({ message }) => warnings.push(message) }));
  const roles = (items: readonly Drawing[]) => items.map((drawing) => drawing.placeholder?.type);
  expect(roles(read.masters[masterId]!.shapes)).toEqual(['title', 'body', 'header', 'body', 'footer']);
  for (const page of [read.slides[0]!, read.layouts[layoutId]!]) {
    expect(roles(page.shapes)).toEqual(['centeredTitle', 'subtitle', undefined, undefined, 'footer']);
    expect(page.shapes[2]).toMatchObject(box('7'));
  }
  for (const page of [read.notesMaster!, read.slides[0]!.notes!]) {
    expect(roles(page.shapes)).toEqual(['body', 'body', 'header', 'slideImage', 'footer']);
  }
  expect(roles(read.handoutMaster!.shapes)).toEqual([undefined, undefined, 'header', undefined, 'footer']);
  expect(warnings).toContainEqual(expect.stringContaining('subtitle placeholder'));
});

test('a slide has one title, and what else there is in the place of one a text box with its look', async () => {
  const title = (id: string): Shape => ({ type: 'shape', id, name: 'Title', placeholder: { type: 'title' }, text: richText('T'), body: {} });
  const presentation = withSlide({ shapes: [title('7'), title('8')] }), [first, second] = (await back(presentation)).slides[0]!.shapes as [Shape, Shape], sheet = sheetOf(presentation, presentation.slides[0]!);
  expect(first).toEqual(title('7'));
  expect(second).toMatchObject({ id: '8', textBox: true, frame: frameOf(title('8'), sheet) });
  expect(second.placeholder).toBeUndefined();
  expect(paragraphOf(second, {}, sheet)).toMatchObject(paragraphOf(title('8'), {}, sheet));
});

test('animations of shapes that are gone, or of nothing, are not written', async () => {
  const behavior = (id: string, shape?: string): TimeNode => ({ type: 'rotate', id, duration: 1, attribute: ['r'], by: 360, ...(shape && { target: { shape } }) });
  const written = async (...children: TimeNode[]): Promise<Presentation> =>
    back(withSlide({ shapes: [box('7')], timing: { root: { type: 'parallel', id: '1', children }, builds: [{ type: 'text', shape: '9', group: 0 }] } }));
  expect((await written(behavior('2', '9'), behavior('3'), behavior('4', '7'))).slides[0]!.timing).toEqual({ root: { type: 'parallel', id: '1', children: [behavior('4', '7')] } });
  expect((await written(behavior('2', '9'))).slides[0]!.timing).toBeUndefined();
  expect((await back(withSlide({ timing: {} }))).slides[0]!.timing).toEqual({}); // as in files
});

test('table styles with names get ids of the form that PowerPoint knows, the same wherever they are named', async () => {
  const table: Drawing = { type: 'table', id: '7', frame: { x: 0, y: 0, width: 72, height: 72 }, table: { style: 'plain', columns: [{ id: '1', width: 72 }], rows: [{ id: '2', height: 72, cells: [{ text: EMPTY_TEXT }] }] } };
  const { tableStyles, slides } = await back({ ...withSlide({ shapes: [table] }), tableStyles: { plain: { name: 'plain', parts: {} } } }), [id] = Object.keys(tableStyles ?? {});
  expect(id).toMatch(/^\{[\dA-F]{8}(-[\dA-F]{4}){3}-[\dA-F]{12}\}$/);
  expect(slides[0]!.shapes[0]).toMatchObject({ table: { style: id } });
});

test('an object without data, or with what another format says of it, is its picture', async () => {
  const frame = { x: 0, y: 0, width: 72, height: 72 }, objects: Drawing[] = [{ type: 'object', id: '7', frame, program: 'Excel.Chart.8' }, { type: 'object', id: '8', frame, extra: '<dr3d:scene/>' }];
  const written = xmlOf(await parts(withSlide({ shapes: objects })), '/ppt/slides/slide1.xml');
  expect(written.match(/<p:(pic|graphicFrame)>/g)).toEqual(['<p:pic>', '<p:pic>']);
  expect(written).not.toContain('dr3d');
});

test('slides are as large as PowerPoint can have them', async () => {
  expect(xmlOf(await parts({ ...blank, width: 1, height: 9999 }), '/ppt/presentation.xml')).toContain('<p:sldSz cx="914400" cy="51206400"/>');
});

test('only notes have a style for their text: PowerPoint offers to repair a handout that has one', async () => {
  const [{ theme, colorMap }] = Object.values(blank.masters) as [Presentation['masters'][string]], textStyle = { levels: [{ paragraph: { align: 'center' as const } }] };
  const file = await parts({ ...blank, handoutMaster: { theme, colorMap, shapes: [], textStyle }, notesMaster: { theme, colorMap, shapes: [], textStyle } });
  expect(['handoutMaster', 'notesMaster'].map((name) => child(file.xml(`/ppt/${name}s/${name}1.xml`)!, 'p:notesStyle') !== undefined)).toEqual([false, true]);
});

test('what is said about fonts, and those that come with it', async () => {
  const media = { 'font1.fntdata': { type: 'application/x-fontdata', data: Uint8Array.of(1, 2, 3, 4) }, 'a.ttf': { type: 'font/ttf', data: tinyFont({ family: 'Handwritten' }) }, 'b.ttf': { type: 'font/ttf', data: Uint8Array.of(5) } };
  const fonts = { Handwritten: { charset: '00', family: 'script', pitch: 'variable', embedded: { regular: 'a.ttf', bold: 'font1.fntdata', italic: 'b.ttf' } }, 'Meta Pro': { panose: '020B0504030101020102', charset: 'CC', family: 'swiss', pitch: 'variable' } } as const;
  const text = richText([paragraph([{ text: 'Text', props: { font: { latin: 'Meta Pro', looks: { latin: { name: 'Meta Pro', panose: '020B0504030101020102', pitchFamily: 34, charset: -52 } } } } }])]), warnings: string[] = [];
  const file = await pptx.write!(withSlide({ shapes: [{ ...box('7'), text }] }, { media, fonts }), { onWarning: ({ message }) => warnings.push(message) });
  const found = await pptx.read!(file), { embedded, ...look } = found.fonts!['Handwritten']!;
  expect(look).toEqual({ charset: '00', family: 'script', pitch: 'variable' });
  expect(found.fonts!['Meta Pro']).toEqual(fonts['Meta Pro']);
  expect(found.media[embedded!.bold!]).toMatchObject({ ...media['font1.fntdata'], name: expect.stringMatching(/^\/ppt\/fonts\/font\d\.fntdata$/) });
  expect(unwrapFont(found.media[embedded!.regular!]!.data)).toEqual(media['a.ttf'].data); // PowerPoint wants it packed
  expect([embedded!.italic, warnings]).toEqual([undefined, ['The font Handwritten could not be put into the file']]);
  expect(await pptx.write!(found)).toEqual(await pptx.write!(await pptx.read!(await pptx.write!(found))));
});

test('the look of a font stays where it was said, in the numbers it was said in', async () => {
  const font = '45 Helvetica Light', look = { name: font, pitchFamily: 28, charset: 0 }, theme = Object.keys(blank.themes)[0]!, [id] = blank.masterOrder;
  const master = blank.masters[id!]!, named = { latin: font, looks: { latin: look } }, silent = { ...blank.themes[theme]!, minor: { latin: font, eastAsian: '', complex: '' } };
  const text = richText([paragraph([{ text: 'a', props: { font: named } }, { text: 'b', props: { font: { latin: font, complex: font, looks: { complex: look } } } }], { bullet: { type: 'character', text: '-', font, fontLook: look } })]);
  const presentation: Presentation = { ...withSlide({ shapes: [{ ...box('7'), text }] }), themes: { ...blank.themes, [theme]: silent },
    masters: { ...blank.masters, [id!]: { ...master, titleStyle: { levels: [{ character: { font: named } }] } } } };
  const file = await parts(presentation), said = ' pitchFamily="28" charset="0"/>', faces = (part: string) => xmlOf(file, part).match(/<a:(latin|cs|buFont) [^>]*Helvetica[^>]*>/g);
  expect(faces(`/ppt/theme/${theme}.xml`)).toEqual([`<a:latin typeface="${font}"/>`]);
  expect(faces('/ppt/slideMasters/slideMaster1.xml')).toEqual([`<a:latin typeface="${font}"${said}`]);
  expect(faces('/ppt/slides/slide1.xml')).toEqual([`<a:buFont typeface="${font}"${said}`, `<a:latin typeface="${font}"${said}`, `<a:latin typeface="${font}"/>`, `<a:cs typeface="${font}"${said}`]);
  const found = await back(presentation);
  expect([found.themes[theme], found.slides[0]!.shapes]).toEqual([silent, presentation.slides[0]!.shapes]);
  expect(found.fonts).toEqual({ [font]: { charset: '00', family: 'roman' } }); // what stands in for it goes by this
});

test('an impossible font family is ignored while signed charsets survive', async () => {
  const name = 'Tahoma', font = { latin: name, looks: { latin: { name, pitchFamily: 34, charset: -128 } } };
  const text = richText([paragraph([{ text: 'Text', props: { font } }], { bullet: { type: 'character', text: '-', font: name, fontLook: font.looks.latin } })]);
  const file = await parts(withSlide({ shapes: [{ ...box('7'), text }] })), part = '/ppt/slides/slide1.xml';
  const original = new TextDecoder().decode(file.data(part));
  file.set(part, file.type(part), original.replaceAll('pitchFamily="34"', 'pitchFamily="-112"'));
  const saved = xmlOf(await parts(await pptx.read!(file.write())), part);
  expect(saved).toContain('<a:latin typeface="Tahoma" charset="-128"/>');
  expect(saved).toContain('<a:buFont typeface="Tahoma" charset="-128"/>');
});

test('PowerPoint can open a legacy paragraph with more than 32 tab stops', async () => {
  const tabs = Array.from({ length: 40 }, (_, i) => ({ at: 8 * (i + 1), align: i === 3 ? 'clear' as const : 'start' as const }));
  const text = richText([paragraph([{ text: 'Head\tTail', props: {} }], { tabs })]), warnings: string[] = [];
  const file = await pptx.write!(withSlide({ shapes: [{ ...box('7'), text }] }), { onWarning: ({ message }) => warnings.push(message) });
  expect(warnings).toContainEqual(expect.stringContaining('32 tab stops'));
  expect((await pptx.read!(file)).slides[0]!.shapes[0]).toMatchObject({
    text: { blocks: [{ props: { tabs: tabs.filter(({ align }) => align !== 'clear').slice(0, 32) } }] },
  });
  expect(tabs).toHaveLength(40);
});

test('the normal view keeps both pane sizes in thousandths of a percent', async () => {
  const part = '/ppt/viewProps.xml', main = '/ppt/presentation.xml';
  const extra = '<p:viewPr lastView="sldView"><p:normalViewPr><p:restoredLeft sz="14.988%" autoAdjust="0"/><p:restoredTop sz="94.66%"/></p:normalViewPr></p:viewPr>';
  const file = await parts({ ...blank, extra });
  expect(file.related(main, 'viewProps')).toBe(part);
  const expected = extra.replace('14.988%', '14988').replace('94.66%', '94660');
  expect(xmlOf(file, part)).toBe(expected);
  expect(xmlOf(await parts(await pptx.read!(file.write())), part)).toBe(expected);
});

test('what slides and the presentation say about themselves', async () => {
  const second: Slide = { ...blank.slides[0]!, id: '300', name: 'Second', hidden: true, showMasterShapes: false, colorMap: { ...blank.masters[blank.masterOrder[0]!]!.colorMap, bg1: 'dk1', tx1: 'lt1' }, shapes: [box('7')] };
  const presentation: Presentation = {
    ...blank,
    slides: [...blank.slides, second],
    firstSlideNumber: 5, rtl: true, hideTitleFooters: true,
    sections: [{ id: '{11111111-2222-3333-4444-555555555555}', name: 'A & B', slides: ['256', '300'] }],
    customShows: [{ id: '0', name: 'Short', slides: ['300'] }],
    guides: [{ direction: 'vertical', at: 480, color: { rgb: 'FF0000' }, userDrawn: true }, { direction: 'horizontal', at: 270, color: { rgb: 'A4A3A4' } }],
    show: { type: 'kiosk', restartAfter: 300, loop: true, slides: { show: '0' }, penColor: { rgb: '00FF00' } },
  };
  expect(await back(presentation)).toEqual(presentation);
});

test('notes get a master when there is none', async () => {
  const notes = { shapes: [{ ...box('2'), placeholder: { type: 'body', index: 1 } } as const] };
  const read = await back(withSlide({ notes }));
  expect(read.slides[0]!.notes).toEqual(notes);
  expect(read.notesMaster?.shapes.map(({ placeholder }) => placeholder?.type)).toEqual(['header', 'date', 'slideImage', 'body', 'footer', 'slideNumber']);
  expect(await back(read)).toEqual(read);
});

test('PowerPoint rejects an invalid transition option even when the transition has a fallback', async () => {
  const warnings: string[] = [];
  const transitions: Transition[] = [
    { type: 'push', options: { dir: 'up' } }, { type: 'morph', options: { option: 'byText' } }, { type: 'wheel', options: { spokes: 'five' } },
    { type: 'shred', options: { pattern: 'rect', dir: 'out' } }, { type: 'flip', options: { dir: 'd' } },
  ];
  const slides = transitions.map((transition, i) => ({ ...blank.slides[0]!, id: String(256 + i), transition }));
  const file = Package.read(await pptx.write!({ ...blank, slides }, { onWarning: ({ message }) => warnings.push(message) }));
  const said = slides.map((_, i) => xmlOf(file, `/ppt/slides/slide${i + 1}.xml`));
  for (const [i, option] of ['<p:push/>', '<p159:morph option="byObject"/>', '<p:wheel/>', '<p14:shred dir="out"/>', '<p14:flip dir="l"/>'].entries()) expect(said[i]).toContain(option);
  expect(warnings.length).toBeGreaterThan(0);
});

test('a kiosk loops as it does in the player and in the older format', async () => {
  const read = await back({ ...blank, show: { type: 'kiosk', restartAfter: 45 } });
  expect(read.show).toEqual({ type: 'kiosk', restartAfter: 45, loop: true });
});

test('slide numbers, ranges and show times fit the fields that PowerPoint reads', async () => {
  const warnings: string[] = [], presentation = withSlide({ transition: { type: 'fade', after: -1, duration: 5000000 } }, {
    firstSlideNumber: 2 ** 32, show: { type: 'kiosk', slides: { from: -1, to: 2 ** 32 }, restartAfter: -5 },
  });
  const opened = await pptx.read!(await pptx.write!(presentation, { onWarning: ({ message }) => warnings.push(message) }));
  expect(opened.firstSlideNumber).toBe(9999);
  expect(opened.show).toMatchObject({ slides: { from: 1, to: 2147483647 }, restartAfter: 0 });
  expect(opened.slides[0]!.transition).toEqual({ type: 'fade', after: 0, duration: 4294967.295 });
  expect(warnings).toHaveLength(3);
  const show = { type: 'kiosk', slides: { from: 1, to: 32768 }, restartAfter: 45, loop: true } as const;
  expect(await back({ ...blank, firstSlideNumber: 0, show })).toMatchObject({ firstSlideNumber: 0, show });
});

test('transitions: older kinds plainly, newer ones with a fade for those who do not know them', async () => {
  const push = withSlide({ transition: { type: 'push', options: { dir: 'u' }, speed: 'slow', after: 2.5, onClick: false } });
  expect(await back(push)).toEqual(push);
  expect(xmlOf(await parts(push), '/ppt/slides/slide1.xml')).toContain('<p:transition spd="slow" advClick="0" advTm="2500"><p:push dir="u"/></p:transition>');

  // PowerPoint does not open a file that says only `morph`.
  const morph = withSlide({ transition: { type: 'morph', duration: 2, speed: 'slow' } });
  expect(await back(morph)).toEqual(morph);
  const written = xmlOf(await parts(morph), '/ppt/slides/slide1.xml');
  expect(written).toContain('<mc:Choice Requires="p159"><p:transition spd="slow" p14:dur="2000"><p159:morph option="byObject"/></p:transition></mc:Choice>');
  expect(written).toContain('<mc:Fallback><p:transition spd="slow"><p:fade/></p:transition></mc:Fallback>');
});

const appear: TimeNode = {
  type: 'parallel', id: '1', duration: 'indefinite', restart: 'never', nodeType: 'tmRoot', children: [{
    type: 'sequence', id: '2', duration: 'indefinite', concurrent: true, nodeType: 'mainSeq',
    previous: [{ event: 'onPrev', delay: 0, target: { slide: true } }], next: [{ event: 'onNext', delay: 0, target: { slide: true } }],
    children: [{
      type: 'parallel', id: '3', fill: 'hold', start: [{ delay: 'indefinite' }], children: [{
        type: 'parallel', id: '4', fill: 'hold', start: [{ delay: 0 }], preset: { class: 'entr', id: 10, subtype: 0 }, group: 0, nodeType: 'clickEffect', children: [
          { type: 'set', id: '5', duration: 0.001, fill: 'hold', start: [{ delay: 0 }], target: { shape: '7', paragraphs: [0, 0] }, attribute: ['style.visibility'], to: 'visible' },
          { type: 'effect', id: '6', duration: 0.5, transition: 'in', effect: 'fade', target: { shape: '7', paragraphs: [0, 0] } },
          { type: 'animate', id: '7', duration: 0.5, attribute: ['ppt_x'], target: { shape: '7' }, steps: 'linear', valueType: 'number', keyframes: [{ at: 0, value: '#ppt_x-.5' }, { at: 1, value: '#ppt_x' }] },
        ],
      }],
    }],
  }],
};

test('animations with the shapes they move', async () => {
  const presentation = withSlide({ shapes: [box('7')], timing: { root: appear, builds: [{ type: 'text', shape: '7', group: 0, by: 'p' }] } });
  expect(await back(presentation)).toEqual(presentation);
  const written = xmlOf(await parts(presentation), '/ppt/slides/slide1.xml');
  expect(written).toContain('<p:spTgt spid="7"><p:txEl><p:pRg st="0" end="0"/></p:txEl></p:spTgt>');
  expect(written).toContain('<p:bldP spid="7" grpId="0" build="p"/>');
});

test('builds need both a matching animation group and its target shape', async () => {
  const build = { type: 'text', shape: '7', group: 0, by: 'p' } as const, warnings: string[] = [];
  const timing = { root: appear, builds: [build, { ...build, shape: '8' }, { ...build, group: 2 }] };
  const file = await pptx.write!(withSlide({ shapes: [box('7'), box('8')], timing }), { onWarning: ({ message }) => warnings.push(message) });
  expect((await pptx.read!(file)).slides[0]!.timing).toEqual({ root: appear, builds: [build] });
  expect(warnings).toEqual(['Builds without a corresponding animation are left out']);
});

test('an empty group keeps its name, frame and animation target as a transparent shape', async () => {
  const frame = box('7').frame!, warnings: string[] = [];
  const group: Group = { id: '7', name: 'Empty', type: 'group', inner: frame, frame, children: [] };
  const file = await pptx.write!(withSlide({ shapes: [group], timing: { root: appear } }), { onWarning: ({ message }) => warnings.push(message) });
  const slide = (await pptx.read!(file)).slides[0]!;
  expect(slide.shapes).toMatchObject([{ type: 'shape', id: '7', name: 'Empty', frame, fill: { type: 'none' }, line: { fill: { type: 'none' } } }]);
  expect(slide.timing?.root).toEqual(appear);
  expect(warnings).toEqual(['Empty groups become transparent rectangles in PowerPoint']);
});

test('a bounce at the end is for PowerPoint 2010 and later, the others find the animation without it', async () => {
  const node: TimeNode = { type: 'motion', id: '2', duration: 1, path: 'M 0 0 L 0.1 0 E', bounce: 0.4, target: { shape: '7' } };
  const effect: TimeNode = { type: 'parallel', id: '3', preset: { class: 'path', id: 63 }, children: [node] };
  const presentation = withSlide({ shapes: [box('7')], timing: { root: { type: 'parallel', id: '1', duration: 'indefinite', children: [effect] } } });
  expect(await back(presentation)).toEqual(presentation);
  const written = xmlOf(await parts(presentation), '/ppt/slides/slide1.xml'), [, choice, fallback] = /<mc:Choice Requires="p14">(<p:timing>.*)<\/mc:Choice><mc:Fallback>(<p:timing>.*)<\/mc:Fallback>/.exec(written)!;
  expect(choice!.match(/ p14:\w+="\d+"/g)).toEqual([' p14:presetBounceEnd="40000"', ' p14:bounceEnd="40000"']);
  expect(fallback).toBe(choice!.replaceAll(/ p14:\w+="\d+"/g, ''));
});

test('an animation of one shape within another names both as the slide does', async () => {
  const node: TimeNode = { type: 'set', id: '2', duration: 0.001, target: { shape: '7', part: { shape: '8' } }, attribute: ['style.visibility'], to: 'visible' };
  const presentation = withSlide({ shapes: [box('7'), box('8')], timing: { root: { type: 'parallel', id: '1', duration: 'indefinite', children: [node] } } });
  expect(await back(presentation)).toEqual(presentation);
  const file = await parts(presentation), written = xmlOf(file, '/ppt/slides/slide1.xml');
  expect(written).toContain('<p:spTgt spid="7"><p:subSp spid="8"/></p:spTgt>');
  file.set('/ppt/slides/slide1.xml', file.type('/ppt/slides/slide1.xml'), written.replace('<p:subSp spid="8"/>', '<p:subSp spid="08"/>'));
  expect((await pptx.read!(file.write())).slides[0]!.timing).toEqual(presentation.slides[0]!.timing);
});

test('what waits for a bookmark in a film waits for a click on it in what is older', async () => {
  const film: Drawing = { type: 'picture', id: '7', name: 'Film', frame: { x: 0, y: 0, width: 10, height: 10 }, image: { type: 'image', media: 'ppt/media/still.png' }, media: { kind: 'video', media: 'ppt/media/film.mp4', bookmarks: [{ name: 'There', at: 4 }] } };
  const waits: TimeNode = { type: 'sequence', id: '2', nodeType: 'interactiveSeq', start: [{ event: 'onMediaBookmark', delay: 0, target: { shape: '7', bookmark: 'There' } }], children: [
    { type: 'set', id: '3', duration: 0.001, target: { shape: '8' }, attribute: ['style.visibility'], to: 'visible' },
  ] };
  const presentation = withSlide({ shapes: [film, box('8')], timing: { root: { type: 'parallel', id: '1', duration: 'indefinite', children: [waits] } } }, {
    media: { 'ppt/media/still.png': { type: 'image/png', data: Uint8Array.of(1) }, 'ppt/media/film.mp4': { type: 'video/mp4', data: Uint8Array.of(2) } },
  });
  expect((await back(presentation)).slides[0]!.timing).toEqual(presentation.slides[0]!.timing);
  const written = xmlOf(await parts(presentation), '/ppt/slides/slide1.xml'), [, choice, fallback] = /<mc:Choice Requires="p14">(<p:timing>.*)<\/mc:Choice><mc:Fallback>(<p:timing>.*)<\/mc:Fallback>/.exec(written)!;
  expect(choice).toContain('<p:cond evt="onMediaBookmark" delay="0"><p:tgtEl><p14:bmkTgt spid="7" bmkName="There"/></p:tgtEl></p:cond>');
  expect(fallback).toContain('<p:cond evt="onClick" delay="0"><p:tgtEl><p:spTgt spid="7"/></p:tgtEl></p:cond>');
});

test('what only OpenDocument can say is said as PowerPoint can: lines as high as their font, and pictures of StarOffice', async () => {
  const mapping = versioned(1, u16(8), u32(0, 0, 1, 1, 1, 1), u8(1)), data = little('VCLMTF', versioned(1, u32(0), mapping, u32(100, 100, 1)), u16(103), versioned(1, u32(10, 20, 30, 40)));
  const presentation = withSlide({ shapes: [box('7'), { type: 'picture', id: '8', image: { type: 'image', media: 'Pictures/old.svm' } }] }, {
    defaultText: { base: { paragraph: { lineHeight: 'fonts' }, character: { size: 20 } }, levels: [] }, media: { 'Pictures/old.svm': { type: 'image/x-svm', data, name: 'old.svm' } },
  });
  const { slides: [slide], media } = await back(presentation), [shape, picture] = slide!.shapes;
  expect(shape?.type === 'shape' && shape.text?.blocks[0]).toMatchObject({ props: { lineSpacing: { multiple: expect.any(Number) } } });
  expect(picture?.type === 'picture' && media[picture.image.media!]).toMatchObject({ type: 'image/x-emf', name: expect.stringMatching(/\.emf$/) });
  expect(await parts(presentation)).toSatisfy((file: Package) => file.names.every((name) => !name.endsWith('.svm')));
});

test('a sound that plays may be somewhere else', async () => {
  const sound = { url: 'https://example.com/a.wav', name: 'a.wav' }, playing: TimeNode = { type: 'audio', id: '2', media: { volume: 0.8 }, target: { sound } };
  const presentation = withSlide({ timing: { root: { type: 'parallel', id: '1', duration: 'indefinite', children: [playing] } } });
  expect(await back(presentation)).toEqual(presentation);
  expect((await parts(presentation)).relationships('/ppt/slides/slide1.xml')).toContainEqual(expect.objectContaining({ type: 'audio', target: sound.url, external: true }));
});

test('timing flags for narration, full-screen playback and backwards iteration can be words', async () => {
  const children: TimeNode[] = [
    { type: 'audio', id: '2', target: { shape: '7' }, media: { narration: true } },
    { type: 'video', id: '3', target: { shape: '8' }, media: { fullScreen: true } },
    { type: 'set', id: '4', target: { shape: '9' }, attribute: ['style.visibility'], to: 'visible', iterate: { by: 'letter', delay: 0.1, backwards: true } },
  ];
  const deck = withSlide({ shapes: [box('7'), box('8'), box('9')], timing: { root: { type: 'parallel', id: '1', children } } });
  const file = await parts(deck), part = '/ppt/slides/slide1.xml';
  const spelled = xmlOf(file, part).replace(/(isNarration|fullScrn|backwards)="1"/g, '$1="true"');
  file.set(part, file.type(part), spelled);
  const opened = await pptx.read!(file.write());
  for (const copy of [opened, await back(opened)]) expect(copy.slides[0]!.timing).toEqual(deck.slides[0]!.timing);
});

test('a transition sound can say that it loops with a word as well as a digit', async () => {
  const presentation = withSlide({ transition: { type: 'fade', sound: { media: 'a.wav', loop: true } } }, { media: { 'a.wav': { type: 'audio/wav', data: Uint8Array.of(1, 2) } } });
  const file = await parts(presentation), part = '/ppt/slides/slide1.xml';
  file.set(part, file.type(part), xmlOf(file, part).replace('loop="1"', 'loop="true"'));
  expect((await pptx.read!(file.write())).slides[0]!.transition!.sound).toMatchObject({ loop: true });
});

test('a sound with a name that parts cannot have is no image', async () => {
  const presentation = withSlide({ transition: { type: 'fade', sound: { media: 'Cortázar.wav', name: 'Cortázar.wav' } } }, { media: { 'Cortázar.wav': { type: 'audio/wav', data: Uint8Array.of(1, 2) } } });
  expect((await parts(presentation)).related('/ppt/slides/slide1.xml', 'audio')).toBe('/ppt/media/media1.wav');
});

test('custom shows have distinct names and numbers, with the same number in settings and links', async () => {
  const link = { action: 'ppaction://customshow?id=short&return=true' };
  const customShows = ['0', 'short', '00', '0', '4294967296'].map((id) => ({ id, name: 'Demo', slides: ['256'] }));
  const read = await back(withSlide({ shapes: [{ ...box('7'), link }] }, { customShows, show: { slides: { show: 'short' } } }));
  const shows = read.customShows!, chosen = shows[1]!.id;
  expect(new Set(shows.map(({ name }) => name)).size).toBe(shows.length);
  expect(new Set(shows.map(({ id }) => Number(id))).size).toBe(shows.length);
  expect(shows.every(({ id }) => /^\d+$/.test(id) && Number(id) < 2 ** 32)).toBe(true);
  expect(read.show!.slides).toEqual({ show: chosen });
  expect(read.slides[0]!.shapes[0]!.link?.action).toBe(`ppaction://customshow?id=${chosen}&return=true`);
});

test('a deleted show leaves neither a selection nor a link that PowerPoint would reject', async () => {
  const link = { action: 'ppaction://customshow?id=12' }, show = { loop: true, slides: { show: '12' } };
  const read = await back(withSlide({ shapes: [{ ...box('7'), link }] }, { show }));
  expect(read.show).toEqual({ loop: true });
  expect(read.slides[0]!.shapes[0]!.link?.action).toBeUndefined();
});

test('numbered comments and authors fit in unsigned integers, with replies still attached', async () => {
  const author = '4294967296', id = author + '.4294967296';
  const comments = [{ id, author, text: richText('Q'), date: '2025-07-08' }, { id: author + '.1', author, parent: id, text: richText('A') }];
  const read = await back(withSlide({ comments }, { commentAuthors: { [author]: { name: 'Ann' } } }));
  const [parent, reply] = read.slides[0]!.comments!;
  expect(parent).toMatchObject({ author: '0', id: '0.0', date: '2025-07-08T00:00:00Z' });
  expect(reply).toMatchObject({ author: '0', id: '0.1', parent: '0.0' });
  expect(read.commentAuthors!['0']!.name).toBe('Ann');
});

test('a reply before its parent goes after it in files with numbered comments', async () => {
  const comments = [{ id: '0.2', author: '0', parent: '0.1', text: richText('Reply') }, { id: '0.1', author: '0', text: richText('Original') }];
  const read = await back(withSlide({ comments }));
  expect(read.slides[0]!.comments).toMatchObject(comments.toReversed());
});

const GUID = /^\{[\dA-F]{8}(-[\dA-F]{4}){3}-[\dA-F]{12}\}$/i;

test('modern comments require both GUIDs and a timestamp even when imported without one', async () => {
  const comments = [{ id: 'q', author: 'a', text: richText('Q') }, { id: 'r', author: 'a', parent: 'q', text: richText('A'), date: '2025-07-08' }];
  const warnings: string[] = [], document = withSlide({ comments }, { commentAuthors: { a: { name: 'Ann' } } });
  const read = await pptx.read!(await pptx.write!(document, { onWarning: ({ message }) => warnings.push(message) }));
  expect(warnings).toEqual([expect.stringContaining('1970-01-01')]);
  const [parent, reply] = read.slides[0]!.comments!;
  expect(parent).toMatchObject({ author: expect.stringMatching(GUID), id: expect.stringMatching(GUID), date: expect.stringMatching(/T00:00:00/) });
  expect(reply).toMatchObject({ author: parent!.author, id: expect.stringMatching(GUID), parent: parent!.id, date: expect.stringMatching(/^2025-07-08T00:00:00/) });
  expect(reply!.id).not.toBe(parent!.id);
  expect(read.commentAuthors![parent!.author]!.name).toBe('Ann');
});

test('imported reply chains and cycles retain every message and impossible dates are replaced', async () => {
  const comment = (id: string, parent?: string) => ({ id, author: 'Ann', text: richText(id), date: '2025-02-30T12:00:00Z', ...(parent && { parent }) });
  const comments = [comment('C', 'B'), comment('B', 'A'), comment('A'), comment('D', 'E'), comment('E', 'D'), comment('F', 'absent')];
  const warnings: string[] = [], data = await pptx.write!(withSlide({ comments }), { onWarning: ({ message }) => warnings.push(message) });
  const read = await pptx.read!(data), list = read.slides[0]!.comments!;
  expect(list.map(({ text }) => plainText(text))).toEqual(['A', 'C', 'B', 'D', 'E', 'F']);
  expect(list.map(({ parent }) => parent)).toEqual([undefined, list[0]!.id, list[0]!.id, undefined, list[3]!.id, undefined]);
  expect(list.every(({ date }) => date === '1970-01-01T00:00:00Z')).toBe(true);
  expect(warnings).toEqual([expect.stringContaining('1970-01-01'), expect.stringContaining('Nested'), expect.stringContaining('separate comment')]);
  expect((await back(read)).slides[0]!.comments).toEqual(list);
});

test('repeated slide ids keep all the slides, and the first one keeps its incoming links', async () => {
  const slide = blank.slides[0]!, linked = { ...box('7'), link: { anchor: slide.id } };
  const slides = [{ ...slide, name: 'Alpha' }, { ...slide, name: 'Beta' }, { ...slide, id: '257', name: 'Gamma', shapes: [linked] }];
  const warnings: string[] = [], read = await pptx.read!(await pptx.write!({ ...blank, slides }, { onWarning: ({ message }) => warnings.push(message) }));
  expect(read.slides.map(({ name }) => name)).toEqual(['Alpha', 'Beta', 'Gamma']);
  expect(read.slides.map(({ id }) => id)).toEqual(['256', '258', '257']);
  expect(read.slides[2]!.shapes[0]!.link?.anchor).toBe('256');
  expect(warnings).toEqual([expect.stringContaining('Repeated slide ids')]);
});

test('sections keep every slide once, including one omitted between sections', async () => {
  const slides = ['256', '257', '258', '259'].map((id) => ({ ...blank.slides[0]!, id }));
  const sections = [{ id: 'a', name: 'A', slides: ['256', '257'] }, { id: 'b', name: 'B', slides: ['257', '259', 'gone'] }];
  const read = await back({ ...blank, slides, sections });
  expect(read.sections?.map(({ slides }) => slides)).toEqual([['256', '257', '258'], ['259']]);
});

test('PowerPoint reads note sizes in EMUs and guide positions in eighths of a point, both signed 32-bit numbers', async () => {
  const guides = [{ direction: 'horizontal', at: -1e10 }, { direction: 'vertical', at: 1e10 }] as const;
  const warnings: string[] = [], document = { ...blank, notesWidth: 0, notesHeight: 250000, guides };
  const read = await pptx.read!(await pptx.write!(document, { onWarning: ({ message }) => warnings.push(message) }));
  expect([read.notesWidth, read.notesHeight]).toEqual([72, 2147482688 / 12700]); // PowerPoint saves the next eighth as zero
  expect(read.guides?.map(({ at }) => at)).toEqual([-0x80000000 / 8, 0x7fffffff / 8]);
  expect(warnings).toEqual([expect.stringContaining('Notes page size'), expect.stringContaining('Guide positions')]);
  expect(await back({ ...blank, notesHeight: 7200, notesWidth: 71.95 })).toMatchObject({ notesHeight: 7200, notesWidth: 71.95 });
});

test('PowerPoint refuses a shape or child box outside signed EMUs, even when it is off the slide', async () => {
  const over = { x: 0x80000000 / 12700, y: -0x80000001 / 12700, width: 0x80000000 / 12700, height: 12 };
  const allowed = { x: 0x7fffffff / 12700, y: -0x80000000 / 12700, width: 0x7fffffff / 12700, height: 12 };
  const start = withSlide({ shapes: [{ type: 'group', id: '7', frame: box('7').frame!, inner: over, children: [{ ...box('8'), frame: over }] }] });
  const warnings: string[] = [], onWarning = ({ message }: { message: string }) => warnings.push(message);
  const read = await pptx.read!(await pptx.write!(start, { onWarning }));
  expect(read.slides[0]!.shapes[0]).toMatchObject({ inner: allowed, children: [{ frame: allowed }] });
  expect(warnings).toEqual([expect.stringContaining('Shape positions')]);
  warnings.length = 0;
  await pptx.write!(read, { onWarning });
  expect(warnings).toEqual([]);
});

test('sections get distinct GUIDs if their ids are words or repeated', async () => {
  const existing = '{12345678-0000-0000-0000-000000000001}';
  const sections = [existing, existing, 'Another'].map((id, i) => ({ id, name: String(i), slides: i ? [] : ['256'] }));
  const read = await back({ ...blank, sections }), ids = read.sections!.map(({ id }) => id);
  expect(ids[0]).toBe(existing);
  expect(new Set(ids).size).toBe(3);
  expect(ids.every((id) => GUID.test(id))).toBe(true);
});

test('comments, the older and the present kind', async () => {
  const presentation = withSlide({
    shapes: [box('7')],
    comments: [
      { id: '1.1', author: '1', date: '2025-01-02T03:04:05.000', x: 10, y: 20, text: richText('Old') },
      { id: '{00000000-0000-0000-0000-000000000001}', author: '{A0000000-0000-0000-0000-000000000000}', date: '2025-01-02T03:04:05.000', shape: '7', text: richText('New') },
      { id: '{00000000-0000-0000-0000-000000000002}', author: '{A0000000-0000-0000-0000-000000000000}', date: '2025-01-02T03:05:05.000', parent: '{00000000-0000-0000-0000-000000000001}', text: richText('Reply') },
    ],
  }, { commentAuthors: { 1: { name: 'Ann Old', initials: 'AO', color: 0 }, '{A0000000-0000-0000-0000-000000000000}': { name: 'Ann New', initials: 'AN', user: 'ann', provider: 'None' } } });
  const file = await parts(presentation), read = await back(presentation);
  expect(read.commentAuthors).toEqual(presentation.commentAuthors);
  expect(read.slides[0]!.comments).toMatchObject(presentation.slides[0]!.comments!);
  expect(file.names.filter((name) => /comment|author/i.test(name)).sort()).toEqual(
    ['/ppt/authors.xml', '/ppt/commentAuthors.xml', '/ppt/comments/comment1.xml', '/ppt/comments/modernComment_100_0.xml']);
  expect(await back(read)).toEqual(read);
});

test('macros stay in files that may have them and are left out of others', async () => {
  const macros = { type: 'application/vnd.ms-office.vbaProject', data: new Uint8Array([1, 2]), from: { source: '/ppt/presentation.xml', id: 'rId9', type: 'vbaProject' } };
  const presentation: Presentation = { ...blank, kept: { format: 'pptx', parts: { '/ppt/vbaProject.bin': macros } } };
  expect((await pptm.read!(await pptm.write!(presentation))).kept).toEqual(presentation.kept);
  expect((await back(presentation)).kept).toBeUndefined();
  expect((await pptm.read!(await pptm.write!({ ...presentation, kept: { ...presentation.kept!, format: 'ppt' } }))).kept).toEqual(presentation.kept);
});

test('what was kept of a file of another format is no part of this one', async () => {
  const kept = { format: 'odf', parts: { 'office:settings': { type: 'text/xml', data: new TextEncoder().encode('<office:settings/>') } } };
  expect((await parts({ ...blank, kept })).names).toEqual((await parts(blank)).names);
});

test('a slide keeps what the model does not know, in its place', async () => {
  const file = Package.read(await pptx.write!(blank));
  const slide = file.xml('/ppt/slides/slide1.xml')!, tags = '/ppt/tags/tag1.xml';
  file.set(tags, 'application/vnd.openxmlformats-officedocument.presentationml.tags+xml', '<p:tagLst xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:tag name="A" val="B"/></p:tagLst>');
  const id = file.relate('/ppt/slides/slide1.xml', 'tags', tags);
  const content = child(slide, 'p:cSld')!;
  file.set('/ppt/slides/slide1.xml', file.type('/ppt/slides/slide1.xml'), { ...slide, children: slide.children.map((node) => (node === content
    ? { ...content, children: [...content.children, parseXml(`<p:custDataLst xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:tags r:id="${id}"/></p:custDataLst>`)] } : node)) });
  const read = await pptx.read!(file.write());
  expect(read.slides[0]!.extra).toBe(`<p:sld><p:cSld><p:custDataLst><p:tags r:id="tags|${tags}"/></p:custDataLst></p:cSld></p:sld>`);
  const again = await parts(read), restored = again.xml('/ppt/slides/slide1.xml')!;
  const target = child(restored, 'p:cSld', 'p:custDataLst', 'p:tags')!.attributes['r:id']!;
  expect(again.relationship('/ppt/slides/slide1.xml', target)?.target).toBe(tags);
});

test('a control is shown by its picture and stays a control', async () => {
  const before = await parts(withSlide({ shapes: [box('1')] })), slide = '/ppt/slides/slide1.xml';
  before.set('/ppt/media/seen.png', 'image/png', Uint8Array.of(1, 2, 3));
  before.set('/ppt/activeX/activeX1.xml', 'application/vnd.ms-office.activeX+xml', '<ax:ocx xmlns:ax="http://schemas.microsoft.com/office/2006/activeX" ax:classid="{1}"/>');
  const control = before.relate(slide, 'control', '/ppt/activeX/activeX1.xml'), image = before.relate(slide, 'image', '/ppt/media/seen.png');
  const picture = `<p:pic><p:nvPicPr><p:cNvPr id="4" name="Play"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${image}"/><a:stretch/></p:blipFill>`
    + '<p:spPr><a:xfrm><a:off x="12700" y="25400"/><a:ext cx="127000" cy="254000"/></a:xfrm><a:prstGeom prst="rect"/></p:spPr></p:pic>';
  const old = '<mc:Choice Requires="v"><p:control spid="7" name="Play"/></mc:Choice>', here = `<p:control name="Play" r:id="${control}" imgW="5">`;
  const controls = `<p:controls><mc:AlternateContent>${old}<mc:Fallback>${here}${picture}</p:control></mc:Fallback></mc:AlternateContent></p:controls>`;
  before.set(slide, before.type(slide), xmlOf(before, slide).replace('</p:spTree>', `</p:spTree>${controls}`)
    .replace('<p:sld ', '<p:sld xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" '));

  const read = await pptx.read!(await before.write()), [, drawing] = read.slides[0]!.shapes;
  expect(drawing).toMatchObject({ type: 'object', id: expect.stringMatching(/4$/), name: 'Play', frame: { x: 1, y: 2, width: 10, height: 20 }, image: { type: 'image' } });
  const after = await parts(read), written = xmlOf(after, slide);
  expect(written).toMatch(/<\/p:spTree><p:controls><p:control name="Play" r:id="\w+" imgW="5"><p:pic>.*<\/p:pic><\/p:control><\/p:controls>/);
  expect(after.related(slide, 'control')).toBeDefined();
  expect((await back(read)).slides[0]!.shapes).toEqual(read.slides[0]!.shapes);
});

test('a control of 2007 has its picture and its place in the VML beside the slide', async () => {
  const file = await parts(withSlide({ shapes: [box('1')] })), slide = '/ppt/slides/slide1.xml', vml = '/ppt/drawings/vmlDrawing1.vml';
  file.set('/ppt/media/seen.png', 'image/png', Uint8Array.of(1, 2, 3));
  file.set(vml, 'application/vnd.openxmlformats-officedocument.vmlDrawing', '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"><v:shape id="Box" o:spid="_x0000_s1027" '
    + `style='position:absolute;left:48pt;top:1in;width:186pt;height:36pt'><v:imagedata o:relid="${file.relate(vml, 'image', '/ppt/media/seen.png')}"/></v:shape></xml>`);
  file.relate(slide, 'vmlDrawing', vml);
  file.set(slide, file.type(slide), xmlOf(file, slide).replace('</p:spTree>', '</p:spTree><p:controls><p:control spid="1027" name="Box"/><p:control spid="1028" name="Lost"/></p:controls>'));
  const [first, ...others] = (await pptx.read!(await file.write())).slides[0]!.shapes;
  expect(others).toMatchObject([{ type: 'object', name: 'Box', frame: { x: 48, y: 72, width: 186, height: 36 }, image: { type: 'image' }, extra: '<p:control name="Box"/>' }]);
  expect(others[0]!.id).not.toBe(first!.id);
});

test('PowerPoint 2007 ink becomes editable slide paths with the original pen data in each shape', async () => {
  const file = await parts(withSlide({ shapes: [box('2')] })), slide = '/ppt/slides/slide1.xml', vml = '/ppt/drawings/vmlDrawing1.vml';
  const ink = (id: number, top: number) => `<v:shape id="_x0000_s${id}" style="position:absolute;left:1in;top:${top}pt;width:50pt;height:30pt" `
    + 'coordorigin="10,15" coordsize="100,60" path="m10,15v10,20,90,40,100,60e" filled="f" strokecolor="#7030a0" strokeweight="1.5pt">'
    + `<v:stroke endcap="round"/><o:ink i="pen${id}" annotation="t"/><p:iscomment/></v:shape>`;
  file.set(vml, 'application/vnd.openxmlformats-officedocument.vmlDrawing', '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:p="urn:schemas-microsoft-com:office:powerpoint">'
    + `<v:shape id="Other"/>${ink(1026, 90)}${ink(1027, 140)}</xml>`);
  file.relate(slide, 'vmlDrawing', vml);
  const read = await pptx.read!(file.write()), [text, first, second] = read.slides[0]!.shapes;
  expect(read.slides[0]!.shapes).toHaveLength(3);
  expect(first).toMatchObject({
    type: 'shape', frame: { x: 72, y: 90, width: 50, height: 30 },
    geometry: { custom: { paths: [{ width: 10000, height: 6000, commands: [['moveTo', 0, 0], ['cubicTo', 1000, 2000, 9000, 4000, 10000, 6000]] }] } },
    line: { width: 1.5, cap: 'round', fill: { color: { rgb: '7030A0' } } },
  });
  expect(new Set([text!.id, first!.id, second!.id]).size).toBe(3);
  const saved = await parts(read), strokes = xmlOf(saved, slide);
  expect(saved.related(slide, 'vmlDrawing')).toBeUndefined();
  expect(strokes).toMatch(/<a:custGeom>.*<p:extLst>.*<o:ink i="pen1026".*<a:custGeom>.*<o:ink i="pen1027"/);
  expect(strokes).not.toContain('Other');
  expect((await pptx.read!(saved.write())).slides[0]!.shapes).toMatchObject(read.slides[0]!.shapes);
  const moved = { ...first!, frame: { ...first!.frame!, x: 100 } };
  expect((await back(withSlide({ shapes: [moved, second!, text!] }))).slides[0]!.shapes).toMatchObject([
    { frame: { x: 100 }, geometry: (first as Shape).geometry, extra: first!.extra }, { frame: { y: 140 } }, { name: text!.name },
  ]);
});

test('an unreadable optional VML part leaves ordinary slide shapes in place', async () => {
  const file = await parts(withSlide({ shapes: [box('2')] })), slide = '/ppt/slides/slide1.xml', vml = '/ppt/drawings/vmlDrawing1.vml';
  file.set(vml, 'application/vnd.openxmlformats-officedocument.vmlDrawing', '<xml><v:shape');
  file.relate(slide, 'vmlDrawing', vml);
  const warnings: string[] = [], read = await pptx.read!(file.write(), { onWarning: ({ message }) => warnings.push(message) });
  expect(read.slides[0]!.shapes).toMatchObject([{ name: 'Box 2' }]);
  expect(warnings).toContainEqual(expect.stringContaining(vml));
});

test('a worksheet without a preview has the empty picture PowerPoint requires and no image relationship', async () => {
  const sheet = { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', data: Uint8Array.of(1, 2, 3) };
  const frame = box('7').frame!, slide = '/ppt/slides/slide1.xml';
  const doc = withSlide({ shapes: [{ type: 'object', id: '7', frame, program: 'Excel.Sheet.12', data: 'a.xlsx' }] }, { media: { 'a.xlsx': sheet } });
  const file = await parts(doc), ole = child(file.xml(slide), 'p:cSld', 'p:spTree', 'p:graphicFrame', 'a:graphic', 'a:graphicData', 'p:oleObj');
  const pic = child(ole, 'p:pic');
  expect(child(pic, 'p:nvPicPr', 'p:cNvPr')?.attributes).toMatchObject({ name: '', descr: '' });
  expect(child(pic, 'p:blipFill')?.children).toEqual([]);
  expect(child(pic, 'p:spPr')).toBeDefined();
  expect(file.relationships(slide).some(({ type }) => type === 'image')).toBe(false);
  const saved = await back(await pptx.read!(file.write())), item = saved.slides[0]!.shapes[0];
  expect(item?.type === 'object' && item.image).toBeUndefined();
  expect(item?.type === 'object' && saved.media[item.data!]!.data).toEqual(sheet.data);
});

test('the legacyDrawing relationship supplies the preview of an older embedded worksheet', async () => {
  const data = Uint8Array.of(3, 4), preview = Uint8Array.of(5, 6);
  const file = await parts(withSlide({ shapes: [{ type: 'object', id: '7', program: 'Excel.Sheet.8', data: 'sheet', frame: box('7').frame! }] },
    { media: { sheet: { type: 'application/vnd.ms-excel', data } } }));
  const slide = '/ppt/slides/slide1.xml', vml = '/ppt/drawings/legacyDrawing1.vml';
  file.set('/ppt/media/preview.png', 'image/png', preview);
  file.set(vml, 'application/vnd.openxmlformats-officedocument.vmlDrawing', '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">'
    + `<v:shape id="Chart" o:spid="_x0000_s7"><v:imagedata o:relid="${file.relate(vml, 'image', '/ppt/media/preview.png')}"/></v:shape></xml>`);
  file.relate(slide, 'legacyDrawing', vml, { uri: 'http://schemas.microsoft.com/office/2006/relationships/legacyDrawing' });
  file.set(slide, file.type(slide), xmlOf(file, slide).replace('<p:oleObj ', '<p:oleObj spid="_x0000_s7" '));
  const saved = await back(await pptx.read!(file.write())), item = saved.slides[0]!.shapes[0];
  expect(item?.type === 'object' && saved.media[item.data!]!.data).toEqual(data);
  expect(item?.type === 'object' && saved.media[item.image!.media!]!.data).toEqual(preview);
});

test.each(['vmlDrawing', 'legacyDrawing'])('a diagram of PowerPoint 2003 in %s becomes a group of shapes, with its texts', async (relationship) => {
  const file = await parts(withSlide({ shapes: [box('1')] })), slide = '/ppt/slides/slide1.xml', vml = '/ppt/drawings/vmlDrawing1.vml', text = '/ppt/drawings/legacyDiagramText1.bin';
  const atoms = [writeRecord(3999, Uint8Array.of(4, 0, 0, 0)), writeRecord(4008, new TextEncoder().encode('Boss'))];
  file.set(text, 'application/vnd.ms-office.legacyDiagramText', writeRecord(0x1022, atoms, { version: 15 }));
  const id = file.relate(vml, 'legacyDiagramText', text, { uri: 'http://schemas.microsoft.com/office/2006/relationships/legacyDiagramText' });
  file.set(vml, 'application/vnd.openxmlformats-officedocument.vmlDrawing', '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:p="urn:schemas-microsoft-com:office:powerpoint">'
    + '<v:group id="_x0000_s7" style="width:100pt;height:50pt" coordsize="1000,500"><v:shape type="#_x0000_t75" style="width:1000;height:500"/>'
    + `<v:rect style="left:100;top:100;width:200;height:100"><p:textdata id="${id}"/></v:rect></v:group></xml>`);
  file.relate(slide, relationship, vml);
  file.set(slide, file.type(slide), xmlOf(file, slide).replace('</p:spTree>', '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="7" name="Chart"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>'
    + '<p:xfrm><a:off x="0" y="0"/><a:ext cx="2540000" cy="1270000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/compatibility">'
    + '<com:legacyDrawing xmlns:com="http://schemas.openxmlformats.org/drawingml/2006/compatibility" spid="_x0000_s7"/></a:graphicData></a:graphic></p:graphicFrame></p:spTree>'));
  const read = await pptx.read!(await file.write()), group = read.slides[0]!.shapes[1] as Group;
  expect(group).toMatchObject({ type: 'group', name: 'Chart', frame: { width: 200, height: 100 }, inner: { width: 100, height: 50 } });
  expect(group.children).toMatchObject([{ type: 'shape', frame: { x: 10, y: 10, width: 20, height: 10 }, text: { blocks: [{ content: [{ text: 'Boss' }] }] } }]);
  expect((await back(read)).slides[0]!.shapes[1]).toMatchObject({ type: 'group', children: [{ text: { blocks: [{ content: [{ text: 'Boss' }] }] } }] });
});

test('a damaged file gives what can be read, and says what cannot', async () => {
  const file = Package.read(await pptx.write!({ ...blank, slides: [...blank.slides, { ...blank.slides[0]!, id: '257' }] }));
  file.set('/ppt/slides/slide1.xml', file.type('/ppt/slides/slide1.xml'), '<p:sld');
  const warnings: string[] = [];
  const read = await pptx.read!(file.write(), { onWarning: ({ where }) => warnings.push(where ?? '') });
  expect(read.slides.map(({ id }) => id)).toEqual(['257']);
  expect(warnings).toContain('/ppt/slides/slide1.xml');
});

test('only the first slides, for a picture of the file', async () => {
  const [slide] = blank.slides, media = { a: { type: 'image/png', data: new Uint8Array(9) } };
  const picture = (id: string): Slide => ({ ...slide!, id, background: { fill: { type: 'image', media: 'a' } } });
  const file = await pptx.write!({ ...blank, media, slides: [{ ...slide!, id: '300' }, picture('301')] });
  const first = await pptx.read!(file, { first: 1 }), whole = await pptx.read!(file);
  expect(first).toEqual({ ...whole, slides: whole.slides.slice(0, 1), media: {} });
  expect(Object.keys(whole.media)).toHaveLength(1);
});

test('a diagram that is on two slides has files of its own on each', async () => {
  const base = createPresentation(), slide = base.slides[0]!, encode = (text: string) => new TextEncoder().encode(text), dsp = 'http://schemas.microsoft.com/office/drawing/2008/diagram';
  const media = {
    'data1.xml': {
      type: 'application/vnd.openxmlformats-officedocument.drawingml.diagramData+xml', name: '/ppt/diagrams/data1.xml', data: encode('<dgm:dataModel xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" '
        + `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><dgm:extLst><a:ext uri="${dsp}"><dsp:dataModelExt xmlns:dsp="${dsp}" relId="rId6" minVer="12"/></a:ext></dgm:extLst></dgm:dataModel>`),
    },
    'drawing1.xml': {
      type: 'application/vnd.ms-office.drawingml.diagramDrawing+xml', name: '/ppt/diagrams/drawing1.xml',
      data: encode(`<dsp:drawing xmlns:dsp="${dsp}"><dsp:spTree><dsp:sp modelId="{1}"><dsp:nvSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvSpPr/></dsp:nvSpPr><dsp:spPr/></dsp:sp></dsp:spTree></dsp:drawing>`),
    },
  };
  const diagram = { type: 'diagram', id: '3', frame: { x: 0, y: 0, width: 100, height: 100 }, parts: { data: 'data1.xml', drawing: 'drawing1.xml' } } as const, notes = { shapes: [] };
  const back = await pptx.read!(await pptx.write!({ ...base, media, slides: [{ ...slide, shapes: [diagram], notes }, { ...slide, id: '300', shapes: [{ ...diagram, id: '2' }, diagram] }] }));
  const diagrams = back.slides.flatMap(({ shapes }) => shapes);
  expect(diagrams).toMatchObject(Array(3).fill({ shapes: [{ type: 'shape' }] }));
  expect(new Set(diagrams.map((drawing) => (drawing.type === 'diagram' ? drawing.parts.data : undefined))).size).toBe(3);
});

test('a link in a diagram leads to a slide, and does not take the slide for a picture', async () => {
  const base = createPresentation(), slide = base.slides[0]!, encode = (text: string) => new TextEncoder().encode(text);
  const type = 'application/vnd.openxmlformats-officedocument.drawingml.diagramData+xml';
  const media = { 'data1.xml': {
    type, name: '/ppt/diagrams/data1.xml', data: encode('<dgm:dataModel xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram"/>'),
    relationships: [{ id: 'rId5', type: 'slide', target: '300', anchor: true as const }, { id: 'rId6', type: 'slide', target: '999', anchor: true as const }],
  } };
  const diagram = { type: 'diagram', id: '2', frame: { x: 0, y: 0, width: 100, height: 100 }, parts: { data: 'data1.xml' } } as const;
  const presentation: Presentation = { ...base, media, slides: [{ ...slide, shapes: [diagram] }, { ...slide, id: '300' }] };
  const data = await pptx.write!(presentation), file = Package.read(data);
  expect(file.relationships('/ppt/diagrams/data1.xml').map(({ id, target }) => [id, target])).toEqual([['rId5', '/ppt/slides/slide2.xml'], ['rId6', '/ppt/slides/NULL']]);
  const back = await pptx.read!(data);
  expect(Object.keys(back.media).sort()).toEqual(['colors1.xml', 'data1.xml', 'layout1.xml', 'style1.xml']);
  expect(back.media['data1.xml']!.relationships).toEqual([{ id: 'rId5', type: 'slide', target: '300', anchor: true }]);
});

test('a SmartArt outline with broken relationships gets the named definitions or a layout in the same category', async () => {
  const base = createPresentation(), frame = { x: 0, y: 0, width: 300, height: 250 }, points = ['Inquiry', 'Response', 'Resolution'].map((word, index) => ({ id: String(index + 2), level: 0, text: richText(word) }));
  const start = { ...base, slides: [{ ...base.slides[0]!, shapes: [] }] };
  const made = applyAll(start, insertDiagram(start, ['slides', 0, 'shapes'], frame, { layout: 'cycle2', colors: 'colorful3' }, points).ops);
  const file = Package.read(await pptx.write!(made)), warnings: string[] = [];
  for (const name of file.names) {
    if (/\/diagrams\/(?:layout|colors|drawing)/.test(name)) file.delete(name);
    if (/\/diagrams\/data/.test(name)) file.set(name, file.type(name), new TextDecoder().decode(file.data(name)).replace('/layout/cycle2', '/layout/cycle5'));
  }
  const damaged = await pptx.read!(file.write()), source = damaged.slides[0]!.shapes[0] as DiagramFrame;
  expect(source.parts.layout).toBeUndefined();
  const back = await pptx.read!(await pptx.write!(damaged, { onWarning: ({ message }) => warnings.push(message) }));
  const diagram = back.slides[0]!.shapes[0] as DiagramFrame;
  expect(warnings).toContainEqual(expect.stringContaining('SmartArt'));
  expect(diagram.parts.style).toBe(source.parts.style);
  expect(diagram.content!.points.map(({ text }) => plainText(text))).toEqual(['Inquiry', 'Response', 'Resolution']);
  expect(parseXml(back.media[diagram.parts.layout!]!.data).attributes['uniqueId']).toContain('/layout/cycle2');
  expect(parseXml(back.media[diagram.parts.colors!]!.data).attributes['uniqueId']).toContain('/colors/colorful3');
  expect(source.parts.layout).toBeUndefined();
});

test('a diagram that was edited is written with the boxes and the drawing that it comes to now', async () => {
  const base = createPresentation(), start = { ...base, slides: [{ ...base.slides[0]!, shapes: [] }] }, frame = { x: 50, y: 50, width: 400, height: 300 };
  const point = (id: string, level: number) => ({ id: `{${id}}`, level, text: richText(id) });
  const { ops, selection } = insertDiagram(start, ['slides', 0, 'shapes'], frame, { layout: 'hierarchy1' }, [point('Top', 0), point('Left', 1), point('Right', 1)]), made = applyAll(start, ops);
  const file = await pptx.write!(made), back = await pptx.read!(file), diagram = back.slides[0]!.shapes[0] as DiagramFrame;
  const texts = (shown: DiagramFrame) => (drawnShapes(shown) ?? []).flatMap((shape) => (shape.type === 'shape' && shape.text ? [plainText(shape.text)] : []));
  expect(texts(diagram)).toEqual(['Top', 'Left', 'Right']);
  expect(diagram.content!.points).toMatchObject([{ id: '{Top}', level: 0 }, { id: '{Left}', level: 1 }, { id: '{Right}', level: 1 }]);
  const written = Package.read(file), names = written.names.filter((name) => /diagrams.(data|drawing)/.test(name)).sort(), data = written.xml(names[0]!)!, boxes = [...elements(child(data, 'dgm:ptLst'))].filter(({ attributes }) => attributes['type'] === 'pres');
  expect(boxes.filter((box) => child(box, 'dgm:prSet')?.attributes['presStyleLbl'] === 'node2').map((box) => child(box, 'dgm:prSet')!.attributes['presStyleIdx'])).toEqual(['0', '1']);
  // Once more, with a point less.
  const less = applyAll(back, removePoints(back, { ...selection, points: [{ path: [...selection.diagram.path, 'content', 'points', 2] }] }).ops), again = await pptx.read!(await pptx.write!(less));
  expect(texts(again.slides[0]!.shapes[0] as DiagramFrame)).toEqual(['Top', 'Left']);
  // Without its data there is no diagram, but the rest of the presentation is written.
  const lost = await pptx.read!(await pptx.write!(applyAll(less, [{ path: [...selection.diagram.path, 'parts', 'data'], set: 'gone' }])));
  expect(lost.slides).toHaveLength(1);
  // And what nobody touched is written as it was.
  const same = Package.read(await pptx.write!(back));
  for (const name of names) expect(new TextDecoder().decode(same.data(name))).toBe(new TextDecoder().decode(written.data(name)));
});

test('SmartArt points missing their text take their own paragraph from the shape that has it', async () => {
  const data = '<dgm:dataModel xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
    + '<dgm:ptLst><dgm:pt modelId="0" type="doc"/><dgm:pt modelId="1"/><dgm:pt modelId="2"/>'
    + '<dgm:pt modelId="3"><dgm:t><a:p><a:r><a:t>Current</a:t></a:r></a:p></dgm:t></dgm:pt>'
    + '<dgm:pt modelId="4"><dgm:prSet phldr="1"/></dgm:pt><dgm:pt modelId="5" type="pres"/><dgm:pt modelId="6" type="pres"/></dgm:ptLst>'
    + '<dgm:cxnLst>' + [2, 1, 4, 3].map((n) => `<dgm:cxn srcId="0" destId="${n}" srcOrd="${n - 1}"/>`
      + `<dgm:cxn type="presOf" srcId="${n}" destId="6" destOrd="${n - 1}"/>`).join('')
    + '<dgm:cxn type="presOf" srcId="1" destId="5" destOrd="0"/></dgm:cxnLst></dgm:dataModel>';
  const drawing = '<dsp:drawing xmlns:dsp="http://schemas.microsoft.com/office/drawing/2008/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><dsp:spTree>'
    + '<dsp:sp modelId="5"><dsp:txBody><a:p/></dsp:txBody></dsp:sp><dsp:sp modelId="6"><dsp:txBody>'
    + ['One', 'Two', 'Stale', 'Prompt'].map((text) => `<a:p><a:r><a:t>${text}</a:t></a:r></a:p>`).join('')
    + '</dsp:txBody></dsp:sp></dsp:spTree></dsp:drawing>';
  const media = Object.fromEntries([['data1.xml', data], ['drawing1.xml', drawing]].map(([name, source]) =>
    [name, { name: '/ppt/diagrams/' + name, type: 'application/xml', data: new TextEncoder().encode(source) }]));
  const original = await parts(withSlide({ shapes: [{ type: 'diagram', id: '4', parts: { data: 'data1.xml', drawing: 'drawing1.xml' } }] }, { media }));
  original.set('/ppt/diagrams/data1.xml', 'application/xml', data);
  const doc = await pptx.read!(original.write());
  const labels = (doc: Presentation) => (doc.slides[0]!.shapes[0] as DiagramFrame).content!.points.map(({ text }) => plainText(text));
  expect(labels(doc)).toEqual(['One', 'Two', 'Current', '']);
  const file = await parts(doc), saved = await pptx.read!(file.write());
  expect(labels(saved)).toEqual(labels(doc));
  expect(xmlOf(file, '/ppt/diagrams/data1.xml')).toContain('<a:t>Two</a:t>');
  expect(xmlOf(file, '/ppt/diagrams/data1.xml')).not.toContain('Prompt');
  const edited = applyAll(saved, [{ path: ['slides', 0, 'shapes', 0, 'content', 'points', 1, 'text'], set: richText('Edited') }]);
  expect(labels(await back(edited))).toEqual(['One', 'Edited', 'Current', '']);
});

test('SmartArt keeps editable math in both the point and its drawing, with text for older versions of PowerPoint', async () => {
  const start = withSlide({ shapes: [] }), equation = { type: 'math', omml: '<m:oMath><m:r><m:t>x=5</m:t></m:r></m:oMath>' };
  const points = [{ id: '{Top}', level: 0, text: richText('Top') }, { id: '{Formula}', level: 1, text: richText([paragraph([embedded(equation)])]) }];
  const { ops } = insertDiagram(start, ['slides', 0, 'shapes'], { x: 10, y: 20, width: 300, height: 200 }, { layout: 'hierarchy1' }, points);
  const file = await parts(applyAll(start, ops)), part = file.names.find((name) => name.includes('diagrams/data'))!;
  const alternate = child(file.xml(part), 'dgm:ptLst', 'mc:AlternateContent');
  expect(serialize(child(alternate, 'mc:Choice')!)).toContain('<a14:m>');
  expect(serialize(child(alternate, 'mc:Fallback')!)).toContain('<a:t>x=5</a:t>');
  const doc = await pptx.read!(file.write());
  for (const checked of [doc, await back(applyAll(doc, [{ path: ['slides', 0, 'shapes', 0, 'content', 'points', 0, 'text'], set: richText('New') }]))]) {
    const diagram = checked.slides[0]!.shapes[0] as DiagramFrame;
    expect(diagram.content!.points).toHaveLength(2);
    expect(diagram.content!.points[1]!.text.blocks[0]).toMatchObject({ content: [{ embed: equation }] });
    const objects = diagram.shapes!.flatMap((shape) => shape.type === 'shape' && shape.text ? [...embeds(shape.text)] : []);
    expect(objects.map(({ embed }) => embed.type)).toEqual(['math']);
  }
});

test('animations of SmartArt name the boxes that are in the file', async () => {
  const start = withSlide({ shapes: [] }), point = (id: string, level: number) => ({ id: `{${id}}`, level, text: richText(id) });
  const { ops, selection } = insertDiagram(start, ['slides', 0, 'shapes'], { x: 50, y: 50, width: 400, height: 300 }, { layout: 'hierarchy1' }, [point('Top', 0), point('Left', 1), point('Right', 1)]);
  const made = applyAll(start, ops), painters = await loadPainters(made), fit = fitting({ fonts: fixedFonts(), ...painters });
  const chosen = { drawings: [{ path: selection.diagram.path }] }, animated = applyAll(made, addAnimation(made, chosen, { effect: EFFECTS.entrance.fade, pieces: { by: 'point' } }, fit).ops);
  const check = async (document: Presentation, steps: number): Promise<Presentation> => {
    const file = await pptx.write!(document), again = await pptx.read!(file), drawing = Package.read(file).names.find((name) => /diagrams.drawing/.test(name))!, slide = again.slides[0]!;
    const boxes = [...elements(child(Package.read(file).xml(drawing), 'dsp:spTree'), 'dsp:sp')].map(({ attributes }) => attributes['modelId']);
    const named = [...JSON.stringify(slide.timing).matchAll(/"diagram":"([^"]*)"/g)].map(([, id]) => id);
    expect(new Set(named)).toEqual(new Set(boxes));
    expect(stepsOf(again, slide)[0]!.steps).toHaveLength(steps + 1);
    return again;
  };
  const back = await check(animated, 3), more = addPoint(back, selectPoints(selection.diagram.path, 2), 'after', richText('More')), now = await loadPainters(applyAll(back, more.ops));
  await check(applyAll(back, settled(back, more, fitting({ fonts: fixedFonts(), ...now })).ops), 4);
});

test('SmartArt that has become ordinary shapes is animated as a whole', async () => {
  const start = withSlide({ shapes: [] }), point = (id: string) => ({ id: `{${id}}`, level: 0, text: richText(id) });
  const { ops, selection: { diagram: { path } } } = insertDiagram(start, ['slides', 0, 'shapes'], { x: 50, y: 50, width: 400, height: 300 }, { layout: 'process1' }, [point('One'), point('Two')]);
  const made = await back(applyAll(start, ops)), fit = fitting({ fonts: fixedFonts(), ...await loadPainters(made) });
  const animated = applyAll(made, addAnimation(made, { drawings: [{ path }] }, { effect: EFFECTS.entrance.fade, pieces: { by: 'point' } }, fit).ops);
  const { shapes: [group], timing } = (await back(applyAll(animated, [{ path: [...path, 'shapes'], at: 0, remove: 1, insert: [] }]))).slides[0]!;
  expect([group!.type, group!.id]).toEqual(['group', made.slides[0]!.shapes[0]!.id]);
  expect(JSON.stringify(timing)).toContain(`"target":{"shape":"${group!.id}"}`);
  expect(JSON.stringify(timing)).not.toContain('diagram');
});

test('the group that holds all shapes of a slide keeps its name, tags and id, which are not in the model', async () => {
  const file = await parts(withSlide({ shapes: [box('7')] })), slide = '/ppt/slides/slide1.xml', tags = '/ppt/tags/tag1.xml';
  file.set(tags, 'application/vnd.openxmlformats-officedocument.presentationml.tags+xml',
    '<p:tagLst xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:tag name="KIND" val="1"/></p:tagLst>');
  const written = xmlOf(file, slide), group = /<p:nvGrpSpPr><p:cNvPr id="(\d+)" name=""\/><p:cNvGrpSpPr\/><p:nvPr\/><\/p:nvGrpSpPr>/;
  expect(written).toMatch(group);
  file.set(slide, file.type(slide), written.replace(group, '<p:nvGrpSpPr><p:cNvPr id="$1" name="All of it"/><p:cNvGrpSpPr/>'
    + `<p:nvPr><p:custDataLst><p:tags r:id="${file.relate(slide, 'tags', tags)}"/></p:custDataLst></p:nvPr></p:nvGrpSpPr>`));
  const read = await pptx.read!(file.write()), again = await parts(read), tree = child(again.xml(slide), 'p:cSld', 'p:spTree')!;
  expect(read.slides[0]!.shapes).toEqual([box('7')]);
  expect([...elements(tree)].map(({ name }) => name)).toEqual(['p:nvGrpSpPr', 'p:grpSpPr', 'p:sp']);
  expect(child(tree, 'p:nvGrpSpPr', 'p:cNvPr')!.attributes['name']).toBe('All of it');
  const link = child(tree, 'p:nvGrpSpPr', 'p:nvPr', 'p:custDataLst', 'p:tags')!.attributes['r:id'];
  expect(again.relationship(slide, link)?.target).toBe(tags);
  expect(blank.slides[0]!.extra).toBeUndefined(); // and a group that says nothing leaves nothing
  expect((await back(blank)).slides[0]!.extra).toBeUndefined();
});

test('cells keep list styles of their own, and objects what their program calls them', async () => {
  const table: Drawing = { type: 'table', id: '7', name: 'T', frame: { x: 0, y: 0, width: 100, height: 20 }, table: {
    columns: [{ id: '1', width: 100 }], rows: [{ id: '1', height: 20, cells: [{ text: richText('x'), listStyle: { levels: [{ paragraph: { align: 'center' }, character: { size: 30, bold: true } }] } }] }],
  } };
  const media = { 'a.bin': { type: 'application/vnd.openxmlformats-officedocument.oleObject', data: Uint8Array.of(1) } };
  const object: Drawing = { type: 'object', id: '8', name: 'Object 8', frame: { x: 0, y: 50, width: 100, height: 20 }, program: 'Excel.Sheet.8', label: 'Worksheet', data: 'a.bin', follows: 'scheme' };
  const [cells, sheet] = (await back(withSlide({ shapes: [table, object] }, { media }))).slides[0]!.shapes;
  expect(cells).toMatchObject({ table: { rows: [{ cells: [{ listStyle: { levels: [{ paragraph: { align: 'center' }, character: { size: 30, bold: true } }] } }] }] } });
  expect(sheet).toMatchObject({ name: 'Object 8', label: 'Worksheet', follows: 'scheme' });
});

test('a chart that older programs do not know keeps its picture for them until it is changed', async () => {
  const chart = newChart('waterfall'), drawing: Drawing = { type: 'chart', id: '2', name: 'Chart', frame: { x: 10, y: 20, width: 300, height: 200 }, chart, standIn: { image: { type: 'image', media: 'pic' }, of: '' } };
  const read = async (shape: Drawing): Promise<Presentation> => back(withSlide({ shapes: [shape] }, { media: { pic: { type: 'image/png', data: Uint8Array.of(1, 2) } } }));
  const kept = await read({ ...drawing, standIn: { ...drawing.standIn!, of: digestOf(chart) } }), [shown] = kept.slides[0]!.shapes;
  if (shown?.type !== 'chart') throw new Error('no chart');
  expect(kept.media![shown.standIn!.image.media!]!.data).toEqual(Uint8Array.of(1, 2));
  expect(xmlOf(await parts(kept), '/ppt/slides/slide1.xml')).toMatch(/<mc:Fallback[^>]*><p:pic>/);
  const changed = { ...kept, slides: [{ ...kept.slides[0]!, shapes: [{ ...shown, chart: { ...shown.chart, roundedCorners: true } }] }] };
  expect(xmlOf(await parts(changed), '/ppt/slides/slide1.xml')).toMatch(/<mc:Fallback[^>]*><p:sp>/);
});
