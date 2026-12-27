// What OpenDocument says of the pages of a presentation besides their shapes, written and read again.
import { expect, test } from 'vitest';
import type { Drawing, TextField } from '../../core/drawing/model.ts';
import { readZip, writeZip } from '../../core/package/zip.ts';
import { paragraph, plainText, richText, run } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import type { Presentation, Slide, TimeNode, Transition } from '../model.ts';
import { click, playing, slidesOfShow, startShow } from '../show/index.ts';
import { fodp, odp } from './index.ts';

const again = async (presentation: Presentation): Promise<Presentation> => odp.read!(await odp.write!(presentation));
const BOX = { x: 50, y: 50, width: 400, height: 300 };
const box = (id: string, words: string, rest: Partial<Extract<Drawing, { type: 'shape' }>> = {}): Drawing => ({ type: 'shape', id, frame: BOX, text: richText(words), ...rest });
const start = createPresentation(), [first] = start.slides;
const withSlides = (slides: readonly Partial<Slide>[], rest: Partial<Presentation> = {}): Presentation => ({ ...start, slides: slides.map((slide, i) => ({ ...first!, id: String(256 + i), shapes: [], ...slide })), ...rest });

test('the size of the slides, hidden ones and their names', async () => {
  const back = await again(withSlides([{ name: 'Start' }, { hidden: true }], { width: 720, height: 540 }));
  expect([back.width, back.height]).toEqual([720, 540]);
  expect(back.slides.map(({ hidden }) => hidden ?? false)).toEqual([false, true]);
  expect(back.slides[0]!.name).toBe('Start');
});

test('a background of its own is there for PowerPoint, which asks the parent of a style, and for LibreOffice, which does not', async () => {
  const fill = { type: 'gradient', stops: [{ at: 0, color: { rgb: '002060' } }, { at: 1, color: { rgb: 'FFFFFF' } }], angle: 90, rotateWithShape: false } as const;
  const file = await odp.write!(withSlides([{ background: { fill } }, {}])), part = (name: string): string => new TextDecoder().decode(readZip(file).get(name)!.read());
  const [own, other] = [...part('content.xml').matchAll(/<style:style [^>]*style:family="drawing-page".*?<\/style:style>/gs)].map(([style]) => style);
  expect(own).toContain('style:parent-style-name="Own_20_background"');
  expect(own).not.toContain('background-visible');
  expect(other).toContain('presentation:background-visible="true"');
  expect(part('styles.xml')).toMatch(/style:name="Own_20_background"[^>]*><style:drawing-page-properties presentation:background-visible="false"/);
  expect(part('styles.xml')).toContain('draw:angle="0grad"'); // from the top down
  const { slides } = await odp.read!(file);
  expect(slides.map(({ background }) => background)).toMatchObject([{ fill }, {}].map((one) => ('fill' in one ? one : undefined)));
});

test('the notes of a slide', async () => {
  const notes = { shapes: [{ type: 'shape', id: '2', placeholder: { type: 'body', index: 1 }, text: richText('Say this') }] } as Slide['notes'];
  const back = (await again(withSlides([{ notes: notes! }]))).slides[0]!.notes!;
  expect(back.shapes.flatMap((shape) => (shape.type === 'shape' && shape.text ? plainText(shape.text) : []))).toContain('Say this');
});

test('how the next slide comes, and when', async () => {
  const back = await again(withSlides([{ transition: { type: 'fade', duration: 2, after: 5 } }, { transition: { type: 'push', options: { dir: 'u' }, duration: 1 } }, {}]));
  expect(back.slides.map(({ transition }) => transition)).toMatchObject([{ type: 'fade', duration: 2, after: 5 }, { type: 'push', options: { dir: 'u' }, duration: 1 }, undefined]);
});

