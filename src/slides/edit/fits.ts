// What anyone may put into a presentation that is shared: what the model says, so that who lays it out, plays it or writes
// it finds what they look for. Whether a layout or a picture of that name is there is for `repair` to see.
import { chartsOf } from '../../core/edit/shapes/chart.ts';
import { DOCUMENT, MORE } from '../../core/edit/shapes/document.ts';
import { COLOR_MAP, drawingsOf, EFFECTS, FILL, LINE, listStyleOf, PART_THEMED, REFERENCE, tableStyleOf, THEMED } from '../../core/edit/shapes/drawing.ts';
import { byType, either, fitsIn, later, listOf, NEVER, objectOf, oneOf, only, recordOf, TEXT, XML, type Shape } from '../../core/edit/shapes/shape.ts';
import { charactersOf, COLOR, COUNT, NUMBER, paragraphsOf, textOf } from '../../core/edit/shapes/text.ts';
import type { TextField } from '../../core/drawing/model.ts';
import type {
  Background, Build, CommentAuthor, CustomShow, Guide, HeaderFooter, Layout, Master, Notes, NotesMaster, Presentation, PrintSettings, Section, ShowSettings, Slide, SlideComment, TimeCondition, TimeNode, TimeTarget, TimeValue, Timing, Transition,
} from '../model.ts';

type At<T, K extends keyof T> = Exclude<T[K], undefined>;

// ---- text and drawings ----

const EMBEDS = byType<Omit<TextField, 'block'> | { type: 'math'; omml: string; display?: unknown }>({
  field: objectOf<Omit<TextField, 'type' | 'block'>>({ field: TEXT, text: TEXT }, { id: TEXT }), math: objectOf<{ omml: string; display?: unknown }>({ omml: XML }, { display: either(TEXT, only(true, false)) }),
});
const characters = charactersOf(FILL, LINE, EFFECTS), paragraphs = paragraphsOf(NEVER, NEVER), text = textOf(characters, paragraphs, EMBEDS), TEXTS = { characters, paragraphs, text };
const DRAWINGS = listOf(drawingsOf(TEXTS, chartsOf(TEXTS))), LIST_STYLE = listStyleOf(TEXTS), NAMES = listOf(TEXT);

// ---- animations ----

