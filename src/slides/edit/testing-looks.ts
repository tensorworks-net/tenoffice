// For tests: looks of every kind to give to text and drawings, and a slide that has one of everything.
import * as charts from '../../core/chart/edit/index.ts';
import * as drawing from '../../core/drawing/edit/index.ts';
import type { LookChange } from '../../core/drawing/edit/index.ts';
import { insertDiagram } from '../../core/drawing/edit/diagram/index.ts';
import type { Drawing, ImageChange, TextBody, TextMath } from '../../core/drawing/model.ts';
import { applyAll, type Op, type Path } from '../../core/document/op.ts';
import { encodePng } from '../../core/image/png.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { embedded, paragraph, run } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import { fitting, type SlideEnvironment } from '../layout/index.ts';
import type { Presentation, Transition } from '../model.ts';
import { addAnimation } from './animations.ts';
import { addComment } from './comments.ts';
import { EFFECTS } from './effects/index.ts';
import { onSlides, selectSlides, settled } from './index.ts';
import { setNotes } from './notes.ts';
import { addSection } from './sections.ts';
import { setShow } from './shows.ts';
import { addSlide } from './slides.ts';
import { setTransition } from './transitions.ts';

const RED = { rgb: 'FF0000' }, ACCENT = { theme: 'accent3', changes: [['lumMod', 0.75]] } as const, HALF = { rgb: '0000FF', changes: [['alpha', 0.5]] } as const;
const DRAWINGML = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';

export const CHARACTERS: readonly CharacterProps[] = [
  { bold: true }, { italic: true }, { size: 27 }, { size: 10.5 }, { font: { latin: 'Courier New' } }, { font: { latin: 'Arial', eastAsian: 'MS Gothic', complex: 'Tahoma' } }, { font: { latin: '+mj-lt' } }, { color: RED }, { color: ACCENT },
  { color: HALF }, { underline: 'single' }, { underline: 'wavyHeavy', underlineColor: RED }, { underline: 'dotted' }, { strike: 'single' }, { strike: 'double' }, { baseline: 0.3 }, { baseline: -0.25 }, { caps: 'all' }, { caps: 'small' }, { spacing: 3 },
  { spacing: -1 }, { highlight: { rgb: 'FFFF00' } }, { link: { url: 'https://example.org/a?b=1&c=2#d', tooltip: 'a tip' } }, { link: { action: 'nextslide' } }, { outline: { width: 1, fill: { type: 'solid', color: RED } } }, { language: 'de-DE' }, { kerning: 12 },
  { fill: { type: 'gradient', angle: 90, stops: [{ at: 0, color: RED }, { at: 1, color: { theme: 'accent1' } }] } }, { effects: { outerShadow: { color: HALF, blur: 4, distance: 3, direction: 45 } } }, { effects: { glow: { radius: 5, color: RED } } },
];

export const PARAGRAPHS: readonly ParagraphProps[] = [
  { align: 'center' }, { align: 'right' }, { align: 'justify' }, { indentStart: 36 }, { indentStart: 54, indentFirst: -18 }, { indentFirst: 20 }, { spaceBefore: 12 }, { spaceAfter: { lines: 0.5 } }, { lineSpacing: { multiple: 1.5 } }, { lineSpacing: { exactly: 30 } },
  { rtl: true, align: 'right' }, { tabs: [{ at: 72 }, { at: 144, align: 'center' }, { at: 216, align: 'decimal' }] }, { level: 2 }, { bullet: { type: 'none' } }, { bullet: { type: 'character', text: '✓', font: 'Wingdings' } },
  { bullet: { type: 'character', text: '–', color: RED, size: { relative: 1.5 } } }, { bullet: { type: 'number', scheme: 'romanUcPeriod', start: 4 } }, { bullet: { type: 'number', scheme: 'alphaLcParenR', size: { points: 20 } } }, { lineSpacing: { multiple: 0.8 }, spaceAfter: 6 },
];