test('comments with their authors and places', async () => {
  const comments = [{ id: '1.1', author: '1', date: '2026-01-02T03:04:05', x: 20, y: 30, text: richText('Too small') }];
  const back = await again(withSlides([{ comments }], { commentAuthors: { 1: { name: 'Ann', initials: 'A' } } })), [comment] = back.slides[0]!.comments!;
  expect(comment).toMatchObject({ date: '2026-01-02T03:04:05', x: 20, y: 30 });
  expect(plainText(comment!.text)).toBe('Too small');
  expect(back.commentAuthors![comment!.author]).toMatchObject({ name: 'Ann' });
});

test('the text of a comment keeps spans, spaces, tabs and breaks in both kinds of file', async () => {
  const text = richText([paragraph([run('  Rate\t'), run('5%  ', { bold: true }), run('\vPlease check. ')]), paragraph('Next')]);
  const document = withSlides([{ comments: [{ id: '1.1', author: '1', text }] }], { commentAuthors: { 1: { name: 'Ann' } } });
  for (const format of [odp, fodp]) {
    const back = await format.read!(await format.write!(document)), comment = back.slides[0]!.comments![0]!;
    expect(plainText(comment.text)).toEqual(plainText(text));
    expect(comment.text.blocks[0]).toMatchObject({ content: [{ text: '  Rate\t' }, { text: '5%  ', props: { bold: true } }, { text: '\vPlease check. ' }] });
  }
});

test('replies stay with their own comment even before it or with similar ids', async () => {
  const comment = (id: string, parent?: string) => ({ id, author: '1', text: richText(id), ...(parent && { parent }) });
  const comments = [comment('first', 'a b'), comment('a b'), comment('ab'), comment('second', 'a b'), comment('third', 'ab')];
  const back = await again(withSlides([{ comments }], { commentAuthors: { 1: { name: 'Ann' } } }));
  const [first, a, b, second, third] = back.slides[0]!.comments!;
  expect([first!.parent, second!.parent, third!.parent]).toEqual([a!.id, a!.id, b!.id]);
});

test('shows of some of the slides, and how to show', async () => {
  const back = await again(withSlides([{ name: 'a' }, { name: 'b' }, { name: 'c' }], { customShows: [{ id: '1', name: 'Short', slides: ['258', '256'] }], show: { type: 'kiosk', slides: { show: '1' } } })), ids = back.slides.map(({ id }) => id);
  expect(back.customShows).toMatchObject([{ name: 'Short', slides: [ids[2], ids[0]] }]);
  expect(back.show).toEqual({ loop: true, slides: { show: back.customShows![0]!.id } });   // there is no word for a kiosk
});

test('a selected show with the same name as another still shows its own slides', async () => {
  const customShows = [{ id: '1', name: 'Demo', slides: ['256'] }, { id: '2', name: 'Demo', slides: ['258', '257'] }];
  const back = await again(withSlides([{}, {}, {}], { customShows, show: { slides: { show: '2' } } }));
  expect(slidesOfShow(back)).toEqual([back.slides[2], back.slides[1]]);
  expect(slidesOfShow(back, { show: back.customShows![0]!.id })).toEqual([back.slides[0]]);
});

test('a show that ends early keeps its last page without replacing an existing show', async () => {
  const customShows = [{ id: '1', name: 'Slides 2–4', slides: ['260', '256'] }];
  const document = withSlides([{ name: 'A' }, { name: 'B' }, { name: 'C', hidden: true }, { name: 'D' }, { name: 'E' }], { customShows, show: { slides: { from: 2, to: 4 } } });
  const back = await again(document);
  expect(slidesOfShow(back).map(({ name }) => name)).toEqual(['B', 'D']);
  expect(slidesOfShow(back, { show: back.customShows![0]!.id }).map(({ name }) => name)).toEqual(['E', 'A']);
});

test('a show past the last remaining slide stays empty', async () => {
  const document = withSlides([{}, {}], { show: { slides: { from: 3, to: 4 } } });
  expect(slidesOfShow(document)).toEqual([]);
  expect(slidesOfShow(await again(document))).toEqual([]);
});

