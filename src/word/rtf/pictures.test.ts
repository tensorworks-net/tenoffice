import { expect, test } from 'vitest';
import type { ObjectFrame, Picture } from '../../core/drawing/model.ts';
import { bytes, concat } from '../../core/ole/records.ts';
import { isParagraph, type Paragraph } from '../../core/text/text.ts';
import type { InlineDrawing, WordDocument } from '../model.ts';
import { readOle, writeOle } from './pictures.ts';
import { read as readFile } from './read.ts';
import { write } from './write.ts';

const read = (body: string): WordDocument => readFile(Uint8Array.from(`{\\rtf1\\ansi ${body}}`, (letter) => letter.charCodeAt(0)));
const hexOf = (data: Uint8Array): string => Buffer.from(data).toString('hex');
const drawingsIn = ({ body: { blocks } }: WordDocument): readonly InlineDrawing[] =>
  blocks.filter(isParagraph).flatMap(({ content }) => content.flatMap(({ embed }) => (embed?.type === 'drawing' ? [embed as InlineDrawing] : [])));
const PNG = '89504e470d0a1a0a0000000d4948445200000001000000010804000000b51c0c020000000b4944415478da6364600000000600023081d02f0000000049454e44ae426082';

// The smallest metafile there is: a header of nine words, and the record that ends it.
const METAFILE = concat([bytes('u2 u2 u2 u4 u2 u4 u2', 1, 9, 0x300, 12, 0, 3, 0), bytes('u4 u2', 3, 0)]);

test('a metafile is as large as is said beside it, and is written with the same size', () => {
  const document = read(`{\\pict\\wmetafile8\\picw2540\\pich1270\\picwgoal1440\\pichgoal720 ${hexOf(METAFILE)}}`), [{ drawing } = { drawing: undefined }] = drawingsIn(document);
  expect(drawing).toMatchObject({ type: 'picture', frame: { width: 72, height: 36 } });
  expect(Object.values(document.media).map(({ type }) => type)).toEqual(['image/x-wmf']);
  const file = new TextDecoder().decode(write(document));
  expect(file).toMatch(/\\picwgoal1440\\pichgoal720\\wmetafile8/);
  expect(file.replace(/\s/g, '')).toContain(hexOf(METAFILE));
});

test('a metafile that does not say what its coordinates run over is not told what they do', () => {
  const PLACEABLE = 'd7cdc69a', extent = bytes('u4 u2 i2 i2', 5, 0x020c, 105, 99), open = concat([bytes('u2 u2 u2 u4 u2 u4 u2', 1, 9, 0x300, 17, 0, 5, 0), extent, bytes('u4 u2', 3, 0)]);
  const mediumOf = (data: Uint8Array): string => hexOf(Object.values(read(`{\\pict\\wmetafile8\\picwgoal2134\\pichgoal2264 ${hexOf(data)}}`).media)[0]!.data);
  expect(mediumOf(METAFILE)).toBe(hexOf(METAFILE));
  expect(mediumOf(open)).toMatch(new RegExp(`^${PLACEABLE}.*${hexOf(open)}$`));
});

test('a bitmap of Windows becomes a file, with the rows from below and filled up to four bytes', () => {
  const document = read('{\\pict\\wbitmap0\\picw8\\pich2\\wbmbitspixel1\\wbmplanes1\\wbmwidthbytes2 f0000f00}'), [medium] = Object.values(document.media);
  expect(medium!.type).toBe('image/bmp');
  expect(hexOf(medium!.data.subarray(0, 2))).toBe('424d');
  expect(hexOf(medium!.data.subarray(-8))).toBe('0f000000f0000000');
  expect(drawingsIn(document)[0]!.drawing.frame).toMatchObject({ width: 6, height: 1.5 });
});

test('a bitmap without a head for its file gets one', () => {
  const dib = concat([bytes('u4 i4 i4 u2 u2 u4 u4 u4 u4 u4 u4', 40, 1, 1, 1, 24, 0, 4, 0, 0, 0, 0), Uint8Array.of(0, 0, 255, 0)]), [medium] = Object.values(read(`{\\pict\\dibitmap0\\picw1\\pich1 ${hexOf(dib)}}`).media);
  expect(medium!.type).toBe('image/bmp');
  expect(hexOf(medium!.data.subarray(14))).toBe(hexOf(dib));
});

test('a picture is what its data says, whatever it is called', () => {
  expect(Object.values(read(`{\\pict\\jpegblip ${PNG}}`).media).map(({ type }) => type)).toEqual(['image/png']);
});

test('data after \\bin is not hexadecimal, and may have brackets', () => {
  const png = Buffer.from(PNG, 'hex').toString('latin1'), document = read(`{\\pict\\pngblip\\bin${png.length} ${png}}a`);
  expect(hexOf(Object.values(document.media)[0]!.data)).toBe(PNG);
});

