// What anyone may put into a presentation that is shared: as much as it takes for the slides to be laid out, played and
// written whatever comes. Whether a layout or a picture of that name is there is for `repair` to see after a merge.
import type { Place } from '../../core/edit/check.ts';
import { DOCUMENT } from '../../core/document/fits.ts';
import { either, fitsAt, flag, later, list, must, named, one, partly, shape, text, tuple, yes, type Props, type Schema } from '../../core/document/schema.ts';
import { color, colorMap, count, drawing, effects, fill, listStyle, markup, number, plain, reference, tableStyle, THEME } from '../../core/drawing/edit/fits/index.ts';
import type {
  Background, Build, CommentAuthor, CustomShow, Guide, HeaderFooter, Layout, Master, Notes, NotesMaster, Presentation, Section, ShowSettings, Slide, SlideBase, SlideComment, TimeCondition, TimeNode, TimeTarget, TimeValue, Timing,
  Transition,
} from '../model.ts';

const NUMBER = must(number), TEXT = must(text), names = list(text), NAMES = must(names);

// ---- animations ----

const at = either(number, one('indefinite')), pair = tuple(count, count);
type Part = NonNullable<TimeTarget['part']>;
const target = shape<TimeTarget>({
  slide: yes, shape: text, background: yes, paragraphs: pair, characters: pair, sound: shape<NonNullable<TimeTarget['sound']>>({ media: text, url: text, name: text }),
  part: either(
    shape<Extract<Part, { diagram: string }>>({ diagram: TEXT, step: text }), shape<Extract<Part, { shape: string }>>({ shape: TEXT }),
    shape<{ readonly series?: number; readonly category?: number; readonly step?: string }>({ series: number, category: number, step: text }),
  ),
});
const conditions = list(shape<TimeCondition>({ event: text, delay: at, target, node: text, children: one('first', 'last', 'all') })), nodes: Schema<readonly TimeNode[]> = list(later(() => node));
const point = shape<{ readonly x: number; readonly y: number }>({ x: NUMBER, y: NUMBER });
const value: Schema<TimeValue> = either(
  text, number, flag, shape<Extract<TimeValue, { color: unknown }>>({ color: must(color) }), point, shape<Extract<TimeValue, { channels: unknown }>>({ channels: must(tuple(number, number, number)) }),
);
const node = shape<TimeNode>({
  type: must(one('parallel', 'sequence', 'exclusive', 'animate', 'color', 'effect', 'motion', 'rotate', 'scale', 'set', 'command', 'audio', 'video')), id: text, duration: at, repeat: at, repeatDuration: at, speed: number, accelerate: number,
  decelerate: number, autoReverse: flag, restart: one('always', 'whenNotActive', 'never'), fill: one('remove', 'freeze', 'hold', 'transition'), timeFilter: text, start: conditions, end: conditions,
  endSync: shape<TimeCondition>({ event: text, delay: at, target, node: text, children: one('first', 'last', 'all') }), next: conditions, previous: conditions, concurrent: flag, children: nodes, followers: nodes,
  iterate: shape<NonNullable<TimeNode['iterate']>>({ by: must(one('element', 'word', 'letter')), backwards: flag, delay: must(either(number, shape<{ readonly share: number }>({ share: NUMBER }))) }),
  follows: one('sameClick', 'lastClick', 'nextClick'), afterEffect: flag, nodeType: text, preset: shape<NonNullable<TimeNode['preset']>>({ class: TEXT, id: NUMBER, subtype: number }), group: number, target, attribute: names, additive: text,
  from: value, to: value, by: value, keyframes: list(shape<NonNullable<TimeNode['keyframes']>[number]>({ at: must(at), value, formula: text })), steps: one('discrete', 'linear', 'formula'), valueType: one('string', 'number', 'color'),
  transition: one('in', 'out', 'none'), effect: text, settings: text, path: text, origin: one('parent', 'layout'), center: point, colorSpace: one('rgb', 'hsl'), direction: one('clockwise', 'counterclockwise'),
  command: shape<NonNullable<TimeNode['command']>>({ type: must(one('event', 'call', 'verb')), text: TEXT }), extra: markup,
  media: shape<NonNullable<TimeNode['media']>>({ volume: number, muted: flag, slides: number, showWhenStopped: flag, fullScreen: flag, narration: flag }),
});
const timing = shape<Timing>({
  root: node, extra: markup,
  builds: list(shape<Build>({ type: must(one('text', 'diagram', 'chart', 'graphic')), shape: TEXT, group: NUMBER, by: text, level: number, background: flag, backwards: flag, after: at, expanded: flag, extra: markup })),
});