test('commas in the names of slides cannot split a show into other slides', async () => {
  const document = withSlides([{ name: 'A' }, { name: 'A, B' }, { name: 'B' }, { name: 'C, D' }], { show: { slides: { from: 2, to: 2 } } });
  const warnings: string[] = [], back = await odp.read!(await odp.write!(document, { onWarning: ({ message }) => warnings.push(message) }));
  expect(slidesOfShow(back)).toEqual([back.slides[1]]);
  expect(back.slides[3]!.name).toBe('C, D');
  expect(warnings).toEqual([expect.stringContaining('Commas')]);
});

test('a start page takes precedence over the chosen show, also on the first page', async () => {
  const customShows = [{ id: '1', name: 'Short', slides: ['258', '256'] }];
  const file = await fodp.write!(withSlides([{ name: 'A' }, { name: 'B' }, { name: 'C' }], { customShows, show: { slides: { show: '1' } } }));
  const xml = new TextDecoder().decode(file);
  for (const first of ['A', 'B']) {
    const back = await fodp.read!(new TextEncoder().encode(xml.replace('<presentation:settings ', `<presentation:settings presentation:start-page="${first}" `)));
    expect(slidesOfShow(back).map(({ name }) => name)).toEqual(first === 'A' ? ['A', 'B', 'C'] : ['B', 'C']);
  }
});

test('links to other slides, from shapes and from text, lead there', async () => {
  const link = { anchor: '257' }, words = { blocks: [paragraph([{ text: 'go', props: { link } }])] };
  const back = await again(withSlides([{ shapes: [box('2', 'a', { link }), box('3', '', { text: words })] }, {}])), [shape, text] = back.slides[0]!.shapes, next = back.slides[1]!.id;
  expect(shape).toMatchObject({ link: { anchor: next } });
  expect(text).toMatchObject({ text: { blocks: [{ content: [{ props: { link: { anchor: next } } }] }] } });
});

test('a percent escape in a slide name stands for itself in both links and shows', async () => {
  const link = { anchor: '257' }, text = richText([paragraph([run('go', { link })])]);
  const document = withSlides([{ shapes: [box('2', '', { link, text })] }, { name: 'S%20T' }, { name: 'S T' }], { show: { slides: { from: 2, to: 2 } } });
  const back = await again(document);
  expect(slidesOfShow(back)).toEqual([back.slides[1]]);
  expect(back.slides[0]!.shapes[0]).toMatchObject({ link, text: { blocks: [{ content: [{ props: { link } }] }] } });
});

test('footers, dates and numbers that a slide shows', async () => {
  const edge = (type: string, id: string, index: number, text: Extract<Drawing, { type: 'shape' }>['text']): Drawing => ({ type: 'shape', id, placeholder: { type, index }, text }) as Drawing;
  const field: TextField = { type: 'field', field: 'slidenum', text: '1' }, number = { blocks: [paragraph([{ embed: field, props: {} }])] };
  const back = (await again(withSlides([{ shapes: [edge('footer', '2', 11, richText('Our words')), edge('slideNumber', '3', 12, number)] }, {}]))).slides.map(({ shapes }) => shapes);
  expect(back[0]).toMatchObject([{ placeholder: { type: 'footer' } }, { placeholder: { type: 'slideNumber' } }]);
  const [footer, page] = back[0]!;
  expect(footer!.type === 'shape' && plainText(footer!.text!)).toBe('Our words');
  expect(page).toMatchObject({ text: { blocks: [{ content: [{ embed: { field: 'slidenum' } }] }] } });
  expect(back[1]).toEqual([]);
});