export const LOOKS: readonly LookChange[] = [
  { fill: { type: 'none' } }, { fill: { type: 'solid', color: ACCENT } }, { fill: { type: 'solid', color: HALF } }, { fill: { type: 'gradient', angle: 45, stops: [{ at: 0, color: { theme: 'accent1' } }, { at: 0.3, color: RED }, { at: 1, color: HALF }] } },
  { fill: { type: 'gradient', path: 'circle', focus: { left: 0.5, top: 0.5, right: 0.5, bottom: 0.5 }, stops: [{ at: 0, color: RED }, { at: 1, color: { rgb: 'FFFFFF' } }] } }, { fill: { type: 'gradient', path: 'rect', focus: { left: 1, top: 1, right: 0, bottom: 0 }, stops: [{ at: 0, color: RED }, { at: 1, color: { rgb: 'FFFFFF' } }] } },
  { fill: { type: 'pattern', preset: 'dkUpDiag', foreground: RED, background: { rgb: 'FFFFFF' } } }, { fill: { type: 'image', media: 'p.png' } }, { fill: { type: 'image', media: 'p.png', opacity: 0.4, tile: { scaleX: 0.5, scaleY: 0.5, align: 'tl', flip: 'x' } } },
  { line: { width: 4.5 } }, { line: { fill: { type: 'none' } } }, { line: null }, { line: { fill: { type: 'solid', color: RED }, width: 2, dash: 'dash' } }, { line: { width: 6, compound: 'thickThin' } }, { line: { width: 3, dash: 'sysDot', cap: 'round', join: 'bevel' } },
  { line: { width: 5, fill: { type: 'gradient', angle: 0, stops: [{ at: 0, color: RED }, { at: 1, color: { theme: 'accent2' } }] } } }, { line: { head: { type: 'oval', width: 'large', length: 'small' }, tail: { type: 'stealth' } } },
  { effects: { outerShadow: { color: HALF, blur: 8, distance: 6, direction: 45, align: 'tl', rotateWithShape: false } } }, { effects: { innerShadow: { color: HALF, blur: 5, distance: 4, direction: 225 } } }, { effects: { softEdge: { radius: 6 } } },
  { effects: { glow: { radius: 5, color: RED } } }, { effects: { reflection: { blur: 1, distance: 2, direction: 90, startOpacity: 0.5, endOpacity: 0, startAt: 0, endAt: 0.5, fadeDirection: 90, scaleY: -1, align: 'bl', rotateWithShape: false } } },
  { scene3d: `<a:scene3d ${DRAWINGML}><a:camera prst="orthographicFront"/><a:lightRig rig="threePt" dir="t"/></a:scene3d><a:sp3d ${DRAWINGML}><a:bevelT w="101600" h="50800"/></a:sp3d>` },
  { scene3d: `<a:scene3d ${DRAWINGML}><a:camera prst="isometricOffAxis1Right"/><a:lightRig rig="threePt" dir="t"/></a:scene3d><a:sp3d ${DRAWINGML} extrusionH="381000"/>` },
  { style: { fill: { index: 3, color: { theme: 'accent6' } }, line: { index: 0, color: { theme: 'accent6' } }, effect: { index: 3, color: { theme: 'accent6' } }, font: { role: 'minor', color: { theme: 'lt1' } } }, fill: null, line: null, effects: null },
];

export const BODIES: readonly { readonly [K in keyof TextBody]?: TextBody[K] | null }[] = [
  { anchor: 'bottom' }, { anchor: 'top', anchorCenter: true }, { fit: { type: 'text' } }, { fit: { type: 'shape' } }, { fit: null }, { insetLeft: 20, insetTop: 0, insetRight: 5, insetBottom: 12 }, { wrap: false }, { columns: 2, columnGap: 14.4 }, { direction: 'rotated90' },
  { direction: 'rotated270' }, { direction: 'stacked' }, { direction: 'eastAsian' }, { rotation: 30 }, { upright: true }, { warp: { preset: 'textWave1' } }, { warp: { preset: 'textArchUp', adjust: { adj: 10800000 } } },
];