const MOMENT = either(NUMBER, only('indefinite')), PAIR = listOf(COUNT) as Shape<readonly [number, number]>;
const TARGET = objectOf<TimeTarget>({}, {
  shape: TEXT, paragraphs: PAIR, characters: PAIR, sound: objectOf<At<TimeTarget, 'sound'>>({}, { media: TEXT, url: TEXT, name: TEXT }),
  part: objectOf<{ diagram?: string; shape?: string; step?: string; series?: number; category?: number }>({}, { diagram: TEXT, shape: TEXT, step: TEXT, series: NUMBER, category: NUMBER }), // of charts, -3 is what is around them
});
const CONDITION = objectOf<TimeCondition>({}, { event: TEXT, delay: MOMENT, target: TARGET, node: TEXT, children: TEXT }), CONDITIONS = listOf(CONDITION);
const POINT = objectOf<{ x: number; y: number }>({ x: NUMBER, y: NUMBER }, {});
const VALUE: Shape<TimeValue> = either(
  TEXT, NUMBER, only(true, false), POINT, objectOf<Extract<TimeValue, { color: unknown }>>({ color: COLOR }, {}), objectOf<{ channels: readonly number[] }>({ channels: listOf(NUMBER) }, {}),
);
const NODES: Shape<readonly TimeNode[]> = later(() => listOf(NODE));
const NODE = objectOf<TimeNode>({
  type: only('parallel', 'sequence', 'exclusive', 'animate', 'color', 'effect', 'motion', 'rotate', 'scale', 'set', 'command', 'audio', 'video'), // or there is no way to write it
}, {
  id: TEXT, duration: MOMENT, repeat: MOMENT, repeatDuration: MOMENT, speed: NUMBER, accelerate: NUMBER, decelerate: NUMBER, restart: TEXT, fill: TEXT, timeFilter: TEXT, start: CONDITIONS, end: CONDITIONS, endSync: CONDITION,
  next: CONDITIONS, previous: CONDITIONS, iterate: objectOf<At<TimeNode, 'iterate'>>({ by: TEXT, delay: either(NUMBER, objectOf<{ share: number }>({ share: NUMBER }, {})) }, {}), children: NODES, followers: NODES, follows: TEXT,
  nodeType: TEXT, preset: objectOf<At<TimeNode, 'preset'>>({ class: TEXT, id: NUMBER }, { subtype: NUMBER }), group: NUMBER, target: TARGET, attribute: NAMES, additive: TEXT, from: VALUE, to: VALUE, by: VALUE,
  keyframes: listOf(objectOf<At<TimeNode, 'keyframes'>[number]>({ at: MOMENT }, { value: VALUE, formula: TEXT })), steps: TEXT, valueType: TEXT, transition: TEXT, effect: TEXT, settings: TEXT, path: TEXT, origin: TEXT, center: POINT,
  colorSpace: TEXT, direction: TEXT, command: objectOf<At<TimeNode, 'command'>>({ type: TEXT, text: TEXT }, {}), media: objectOf<At<TimeNode, 'media'>>({}, { volume: NUMBER, slides: NUMBER }), extra: XML,
});
const TIMING = objectOf<Timing>({}, { root: NODE, builds: listOf(objectOf<Build>({ type: TEXT, shape: TEXT, group: NUMBER }, { by: TEXT, level: NUMBER, after: MOMENT, extra: XML })), extra: XML });

// ---- slides, layouts and masters ----

const BASE = {
  name: TEXT, timing: TIMING, extra: XML, background: oneOf<Background>({ fill: FILL, style: REFERENCE }, { effects: EFFECTS, followsTitle: only(true, false), blackWhite: TEXT }),
  transition: objectOf<Transition>({ type: TEXT }, {
    options: recordOf(TEXT), duration: NUMBER, speed: TEXT, after: NUMBER, sound: either(only('stop'), objectOf<Exclude<At<Transition, 'sound'>, string>>({ media: TEXT }, { name: TEXT })), extra: XML,
  }),
};
const SHAPES = { shapes: DRAWINGS }, OWN = { colorMap: COLOR_MAP, theme: PART_THEMED }, HEADER_FOOTER = objectOf<HeaderFooter>({}, {});
const GUIDES = listOf(objectOf<Guide>({ direction: TEXT, at: NUMBER }, { color: COLOR }));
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
  ...MORE, notesWidth: NUMBER, notesHeight: NUMBER, notesMaster: NOTES_MASTER, handoutMaster: NOTES_MASTER, defaultText: LIST_STYLE, defaultTableStyle: TEXT, firstSlideNumber: NUMBER, paragraphSpace: TEXT, guides: GUIDES,
  notesGuides: GUIDES, extra: XML, sections: listOf(objectOf<Section>({ id: TEXT, name: TEXT, slides: NAMES }, {})), customShows: listOf(objectOf<CustomShow>({ id: TEXT, name: TEXT, slides: NAMES }, {})),
  commentAuthors: recordOf(objectOf<CommentAuthor>({ name: TEXT }, { initials: TEXT, color: NUMBER, user: TEXT, provider: TEXT })),
  print: objectOf<PrintSettings>({}, { what: TEXT, perPage: NUMBER, colors: TEXT, extra: XML }),
  show: objectOf<ShowSettings>({}, {
    type: TEXT, restartAfter: NUMBER, slides: either(objectOf<{ from: number; to: number }>({ from: NUMBER, to: NUMBER }, {}), objectOf<{ show: string }>({ show: TEXT }, {})), penColor: COLOR, extra: XML,
  }),
}));
