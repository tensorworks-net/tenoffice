// What anyone may put into a presentation that is shared: what the model says, so that who lays it out, plays it or writes
// it finds what they look for. Whether a layout or a picture of that name is there is for `repair` to see.
import { chartsOf } from '../../core/edit/shapes/chart.ts';
import { DOCUMENT, MORE } from '../../core/edit/shapes/document.ts';
import { COLOR_MAP, drawingsOf, EFFECTS, EMBEDS, FILL, LINE, listStyleOf, PART_THEMED, REFERENCE, tableStyleOf, THEMED } from '../../core/edit/shapes/drawing.ts';
import { byType, either, fitsIn, later, listOf, NEVER, objectOf, oneOf, only, recordOf, TEXT, WORD, XML, type Shape } from '../../core/edit/shapes/shape.ts';
import { charactersOf, COLOR, COUNT, INTEGER, NUMBER, paragraphsOf, textOf } from '../../core/edit/shapes/text.ts';
import type {
  Background, Build, CommentAuthor, CustomShow, Guide, HeaderFooter, Layout, Master, Notes, NotesMaster, Presentation, PrintSettings, Section, ShowSettings, Slide, SlideComment, TimeCondition, TimeNode, TimeTarget, TimeValue, Timing, Transition,
} from '../model.ts';

type At<T, K extends keyof T> = Exclude<T[K], undefined>;

// ---- text and drawings ----

const characters = charactersOf(FILL, LINE, EFFECTS), paragraphs = paragraphsOf(NEVER, NEVER), text = textOf(characters, paragraphs, EMBEDS), TEXTS = { characters, paragraphs, text };
const DRAWINGS = listOf(drawingsOf(TEXTS, chartsOf(TEXTS))), LIST_STYLE = listStyleOf(TEXTS), NAMES = listOf(TEXT);

// ---- animations ----

const MOMENT = either(NUMBER, only('indefinite')), PAIR = listOf(COUNT) as Shape<readonly [number, number]>;
const TARGET = objectOf<TimeTarget>({}, {
  shape: TEXT, bookmark: TEXT, paragraphs: PAIR, characters: PAIR, sound: objectOf<At<TimeTarget, 'sound'>>({}, { media: TEXT, url: TEXT, name: TEXT }),
  part: objectOf<{ diagram?: string; shape?: string; step?: string; series?: number; category?: number }>({}, { diagram: TEXT, shape: TEXT, step: TEXT, series: INTEGER, category: INTEGER }), // of charts, -3 is what is around them
});
const CONDITION = objectOf<TimeCondition>({}, { event: TEXT, delay: MOMENT, target: TARGET, node: TEXT, children: WORD }), CONDITIONS = listOf(CONDITION);
const POINT = objectOf<{ x: number; y: number }>({ x: NUMBER, y: NUMBER }, {});
const VALUE: Shape<TimeValue> = either(
  TEXT, NUMBER, only(true, false), POINT, objectOf<Extract<TimeValue, { color: unknown }>>({ color: COLOR }, {}), objectOf<{ channels: readonly number[] }>({ channels: listOf(NUMBER) }, {}),
);
const NODES: Shape<readonly TimeNode[]> = later(() => listOf(NODE));
const NODE = objectOf<TimeNode>({
  type: only('parallel', 'sequence', 'exclusive', 'animate', 'color', 'effect', 'motion', 'rotate', 'scale', 'set', 'command', 'audio', 'video'), // or there is no way to write it
}, {
  id: TEXT, duration: MOMENT, repeat: MOMENT, repeatDuration: MOMENT, speed: NUMBER, accelerate: NUMBER, decelerate: NUMBER, bounce: NUMBER, restart: WORD, fill: WORD, timeFilter: TEXT, start: CONDITIONS, end: CONDITIONS, endSync: CONDITION,
  next: CONDITIONS, previous: CONDITIONS, iterate: objectOf<At<TimeNode, 'iterate'>>({ by: WORD, delay: either(NUMBER, objectOf<{ share: number }>({ share: NUMBER }, {})) }, {}), children: NODES, followers: NODES, follows: WORD,
  nodeType: TEXT, preset: objectOf<At<TimeNode, 'preset'>>({ class: WORD, id: INTEGER }, { subtype: INTEGER }), group: INTEGER, target: TARGET, attribute: NAMES, additive: WORD, from: VALUE, to: VALUE, by: VALUE,
  keyframes: listOf(objectOf<At<TimeNode, 'keyframes'>[number]>({ at: MOMENT }, { value: VALUE, formula: TEXT })), steps: WORD, valueType: WORD, transition: WORD, effect: TEXT, settings: TEXT, path: TEXT, origin: WORD, center: POINT,
  colorSpace: WORD, direction: WORD, command: objectOf<At<TimeNode, 'command'>>({ type: WORD, text: TEXT }, {}), media: objectOf<At<TimeNode, 'media'>>({}, { volume: NUMBER, slides: NUMBER }), extra: XML,
});
const TIMING = objectOf<Timing>({}, { root: NODE, builds: listOf(objectOf<Build>({ type: WORD, shape: TEXT, group: INTEGER }, { by: TEXT, level: INTEGER, after: MOMENT, extra: XML })), extra: XML });