// ---- slides, layouts and masters ----

const BASE: Props<SlideBase> = {
  name: text, timing, extra: markup, shapes: must(list(drawing)),
  background: either(
    shape<Extract<Background, { fill: unknown }>>({ fill: must(fill), effects, followsTitle: flag, blackWhite: text }), shape<Extract<Background, { style: unknown }>>({ style: must(reference), blackWhite: text }),
  ),
  transition: shape<Transition>({
    type: TEXT, options: named(text), duration: number, speed: one('slow', 'medium', 'fast'), onClick: flag, after: number, extra: markup,
    sound: either(shape<Exclude<NonNullable<Transition['sound']>, string>>({ media: TEXT, name: text, loop: flag }), one('stop')),
  }),
};
const guides = list(shape<Guide>({ direction: must(one('horizontal', 'vertical')), at: NUMBER, color, userDrawn: flag })), headerFooter = shape<HeaderFooter>({ slideNumber: flag, header: flag, footer: flag, date: flag });
const OWN: Props<Omit<Notes, keyof SlideBase>> = { showMasterShapes: flag, showMasterAnimations: flag, colorMap, theme: partly(THEME) };
const comment = shape<SlideComment>({ id: TEXT, author: TEXT, date: text, x: number, y: number, text: must(plain), parent: text, resolved: flag, shape: text, characters: pair, extra: markup });
const notesMaster = shape<NotesMaster>({ ...BASE, theme: TEXT, colorMap: must(colorMap), textStyle: listStyle, headerFooter });

const presentation = shape<Presentation>({
  ...DOCUMENT, kind: must(one('slides')), width: NUMBER, height: NUMBER, notesWidth: number, notesHeight: number,
  slides: must(list(shape<Slide>({ ...BASE, ...OWN, id: TEXT, layout: TEXT, hidden: flag, notes: shape<Notes>({ ...BASE, ...OWN }), comments: list(comment) }))),
  layouts: must(named(shape<Layout>({ ...BASE, ...OWN, master: TEXT, type: text, headerFooter, guides }))),
  masters: must(named(shape<Master>({ ...BASE, theme: TEXT, colorMap: must(colorMap), layouts: NAMES, titleStyle: listStyle, bodyStyle: listStyle, otherStyle: listStyle, headerFooter, guides }))),
  masterOrder: NAMES, notesMaster, handoutMaster: notesMaster, themes: must(named(shape(THEME))), defaultText: listStyle, tableStyles: must(named(tableStyle)), defaultTableStyle: text,
  sections: list(shape<Section>({ id: TEXT, name: TEXT, slides: NAMES })), customShows: list(shape<CustomShow>({ id: TEXT, name: TEXT, slides: NAMES })),
  commentAuthors: named(shape<CommentAuthor>({ name: TEXT, initials: text, color: number, user: text, provider: text })), firstSlideNumber: number, hideTitleFooters: flag, rtl: flag, paragraphSpace: one('larger'), guides, notesGuides: guides,
  extra: markup,
  show: shape<ShowSettings>({
    type: one('presenter', 'window', 'kiosk'), restartAfter: number, scrollbar: flag, loop: flag, narration: flag, animation: flag, useTimings: flag, penColor: color, extra: markup,
    slides: either(shape<{ readonly from: number; readonly to: number }>({ from: NUMBER, to: NUMBER }), shape<{ readonly show: string }>({ show: TEXT })),
  }),
});

export const fits = (place: Place, value: unknown): boolean => fitsAt(presentation, place, value);
