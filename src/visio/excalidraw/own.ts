// What a drawing of Excalidraw says beyond what a drawing here can: it goes along as text, the document's in the document and each
// element with its shape, and comes back out when it is written. Copies of shapes have it too, and anybody may have written it.
import type { SheetView } from '../resolve/sheets.ts';
import type { VisioDocument } from '../model.ts';
import { isRecord, type Raw } from './elements.ts';

export interface OwnShape {
  readonly shape: string;                  // the id that the shape had. Another one now: it is a copy
  readonly at: number;                     // where the element stood in the file
  readonly element: Raw;
  readonly label?: { readonly at: number; readonly element: Raw }; // the text in it
  readonly groups?: readonly string[];     // those of its groups that are groups here as well, from the inside out
  readonly in?: string;                    // the frame that it is in here as well
  readonly held?: readonly string[];       // the ends that hold on to something here as well, and how: see `holdText`
  readonly media?: string;                 // the picture that it had here
}
export interface OwnGroup { readonly shape: string; readonly group: string }

// `file` is as it was there. With `media` it is among that of the document, and with `header` its `dataURL`, null here, is made of that.
export interface OwnPicture { readonly file: unknown; readonly media?: string; readonly header?: string }

export interface OwnFile {
  readonly file: Raw;                      // all of the file but its elements and pictures
  readonly color?: string;                 // that of the board, as it was read
  readonly rest?: readonly { readonly at: number; readonly element: unknown }[]; // elements that are not to be seen, such as deleted ones
  readonly files?: Readonly<Record<string, OwnPicture>>; // pictures by their ids there
  readonly loose?: readonly string[];      // ids that elements speak of and that none has, or more than one
}

function read(text: string | undefined): Raw | undefined {
  if (text === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return isRecord(value) ? value : undefined;
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof RangeError) return undefined;
    throw error;
  }
}

const isPlace = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0, isWord = (value: unknown): value is string => typeof value === 'string', words = (value: unknown): readonly string[] | undefined => (Array.isArray(value) && value.every(isWord) ? value : undefined);

const isPicture = (value: unknown): value is OwnPicture => isRecord(value) && 'file' in value && (value['media'] === undefined || isWord(value['media'])) && (value['header'] === undefined || isWord(value['header']));

// How an end of a line holds on to a shape, but not to which one.
export const holdText = (end: string, site = '', stand = ''): string => `${end} ${site} ${stand}`;

export function ownOf(view: SheetView): OwnShape | undefined {
  const own = read(view.shape?.own);
  if (!own || !isWord(own['shape']) || !isPlace(own['at']) || !isRecord(own['element'])) return undefined;
  const label = own['label'], groups = words(own['groups']), held = words(own['held']);
  return {
    shape: own['shape'], at: own['at'], element: own['element'], ...(isRecord(label) && isPlace(label['at']) && isRecord(label['element']) && { label: { at: label['at'], element: label['element'] } }),
    ...(groups && { groups }), ...(held && { held }), ...(isWord(own['in']) && { in: own['in'] }), ...(isWord(own['media']) && { media: own['media'] }),
  };
}
export function ownGroupOf(view: SheetView): OwnGroup | undefined {
  const own = read(view.shape?.own);
  return own && isWord(own['group']) && isWord(own['shape']) ? { shape: own['shape'], group: own['group'] } : undefined;
}
export function ownFileOf({ own: text }: VisioDocument): OwnFile {
  const own = read(text), rest = own?.['rest'], files = own?.['files'], loose = words(own?.['loose']);
  return {
    file: isRecord(own?.['file']) ? own['file'] : {}, ...(isWord(own?.['color']) && { color: own['color'] }),
    ...(Array.isArray(rest) && { rest: rest.filter((one): one is { at: number; element: unknown } => isRecord(one) && isPlace(one['at']) && 'element' in one) }),
    ...(isRecord(files) && { files: Object.fromEntries(Object.entries(files).filter((one): one is [string, OwnPicture] => isPicture(one[1]))) }), ...(loose && { loose }),
  };
}
