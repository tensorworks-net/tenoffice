// Equations as an application has them edited: a click puts the caret into one, dragging selects, the arrow keys lead through
// fractions and matrices, and what is typed builds up. In a Word document and on a slide, with nothing but the public modules.
import type { Editor } from '@tensorworks-net/tenoffice/core/edit';
import { canvasFonts } from '@tensorworks-net/tenoffice/core/fonts';
import { equationCaret, equationMove, equationPlaceAt, equationSelection, equationText, type EquationPlace, type MathDirection } from '@tensorworks-net/tenoffice/core/math';
import { deleteText, editEquation, equationAt, tracking, typeText, type EquationSelection, type MathChange } from '@tensorworks-net/tenoffice/core/math/edit';
import { fromLinear, toLinear } from '@tensorworks-net/tenoffice/core/math/linear';
import { invertMatrix, paintScene, transformPoint, type Matrix, type Rect, type Scene } from '@tensorworks-net/tenoffice/core/paint';

const fonts = canvasFonts(new OffscreenCanvas(1, 1).getContext('2d')!), SCALE = 2;

type Place = { readonly path: readonly (string | number)[]; readonly offset: number };
interface Laid {
  readonly start: number;
  readonly layout: Parameters<typeof equationCaret>[0];
  readonly matrix: Matrix;
}
// What the two applications do differently.
interface Surface {
  readonly editor: Editor<never, EquationSelection>;
  paint(): { readonly scene: Scene; readonly width: number; readonly height: number };
  placeAt(x: number, y: number): Place | undefined;
  laidAt(place: Place): Laid | undefined;
}

const math = (text: string, props: object, display?: unknown) => ({ embed: { type: 'math', omml: equationText({ lines: [fromLinear(text)] }), ...(display !== undefined && { display }) }, props });

async function word(): Promise<Surface> {
  const [{ createDocument, paragraph, run }, layouts, edits] = await Promise.all([import('@tensorworks-net/tenoffice/word'), import('@tensorworks-net/tenoffice/word/layout'), import('@tensorworks-net/tenoffice/word/edit')]);
  const size = { size: 18 }, document = createDocument([
    paragraph([run('The roots are ', size), math('x=(-b±√(b^2-4ac))/2a', size), run(' for these.', size)]), paragraph([math('A=(■(a&b@c&d))', size, 'center')]), paragraph([math('', size, 'center')]),
  ]);
  const editor = edits.editDocument<EquationSelection>(document);
  let layout = layouts.layoutDocument(editor.document, { fonts, ...await layouts.loadPainters(editor.document) });
  return {
    editor: editor as never,
    paint: () => {
      layout = layout.update(editor.document);
      return layouts.paintPage(layout.context, layout.pageAt(0)!);
    },
    placeAt: (x, y) => layouts.positionAt(layout, 0, x, y),
    laidAt: (place) => layouts.placedParagraph(layout, place),
  };
}

async function slides(): Promise<Surface> {
  const [{ createPresentation }, layouts, edits, { sheetOf }] = await Promise.all([
    import('@tensorworks-net/tenoffice/slides'), import('@tensorworks-net/tenoffice/slides/layout'), import('@tensorworks-net/tenoffice/slides/edit'), import('@tensorworks-net/tenoffice/slides/resolve')]);
  const size = { size: 32 }, paragraph = (...content: object[]) => ({ type: 'paragraph', props: {}, content });
  const text = { blocks: [paragraph({ text: 'So ', props: size }, math('∑_(k=1)^n▒k=(n(n+1))/2', size)), paragraph(math('', size, true))] };
  const empty = createPresentation(), shape = { type: 'shape', id: '90', geometry: { preset: 'roundRect' }, frame: { x: 60, y: 60, width: 560, height: 260, rotation: 8 }, fill: { type: 'solid', color: { rgb: 'EAF1FB' } }, text } as const;
  const presentation = { ...empty, slides: [{ ...empty.slides[0]!, shapes: [shape] }] } as typeof empty;
  const editor = edits.editPresentation<EquationSelection>(presentation), environment = { fonts, ...await layouts.loadPainters(presentation) }, sheet = () => sheetOf(editor.document, editor.document.slides[0]!);
  const path = ['slides', 0, 'shapes', 0, 'text'];
  return {
    editor: editor as never,
    paint: () => ({ scene: layouts.paintSlide(editor.document, editor.document.slides[0]!, environment), width: presentation.width, height: presentation.height }),
    placeAt: (x, y) => layouts.offsetAt(sheet(), path, x, y, environment),
    laidAt: (place) => layouts.placedParagraph(sheet(), place, environment),
  };
}

