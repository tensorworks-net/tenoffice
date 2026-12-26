// What OpenDocument says of the pages of a presentation besides their shapes, written and read again.
import { expect, test } from 'vitest';
import type { Drawing, TextField } from '../../core/drawing/model.ts';
import { readZip, writeZip } from '../../core/package/zip.ts';
import { paragraph, plainText, richText } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import type { Presentation, Slide, TimeNode, Transition } from '../model.ts';
import { click, playing, startShow } from '../show/index.ts';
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

test('shows of some of the slides, and how to show', async () => {
  const back = await again(withSlides([{ name: 'a' }, { name: 'b' }, { name: 'c' }], { customShows: [{ id: '1', name: 'Short', slides: ['258', '256'] }], show: { type: 'kiosk', slides: { show: '1' } } })), ids = back.slides.map(({ id }) => id);
  expect(back.customShows).toMatchObject([{ name: 'Short', slides: [ids[2], ids[0]] }]);
  expect(back.show).toEqual({ loop: true, slides: { show: back.customShows![0]!.id } });   // there is no word for a kiosk
});

test('links to other slides, from shapes and from text, lead there', async () => {
  const link = { anchor: '257' }, words = { blocks: [paragraph([{ text: 'go', props: { link } }])] };
  const back = await again(withSlides([{ shapes: [box('2', 'a', { link }), box('3', '', { text: words })] }, {}])), [shape, text] = back.slides[0]!.shapes, next = back.slides[1]!.id;
  expect(shape).toMatchObject({ link: { anchor: next } });
  expect(text).toMatchObject({ text: { blocks: [{ content: [{ props: { link: { anchor: next } } }] }] } });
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