// A slide with a shape for each effect, all of which clicks play one after another.
function played(...followers: readonly (readonly object[])[]): Slide {
  const within = (node: object, delay: number | 'indefinite'): object => ({ type: 'parallel', fill: 'hold', start: [{ delay }], children: [node] });
  const clicks = followers.map((own, i) => {
    const target = { shape: String(i + 2) }, show = { type: 'set', duration: 0.001, fill: 'hold', start: [{ delay: 0 }], target, attribute: ['style.visibility'], to: 'visible' }, fade = { type: 'effect', effect: 'fade', transition: 'in', duration: 0.5, target };
    const effect = { type: 'parallel', id: String(i + 10), nodeType: 'clickEffect', preset: { class: 'entr', id: 10, subtype: 0 }, fill: 'hold', start: [{ delay: 0 }], children: [show, fade], ...(own.length && { followers: own.map((one) => ({ duration: 0.001, fill: 'hold', target, ...one })) }) };
    return within(within(effect, 0), 'indefinite');
  });
  const timing = { root: { type: 'parallel', nodeType: 'tmRoot', duration: 'indefinite', restart: 'never', children: [{ type: 'sequence', nodeType: 'mainSeq', duration: 'indefinite', concurrent: true, children: clicks }] } };
  return { shapes: followers.map((_, i) => box(String(i + 2), 'a')), timing } as unknown as Slide;
}
function effectsOf({ timing }: Slide): readonly TimeNode[] {
  const found: TimeNode[] = [], visit = (node: TimeNode): void => { if (node.preset) found.push(node); node.children?.forEach(visit); };
  visit(timing!.root!);
  return found;
}

test('an effect that a click plays', async () => {
  const [slide] = (await again(withSlides([played([])]))).slides, id = slide!.shapes[0]!.id;
  expect(effectsOf(slide!)).toMatchObject([{ nodeType: 'clickEffect', preset: { class: 'entr', id: 10 }, children: [{ type: 'set', target: { shape: id }, to: 'visible' }, { type: 'effect', effect: 'fade', transition: 'in', duration: 0.5 }] }]);
});

test('PowerPoint click groups keep their start types separately from the effects inside', async () => {
  const slide = played([]), root = slide.timing!.root!, sequence = root.children![0]!, click = sequence.children![0]!, group = click.children![0]!;
  const groups = ['withGroup', 'afterGroup'].map((nodeType) => ({ ...group, nodeType }));
  const tree = { ...root, children: [{ ...sequence, children: [{ ...click, nodeType: 'clickPar', children: groups }] }] };
  const file = await odp.write!(withSlides([{ ...slide, timing: { root: tree } }]));
  const content = new TextDecoder().decode(readZip(file).get('content.xml')!.read());
  expect([...content.matchAll(/presentation:node-type="([^"]+)"/g)].map((match) => match[1])).toEqual([
    'timing-root', 'main-sequence', 'on-click', 'with-previous', 'on-click', 'after-previous', 'on-click',
  ]);
  const back = (await odp.read!(file)).slides[0]!.timing!.root!.children![0]!.children![0]!;
  expect(back).toMatchObject({ nodeType: 'clickPar', start: [{ delay: 'indefinite' }] });
  expect(back.children!.map((node) => [node.nodeType, node.children![0]!.nodeType])).toEqual([['withGroup', 'clickEffect'], ['afterGroup', 'clickEffect']]);
});

test('an effect on the empty text of a line keeps that sub-item, while a missing target is skipped', async () => {
  const slide = played([]), root = slide.timing!.root!, sequence = root.children![0]!;
  const show = (shape: string): TimeNode => ({
    type: 'set', attribute: ['style.visibility'], to: 'visible', target: { shape, paragraphs: [0, 0] },
  });
  const step: TimeNode = { type: 'parallel', children: [show('2'), show('missing')] };
  const timing = { root: { ...root, children: [{ ...sequence, children: [step] }] } };
  const [back] = (await again(withSlides([{ shapes: [{ type: 'shape', id: '2', frame: BOX, geometry: { preset: 'line' } }], timing }]))).slides;
  expect(back!.timing!.root!.children![0]!.children![0]!.children).toMatchObject([
    { type: 'set', to: 'visible', target: { shape: back!.shapes[0]!.id, paragraphs: [0, 0] } },
  ]);
});

