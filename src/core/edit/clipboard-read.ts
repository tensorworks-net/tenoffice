// Reads the drawings that `withDrawings` puts on the clipboard. The check of all that can be in one is large, so this is loaded for it.
import { fromBase64 } from '../base64.ts';
import { VERSION, type DrawingClip } from './clipboard.ts';
import { chartsOf } from './shapes/chart.ts';
import { DOCUMENT } from './shapes/document.ts';
import { drawingsOf, EFFECTS, EMBEDS, FILL, LINE } from './shapes/drawing.ts';
import { listOf, NEVER } from './shapes/shape.ts';
import { charactersOf, paragraphsOf, textOf } from './shapes/text.ts';

const characters = charactersOf(FILL, LINE, EFFECTS), paragraphs = paragraphsOf(NEVER, NEVER), TEXTS = { characters, paragraphs, text: textOf(characters, paragraphs, EMBEDS) };
const DRAWINGS = listOf(drawingsOf(TEXTS, chartsOf(TEXTS)));

// Any page can put something on the clipboard that says it is of this type. Undefined if it is not what a document may have in it.
export function readDrawings(source: string): DrawingClip | undefined {
  try {
    const { tenoffice, drawings, media = {} } = JSON.parse(source) as DrawingClip & { readonly tenoffice?: unknown }; // or so it says
    const files: DrawingClip['media'] = Object.fromEntries(Object.entries(media).map(([id, file]) => [id, { ...file, data: fromBase64(String(file.data)) }]));
    if (tenoffice !== VERSION || !DRAWINGS.is(drawings) || !drawings.length || !drawings.every(({ frame }) => frame) || !DOCUMENT.media.is(files)) return undefined;
    return { drawings, media: files };
  } catch {
    return undefined;
  }
}