test('an embedded document has its data, its program and its picture, and keeps them', () => {
  const data = Uint8Array.of(1, 2, 3), source = read(`{\\object\\objemb\\objw1440\\objh720{\\*\\objclass Package}{\\*\\objdata ${hexOf(writeOle('Package', data))}}{\\result{\\pict\\picwgoal1440\\pichgoal720\\pngblip ${PNG}}}}`);
  for (const document of [source, readFile(write(source))]) {
    const object = drawingsIn(document)[0]!.drawing as ObjectFrame;
    expect(object).toMatchObject({ type: 'object', program: 'Package', frame: { width: 72, height: 36 }, image: { type: 'image' } });
    expect(document.media[object.data!]).toBeDefined();
  }
});

test('an embedded document that floats is in the text of its picture', () => {
  const property = (name: string, value: string): string => `{\\sp{\\sn ${name}}{\\sv ${value}}}`, picture = `{\\pict\\picwgoal1440\\pichgoal720\\pngblip ${PNG}}`;
  const object = `{\\object\\objemb\\objw1440\\objh720{\\*\\objclass Package}{\\*\\objdata ${hexOf(writeOle('Package', Uint8Array.of(1, 2, 3)))}}{\\result{${picture}}}}`;
  const source = read(`{\\shp{\\*\\shpinst\\shpleft100\\shptop200\\shpright1540\\shpbottom920${property('shapeType', '75')}${property('pib', picture)}{\\shptxt \\pard ${object}}}}`);
  for (const document of [source, readFile(write(source))]) {
    const [{ drawing, anchor } = { drawing: undefined, anchor: undefined }] = drawingsIn(document);
    expect(drawing).toMatchObject({ type: 'object', program: 'Package', frame: { width: 72, height: 36 }, image: { type: 'image' } });
    expect(document.media[(drawing as ObjectFrame).data!]).toBeDefined();
    expect(anchor).toMatchObject({ x: { offset: 5 }, y: { offset: 10 } });
  }
});

test('a drawing that is aligned also says where that is', () => {
  const property = (name: string, value: string): string => `{\\sp{\\sn ${name}}{\\sv ${value}}}`;
  const document = read(`\\paperw12240\\paperh15840\\margl1440\\margr1440\\margt1440\\margb1440{\\shp{\\*\\shpinst\\shpleft0\\shptop200\\shpright1440\\shpbottom920\\shpbxmargin\\shpbypage${property('shapeType', '1')}${property('posh', '3')}${property('posv', '2')}}}a`);
  const file = write(document), [{ anchor } = { anchor: undefined }] = drawingsIn(readFile(file));
  expect(new TextDecoder().decode(file)).toMatch(/\\shpleft7920\\shptop7560\\shpright9360\\shpbottom8280/);
  expect([anchor!.x, anchor!.y]).toEqual([{ relativeTo: 'margin', align: 'right' }, { relativeTo: 'page', align: 'center' }]);
});

test('the lines of a description stay lines', () => {
  const document = read(`{\\*\\shppict{\\pict{\\*\\picprop{\\sp{\\sn wzDescription}{\\sv a\\'0db}}}\\picwgoal1440\\pichgoal720\\pngblip ${PNG}}}`);
  for (const each of [document, readFile(write(document))]) expect(drawingsIn(each)[0]!.drawing.description).toMatch(/^a[\r\n]b$/);
});

test('how far text stays away from a drawing: 9 points at its sides where nothing is said', () => {
  const square = read('{\\shp{\\*\\shpinst\\shpright1440\\shpbottom920\\shpwr2{\\sp{\\sn shapeType}{\\sv 1}}}}a'), [first, ...rest] = square.body.blocks.filter(isParagraph)[0]!.content;
  expect(drawingsIn(square)[0]!.margin).toEqual({ left: 9, top: 0, right: 9, bottom: 0 });
  expect(new TextDecoder().decode(write(square))).not.toContain('WrapDist');
  const { margin: _, ...close } = first!.embed as InlineDrawing, document = { ...square, body: { blocks: [{ type: 'paragraph', props: {}, content: [{ embed: close, props: {} }, ...rest] }] } } as WordDocument;
  expect(drawingsIn(readFile(write(document)))[0]!.margin).toEqual({ left: 0, top: 0, right: 0, bottom: 0 });
});

test('a picture that says nothing of its goal is as large as it says itself', () => {
  const sizeOf = (words: string): unknown => drawingsIn(read(`{\\pict${words}\\pngblip ${PNG}}`))[0]!.drawing.frame;
  expect(sizeOf('\\picw56\\pich28\\picscalex200\\picscaley200')).toMatchObject({ width: 1.5, height: 1.5 });
  expect(sizeOf('\\picw56\\pich28\\picwgoal1440\\pichgoal720')).toMatchObject({ width: 72, height: 36 });
});