test('a missing object still gives animations a target, beside an embedded and a linked object', async () => {
  const object = { type: 'object', frame: BOX } as const, warnings: string[] = [], data = new Uint8Array([1, 2, 3]);
  const shapes = [
    { ...object, id: '2', name: 'Missing', title: 'Chart', description: 'Budget' },
    { ...object, id: '3', data: 'amounts' }, { ...object, id: '4', url: '../linked.ods' },
  ];
  const deck = withSlides([{ ...played([], [], []), shapes }], { media: { amounts: { type: 'application/vnd.sun.star.oleobject', data } } });
  const saved = await odp.write!(deck, { onWarning: ({ message }) => warnings.push(message) });
  expect(warnings).toContainEqual(expect.stringContaining('empty frame'));
  const back = await odp.read!(saved), slide = back.slides[0]!, [empty, embedded, linked] = slide.shapes;
  expect(empty).toMatchObject({ type: 'shape', frame: BOX, name: 'Missing', title: 'Chart', description: 'Budget', fill: { type: 'none' } });
  expect(embedded?.type === 'object' && back.media[embedded.data!]!.data).toEqual(data);
  expect(linked).toMatchObject({ type: 'object', url: '../linked.ods' });
  expect(effectsOf(slide).map((effect) => effect.children![0]!.target?.shape)).toEqual(slide.shapes.map(({ id }) => id));
});

test('what becomes of shapes after their effects', async () => {
  const hide = { type: 'set', attribute: ['style.visibility'], to: 'hidden', afterEffect: true }, dim = { type: 'color', colorSpace: 'rgb', attribute: ['ppt_c'], to: { color: { rgb: 'FF0000' } }, afterEffect: true };
  const wanted = [[{ ...hide, follows: 'sameClick' }], [{ ...hide, follows: 'nextClick' }], [{ ...dim, follows: 'nextClick' }]], [slide] = (await again(withSlides([played(...wanted)]))).slides, clicks = slide!.timing!.root!.children![0]!.children!;
  expect(effectsOf(slide!).map(({ followers }) => followers)).toMatchObject(wanted);
  expect(clicks).toHaveLength(3);
});

test('a file without slides opens with an empty one', async () => {
  expect((await again(withSlides([]))).slides).toMatchObject([{ shapes: [] }]);
  expect((await fodp.read!(await fodp.write!(withSlides([])))).width).toBe(960);
});

// As LibreOffice's own list of transitions has them (share/config/soffice.cfg/simpress/transitions.xml)
test('transitions go where LibreOffice lets them go', async () => {
  const said = [
    'type="slideWipe" smil:subtype="fromLeft"', 'type="slideWipe" smil:subtype="fromRight" smil:direction="reverse"', 'type="pushWipe" smil:subtype="fromBottom"', 'type="slideWipe" smil:subtype="fromTopRight"',
    'type="fade" smil:subtype="fadeOverColor" smil:fadeColor="#FFFFFF"', 'type="clockWipe" smil:subtype="clockwiseTwelve" smil:direction="reverse"', 'type="miscShapeWipe" smil:subtype="topToBottom"',
  ];
  const speeds = ['slow', 'medium', 'fast'].map((speed) => `presentation:transition-speed="${speed}"`);
  const styles = said.map((one, i) => `<style:style style:name="p${i}" style:family="drawing-page"><style:drawing-page-properties ${speeds[i] ?? ''} smil:${one}/></style:style>`), pages = said.map((_, i) => `<draw:page draw:style-name="p${i}" draw:master-page-name="M"/>`);
  const names = ['office', 'style', 'draw:drawing', 'presentation', 'smil:smil-compatible'].map((name) => name.split(':')).map(([prefix, name = prefix]) => `xmlns:${prefix}="urn:oasis:names:tc:opendocument:xmlns:${name}:1.0"`).join(' ');
  const { slides } = await fodp.read!(new TextEncoder().encode(`<office:document ${names} office:mimetype="application/vnd.oasis.opendocument.presentation" office:version="1.3"><office:automatic-styles>${styles.join('')}</office:automatic-styles>
    <office:master-styles><style:master-page style:name="M"/></office:master-styles><office:body><office:presentation>${pages.join('')}</office:presentation></office:body></office:document>`));
  expect(slides.map(({ transition: { type, options } = { type: 'none' } }) => [type, ...Object.values(options ?? {})].join(' '))).toEqual(['cover r', 'pull l', 'push u', 'cover ld', 'flash', 'wheelReverse 1', 'flip']);
  // How long they take when only the style says something: as LibreOffice writes it when it has opened such a file
  expect(slides.map(({ transition }) => transition!.duration)).toEqual([3, 2, 1, 2, 2, 2, 2]);
});