const CHANGES: readonly (readonly ImageChange[])[] = [
  [{ type: 'grayscale' }], [{ type: 'luminance', brightness: 0.3, contrast: -0.2 }], [{ type: 'threshold', at: 0.5 }], [{ type: 'duotone', colors: [{ rgb: '000000' }, { theme: 'accent2' }] }], [{ type: 'recolor', from: { rgb: 'FFFFFF' }, to: { rgb: 'FFFFFF', changes: [['alpha', 0]] } }],
];
export const PICTURES: readonly Parameters<typeof drawing.setPicture>[2][] = [
  { opacity: 0.35 }, { opacity: null }, ...CHANGES.map((changes) => ({ changes })), { crop: { left: 0.1, top: 0.2, right: 0, bottom: 0.25 } }, { crop: { left: -0.2, top: -0.1, right: -0.2, bottom: 0 } },
];

export const PROPERTIES: readonly Parameters<typeof drawing.setProperties>[2][] = [
  { name: 'Kept <name> & "more"' }, { description: 'what it shows', title: 'a title' }, { decorative: true }, { hidden: true }, { link: { url: 'https://example.org/x', tooltip: 'go' } }, { link: { action: 'lastslide' } }, { hoverLink: { url: 'https://example.org/hover' } },
  { locks: ['aspect', 'move', 'resize'] },
];

export const TRANSITIONS: readonly Transition[] = [
  { type: 'fade', duration: 0.7 }, { type: 'push', options: { dir: 'u' }, duration: 1 }, { type: 'wipe', options: { dir: 'r' }, duration: 1.5, onClick: false, after: 4 }, { type: 'split', options: { orient: 'vert', dir: 'in' } }, { type: 'cover', options: { dir: 'ld' }, speed: 'slow' },
  { type: 'dissolve' }, { type: 'vortex', options: { dir: 'r' }, duration: 4 }, { type: 'morph', options: { option: 'byObject' }, duration: 2 }, { type: 'random' }, { type: 'none', onClick: true, after: 2.5 },
];

const MATH: TextMath = { type: 'math', omml: '<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><m:r><a:rPr lang="en-US" i="1"><a:latin typeface="Cambria Math"/></a:rPr><m:t>a=</m:t></m:r><m:f><m:fPr><m:ctrlPr><a:rPr lang="en-US" i="1"><a:latin typeface="Cambria Math"/></a:rPr></m:ctrlPr></m:fPr><m:num><m:r><a:rPr lang="en-US" i="1"><a:latin typeface="Cambria Math"/></a:rPr><m:t>x</m:t></m:r></m:num><m:den><m:r><a:rPr lang="en-US" i="1"><a:latin typeface="Cambria Math"/></a:rPr><m:t>2</m:t></m:r></m:den></m:f></m:oMath>' };