// ---- slides, layouts and masters ----

const BASE = {
  name: TEXT, timing: TIMING, extra: XML, background: oneOf<Background>({ fill: FILL, style: REFERENCE }, { effects: EFFECTS, followsTitle: only(true, false), blackWhite: WORD }),
  transition: objectOf<Transition>({ type: WORD }, {
    options: recordOf(TEXT), duration: NUMBER, speed: WORD, after: NUMBER, sound: either(only('stop'), objectOf<Exclude<At<Transition, 'sound'>, string>>({ media: TEXT }, { name: TEXT })), extra: XML,
  }),
};
const SHAPES = { shapes: DRAWINGS }, OWN = { colorMap: COLOR_MAP, theme: PART_THEMED }, HEADER_FOOTER = objectOf<HeaderFooter>({}, {});
const GUIDES = listOf(objectOf<Guide>({ direction: WORD, at: NUMBER }, { color: COLOR }));
const NOTES_MASTER = objectOf<NotesMaster>({ ...SHAPES, theme: TEXT, colorMap: COLOR_MAP }, { ...BASE, textStyle: LIST_STYLE, headerFooter: HEADER_FOOTER });
const COMMENT = objectOf<SlideComment>({ id: TEXT, author: TEXT, text }, { date: TEXT, x: NUMBER, y: NUMBER, parent: TEXT, shape: TEXT, characters: PAIR, extra: XML });

export const fits = fitsIn(objectOf<Omit<Presentation, 'kind'>>({
  ...DOCUMENT, width: NUMBER, height: NUMBER, masterOrder: NAMES, themes: recordOf(THEMED), tableStyles: recordOf(tableStyleOf(TEXTS)),
  slides: listOf(objectOf<Slide>({ ...SHAPES, id: TEXT, layout: TEXT }, { ...BASE, ...OWN, notes: objectOf<Notes>(SHAPES, { ...BASE, ...OWN }), comments: listOf(COMMENT) })),
  layouts: recordOf(objectOf<Layout>({ ...SHAPES, master: TEXT }, { ...BASE, ...OWN, type: TEXT, headerFooter: HEADER_FOOTER, guides: GUIDES })),
  masters: recordOf(objectOf<Master>({ ...SHAPES, theme: TEXT, colorMap: COLOR_MAP, layouts: NAMES }, {
    ...BASE, titleStyle: LIST_STYLE, bodyStyle: LIST_STYLE, otherStyle: LIST_STYLE, headerFooter: HEADER_FOOTER, guides: GUIDES,
  })),
}, {
  ...MORE, notesWidth: NUMBER, notesHeight: NUMBER, notesMaster: NOTES_MASTER, handoutMaster: NOTES_MASTER, defaultText: LIST_STYLE, defaultTableStyle: TEXT, firstSlideNumber: INTEGER, paragraphSpace: WORD, guides: GUIDES,
  lineBreakRules: objectOf<At<Presentation, 'lineBreakRules'>>({}, {
    custom: objectOf<At<At<Presentation, 'lineBreakRules'>, 'custom'>>({ language: only('ja-JP', 'zh-CN', 'zh-TW', 'ko-KR'), notAtStart: TEXT, notAtEnd: TEXT }, {}),
  }),
  notesGuides: GUIDES, extra: XML, sections: listOf(objectOf<Section>({ id: TEXT, name: TEXT, slides: NAMES }, {})), customShows: listOf(objectOf<CustomShow>({ id: TEXT, name: TEXT, slides: NAMES }, {})),
  commentAuthors: recordOf(objectOf<CommentAuthor>({ name: TEXT }, { initials: TEXT, color: INTEGER, user: TEXT, provider: TEXT })),
  print: objectOf<PrintSettings>({}, { what: only('slides', 'notes', 'handouts', 'outline'), perPage: only(1, 2, 3, 4, 6, 9), colors: only('color', 'gray', 'blackWhite'), extra: XML }),
  show: objectOf<ShowSettings>({}, {
    type: only('presenter', 'window', 'kiosk'), restartAfter: NUMBER, slides: either(objectOf<{ from: number; to: number }>({ from: INTEGER, to: INTEGER }, {}), objectOf<{ show: string }>({ show: TEXT }, {})), penColor: COLOR, extra: XML,
  }),
}));