const film = (id: string): Drawing => ({ type: 'picture', id, frame: BOX, image: { type: 'image' }, media: { kind: 'video', media: 'film' } });
const showing = (shapes: readonly Drawing[], children: readonly TimeNode[]): Presentation =>
  withSlides([{ shapes, timing: { root: { type: 'parallel', nodeType: 'tmRoot', children } } }], { media: { film: { type: 'video/mp4', data: Uint8Array.of(1) } } });

test('how films are played: again and again, silent, or not as loud as they are', async () => {
  const plays = (id: string, more: Partial<TimeNode>): TimeNode => ({ type: 'video', target: { shape: id }, media: {}, ...more });
  const presentation = showing(['1', '2', '3', '4'].map(film), [plays('1', { repeat: 'indefinite' }), plays('2', { media: { muted: true } }), plays('3', { media: { volume: 0.5 } }), plays('4', {})]);
  const [{ shapes, timing } = first!] = (await again(presentation)).slides, own = timing!.root!.children!.filter(({ type }) => type === 'video');
  expect(own.map(({ target, repeat, media }) => [shapes.findIndex(({ id }) => id === target!.shape), repeat, media])).toEqual([[0, 'indefinite', {}], [1, undefined, { muted: true }], [2, undefined, { volume: 0.5 }]]);
});

test('films that no effect starts play by themselves, as in LibreOffice, and those of ours wait for a click there too', async () => {
  const waits = await again(showing([film('1')], [])), one = startShow(waits, 0), shape = waits.slides[0]!.shapes[0]!.id;
  expect([playing(waits, one, 1), playing(waits, click(waits, one, { shape }, 1), 3)]).toMatchObject([[], [{ at: 2, isPaused: false }]]);
  // LibreOffice writes nothing about them
  const without = [...readZip(await odp.write!(waits))].map(([name, entry]) => ({ name, data: name === 'content.xml' ? new TextEncoder().encode(new TextDecoder().decode(entry.read()).replace(/<anim:par[^]*<\/anim:par>/, '')) : entry.read() }));
  const itself = await odp.read!(writeZip(without));
  for (const one of [itself, await again(itself)]) expect(playing(one, startShow(one, 0), 1)).toMatchObject([{ at: 1, isPaused: false }]);
});

test('a transition that says nothing about its time keeps that of PowerPoint', async () => {
  const { slides } = await again(withSlides([{ transition: { type: 'fade' } }, { transition: { type: 'fade', speed: 'slow' } }]));
  expect(slides.map(({ transition }) => transition!.duration)).toEqual([0.5, 1]);
});

test('sounds of transitions that go on and on, and those that end what plays', async () => {
  const from = withSlides([{ sound: { media: 'a', loop: true } }, { sound: 'stop' }, { sound: { media: 'a' } }].map(({ sound }): Partial<Slide> => ({ transition: { type: 'fade', sound: sound as NonNullable<Transition['sound']> } })), { media: { a: { type: 'audio/wav', data: Uint8Array.of(1) } } });
  const { slides } = await again(from), [first, , third] = slides.map(({ transition }) => transition!.sound);
  expect([first, slides[1]!.transition!.sound, third]).toMatchObject([{ loop: true }, 'stop', { media: expect.any(String) }]);
  expect(third).not.toHaveProperty('loop');
});