const KEYS: Readonly<Record<string, MathDirection>> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };

async function start(which: 'word' | 'slides'): Promise<void> {
  const surface = await ({ word, slides })[which](), { editor } = surface, canvas = document.body.appendChild(document.createElement('canvas'));
  let isTracked = false;

  // The equation that is edited stands at an offset of a text: its paragraph, and where it is in that.
  const current = (): { readonly laid: Laid; readonly text: Place['path']; readonly offset: number } | undefined => {
    const path = editor.selection?.path, text = path?.slice(0, -1), offset = path?.at(-1) as number, laid = text && surface.laidAt({ path: text, offset });
    return laid && text && { laid, text, offset: offset - laid.start };
  };

  const show = (): void => {
    const { scene, width, height } = surface.paint(), here = current(), { selection } = editor;
    Object.assign(canvas, { width: width * SCALE, height: height * SCALE });
    canvas.style.width = `${width}px`;
    const context = canvas.getContext('2d')!;
    context.scale(SCALE, SCALE);
    context.fillStyle = 'white';
    context.fillRect(0, 0, width, height);
    paintScene(context, scene, { fonts });
    if (!here || !selection) return;
    context.transform(...here.laid.matrix as [number, number, number, number, number, number]);
    context.fillStyle = 'rgba(40, 110, 250, 0.3)';
    for (const { x, y, width: wide, height: high } of equationSelection(here.laid.layout, here.offset, selection)) context.fillRect(x, y, wide, high);
    const caret: Rect | undefined = equationCaret(here.laid.layout, { offset: here.offset, place: selection.focus });
    context.fillStyle = 'red';
    if (caret) context.fillRect(caret.x - 0.5, caret.y, 1, caret.height);
  };

  const hit = ({ offsetX, offsetY }: MouseEvent): { readonly path: Place['path']; readonly place: EquationPlace['place'] } | undefined => {
    const place = surface.placeAt(offsetX, offsetY), laid = place && surface.laidAt(place), found = laid && equationPlaceAt(laid.layout, ...transformPoint(invertMatrix(laid.matrix), offsetX, offsetY));
    return found && { path: [...place!.path, laid!.start + found.offset], place: found.place };
  };
  canvas.addEventListener('mousedown', (event) => {
    const found = hit(event);
    editor.selection = found && { path: found.path, anchor: found.place, focus: found.place };
    show();
  });
  canvas.addEventListener('mousemove', (event) => {
    const { selection } = editor, found = event.buttons ? hit(event) : undefined;
    if (!selection || !found || found.path.join() !== selection.path.join()) return;
    editor.selection = { ...selection, focus: found.place };
    show();
  });
  document.addEventListener('keydown', (event) => {
    const { selection } = editor, { key } = event, direction = KEYS[key];
    if (!selection) return;
    event.preventDefault();
    const change: MathChange | undefined = key === 'Backspace' || key === 'Delete' ? deleteText(key === 'Delete') : key.length === 1 && !event.ctrlKey ? typeText(key) : undefined;
    if (key === 'z' && event.ctrlKey) editor.undo();
    else if (direction) {
      const here = current()!, next = equationMove(here.laid.layout, { offset: here.offset, place: selection.focus }, direction);
      if (next) editor.selection = { path: [...here.text, here.laid.start + next.offset], anchor: event.shiftKey ? selection.anchor : next.place, focus: next.place };
    } else if (change) {
      const { ops, selection: after } = editEquation(editor.document, selection, isTracked ? tracking({ author: 'Ada', date: '2026-01-01T10:00:00Z' }, change) : change);
      editor.apply(ops, { selection: after, join: 'typing' });
    }
    show();
  });
  show();
  Object.assign(globalThis, {
    app: {
      said: () => (editor.selection ? toLinear(equationAt(editor.document, editor.selection.path)!) : undefined),
      selection: () => editor.selection,
      track: (on: boolean) => { isTracked = on; },
      // Where the caret would be in an equation of a text, as a point of the page: for the test to click at.
      point: (path: Place['path'], offset: number, place: EquationPlace['place']) => {
        const laid = surface.laidAt({ path, offset })!, { x, y, height } = equationCaret(laid.layout, { offset: offset - laid.start, place })!;
        return transformPoint(laid.matrix, x, y + height / 2);
      },
    },
  });
}

Object.assign(globalThis, { start });