// A slide at the end, with one of everything: shapes with text of several paragraphs, an equation, a picture, a table, a chart,
// SmartArt, a group, a connector, animations, comments, notes, a transition, a section and a custom show. The title was moved and
// formatted, two cells are merged, and the picture is cropped, so that there is something to take back as well.
export function oneOfEverything(document: Presentation = createPresentation(), environment: SlideEnvironment): Presentation {
  const step = ({ ops }: { readonly ops: readonly Op[] }): void => { document = applyAll(document, settled(document, { ops, selection: undefined }, fitting(environment)).ops); };
  const data = new Uint8Array(24 * 16 * 4).map((_, i) => (i % 4 === 3 ? 255 : (i * 37) % 256));
  document = { ...document, media: { ...document.media, 'p.png': { type: 'image/png', data: encodePng({ width: 24, height: 16, data }), name: '/ppt/media/kept-p.png' } } };
  const having = (...types: readonly string[]) => Object.entries(document.layouts).find(([, { shapes }]) => types.every((type) => shapes.some(({ placeholder }) => placeholder?.type === type)))?.[0];
  const titled = having('title', 'object') ?? having('title', 'body') ?? having('title');
  step(addSlide(document, selectSlides(document.slides.length - 1), titled === undefined ? {} : { layout: titled }));
  const slide = document.slides.length - 1, list: Path = ['slides', slide, 'shapes'], from = document.slides[slide]!.shapes.length, at = (i: number) => ({ path: [...list, from + i] }), options = onSlides(document, environment.presets);
  step(drawing.insert(document, list, [
    drawing.shape('roundRect', { x: 40, y: 40, width: 200, height: 90 }, { text: 'In the middle' }),
    drawing.textBox({ x: 40, y: 150, width: 260, height: 100 }, [
      paragraph([run('Some '), run('bold', { bold: true }), run(' words, and more of them')]), paragraph([run('with a dot', { size: 20 })], { bullet: { type: 'character', text: '•', font: 'Arial' }, indentStart: 22.5, indentFirst: -22.5 }), paragraph([run('last')], { align: 'right' }),
    ]),
    drawing.textBox({ x: 320, y: 40, width: 150, height: 60 }, [paragraph([embedded(MATH)])]),
    drawing.picture('p.png', { x: 500, y: 40, width: 120, height: 80 }),
    drawing.table(3, 3, { x: 320, y: 150, width: 240 }),
    drawing.chart(charts.newChart('column'), { x: 40, y: 270, width: 240, height: 180 }),
    { type: 'group', name: 'Group', frame: { x: 600, y: 150, width: 120, height: 80 }, inner: { x: 600, y: 150, width: 120, height: 80 }, children: [
      { ...drawing.shape('star5', { x: 600, y: 150, width: 50, height: 50 }), id: 'a' }, { ...drawing.shape('ellipse', { x: 660, y: 170, width: 60, height: 60 }), id: 'b' },
    ] as Drawing[] },
  ]));
  const cell = (row: number, column: number): Path => [...at(4).path, 'table', 'rows', row, 'cells', column, 'text'];
  for (const [i, word] of ['Name', 'Sum', '', 'pen', '3.5', 'x'].entries()) if (word) step({ ops: [{ path: cell(Math.floor(i / 3), i % 3), set: { blocks: [paragraph(word)] } }] });
  const [first, last] = [0, 3].map((i) => document.slides[slide]!.shapes[from + i]!.id) as [string, string];
  step(drawing.insertConnector(document, list, { shape: first, site: 3 }, { shape: last, site: 1 }, { preset: 'bentConnector3', arrow: 'end' }, options));
  step(insertDiagram(document, list, { x: 320, y: 270, width: 300, height: 180 }, {}));
  step(addAnimation(document, { drawings: [at(0)] }, { effect: EFFECTS.entrance.fade }));
  step(addAnimation(document, { drawings: [at(1)] }, { effect: EFFECTS.entrance.fly, trigger: 'after', delay: 0.5, pieces: { by: 'paragraph', level: 1 } }));
  step(addComment(document, { drawings: [at(0)] }, { author: 'Ann', text: 'a comment', date: new Date('2026-03-01T10:00:00.000Z') }));
  step(setNotes(document, undefined, slide, 'What to say\nand more'));
  const merged = { anchor: { path: cell(2, 0), offset: 0 }, focus: { path: cell(2, 1), offset: 0 } };
  step(drawing.mergeCells(document, merged));
  step(drawing.resizeColumn(document, merged, 0, 30));
  step(drawing.resizeRow(document, merged, 0, 12));
  step(drawing.setPicture(document, { drawings: [at(3)] }, { crop: { left: 0.1, top: 0, right: 0.1, bottom: 0.2 } }));
  for (const [i, { placeholder }] of document.slides[slide]!.shapes.slice(0, from).entries()) {
    const path = [...list, i], isTitle = placeholder?.type === 'title', texts = isTitle ? [paragraph([run('The title', { color: RED, size: 30 })], { align: 'right' })] : [paragraph('First'), paragraph('second', { level: 1 }), paragraph('third')];
    if (!isTitle && placeholder?.type !== 'object' && placeholder?.type !== 'body') continue;
    step({ ops: [{ path: [...path, 'text'], set: { blocks: texts } }, ...(isTitle ? [{ path: [...path, 'frame'], set: { x: 60, y: 460, width: 300, height: 50 } }] : [])] });
  }
  step(setTransition(document, selectSlides(slide), { type: 'wipe', options: { dir: 'r' }, duration: 1.5 }));
  step(addSection(document, selectSlides(slide), 'Ours'));
  step(setShow(document, undefined, { name: 'Short', slides: [document.slides[slide]!.id] }));
  return document;
}