test('a shape in the line is there once, without the picture that keeps its room for other programs', () => {
  const property = (name: string, value: string): string => `{\\sp{\\sn ${name}}{\\sv ${value}}}`, inline = property('fPseudoInline', '1');
  const room = `{\\pict{\\*\\picprop\\defshp${property('shapeType', '75')}${inline}}\\picwgoal1440\\pichgoal720\\pngblip ${PNG}}`;
  const shape = `{\\shp{\\*\\shpinst\\shpright1440\\shpbottom720\\shpwr3${property('shapeType', '1')}${inline}}}`;
  // Its picture may say nothing of that, and the shape may stand in the code of the field.
  const floating = shape.replace(inline, ''), picture = `{\\pict\\picwgoal1440\\pichgoal720\\pngblip ${PNG}}`;
  for (const [code, result] of [['', shape + room], ['', floating + picture], [shape, picture], [floating, room]] as const) {
    const document = read(`a{\\field{\\*\\fldinst { SHAPE  \\\\* MERGEFORMAT ${code}}}{\\fldrslt {${result}}}}${picture}`), written = write(document);
    for (const { body } of [document, readFile(written)]) {
      const { content } = body.blocks[0] as Paragraph;
      expect(content.map(({ text, embed }) => text ?? (embed as InlineDrawing).drawing.type)).toEqual(['a', 'shape', 'picture']);
      expect((content[1]!.embed as InlineDrawing).anchor).toBeUndefined();
    }
    expect(new TextDecoder().decode(written)).toMatch(/fldinst\{ SHAPE .*fPseudoInline.*\\pict\{\\\*\\picprop\\defshp.*\\picwgoal1440\\pichgoal720/s);
  }
  const alone = read(room);
  expect(drawingsIn(alone).map(({ drawing }) => drawing)).toMatchObject([{ type: 'picture', image: { media: Object.keys(alone.media)[0] } }]);
});

test('an object that is linked has the place of its file', () => {
  const source = read(`{\\object\\objautlink{\\*\\objclass Excel.Sheet.8}{\\*\\objdata ${hexOf(writeOle('Excel.Sheet.8', undefined, 'C:\\a.xls'))}}{\\result{\\pict\\picwgoal1440\\pichgoal720\\pngblip ${PNG}}}}`);
  for (const document of [source, readFile(write(source))]) expect(drawingsIn(document)[0]!.drawing).toMatchObject({ type: 'object', program: 'Excel.Sheet.8', url: 'C:\\a.xls' });
});

test('an object whose data is nothing is the picture that it shows', () => {
  const [{ drawing } = { drawing: undefined }] = drawingsIn(read(`{\\object\\objemb{\\*\\objdata 00}{\\result{\\pict\\picwgoal1440\\pichgoal720\\pngblip ${PNG}}}}`));
  expect((drawing as Picture).type).toBe('picture');
  expect(readOle(Uint8Array.of(0))).toBeUndefined();
});

test('a picture in the background of a line keeps its cut and its turn', () => {
  const [{ drawing } = { drawing: undefined }] = drawingsIn(readFile(write(read(`{\\*\\shppict{\\pict{\\*\\picprop{\\sp{\\sn fFlipH}{\\sv 1}}}\\piccropl288\\picwgoal1440\\pichgoal720\\pngblip ${PNG}}}`))));
  expect(drawing).toMatchObject({ type: 'picture', frame: { width: 57.6, height: 36, flipH: true }, image: { crop: { left: 0.2 } } });
});

test('a picture that is a link', () => {
  const [{ drawing }] = drawingsIn(read(`{\\*\\shppict{\\pict\\picwgoal1440\\pichgoal720\\pngblip ${PNG}}}`)) as [InlineDrawing], link = { url: 'https://a.org/', tooltip: 'tip' };
  const document = read(`{\\*\\shppict{\\pict\\picwgoal1440\\pichgoal720\\pngblip ${PNG}}}`), [paragraph] = document.body.blocks.filter(isParagraph);
  const linked = { ...document, body: { blocks: [{ ...paragraph!, content: [{ embed: { type: 'drawing', drawing: { ...drawing, link } } as InlineDrawing, props: {} }] }] } };
  const again = readFile(write(linked));
  expect(drawingsIn(again)[0]!.drawing).toMatchObject({ link });
  expect(again.body.blocks.filter(isParagraph)[0]!.content[0]!.props.link).toBeUndefined(); // said twice there, as by Word: a field is around it
});
