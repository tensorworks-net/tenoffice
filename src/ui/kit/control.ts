// What can be put into a toolbar or a menu, described as data. An application of the library has a list of them, whoever uses it adds
// their own, and a toolbar is no more than the names of some (`toolbars.ts`). `A` is what a control works on: the interface of a
// Word document, a workbook or a presentation.
//
//   const stamp: Control<WordUi> = { id: 'stamp', label: 'Stamp', icon: ICON, run: (ui) => ui.text((document, at) => typeText(document, at, 'Paid')) };
import type { Color } from '../../core/color.ts';
import type { DrawnNames } from '../../core/fonts/pack.ts';
import type { Palette } from './colors.ts';

// How a control is to be shown now. What does not apply stays where it is and is off.
export interface Look {
  readonly off?: boolean;
  readonly on?: boolean;
  readonly value?: string;                 // what a select says, or the color of a color button, for CSS
  readonly icon?: string;                  // another icon than the usual one
  readonly tint?: string;                  // a color that is seen under the icon of a button, for CSS
  readonly gone?: boolean;                 // there is nothing here that it could ever be for, so it is not there
}

interface Described<A> {
  readonly id: string;
  readonly label: string;
  readonly icon?: string;                  // the lines of an icon in a square of 24, as in `icons`
  readonly group?: string;                 // where it is listed when toolbars are put together
  readonly words?: string;                 // others that somebody may look for it by
  // `Mod+Shift+L`; Mod is Ctrl, on a Mac Command. With `typed` the keys are only told, for the document's own input does them.
  readonly keys?: string;
  readonly typed?: true;
  readonly one?: boolean;                  // as an item's
  look?(on: A): Look;
}

export interface ButtonControl<A> extends Described<A> {
  readonly kind?: 'button';
  readonly picks?: true;                   // it opens the computer's window for files
  readonly opens?: true;                   // it opens a window, so in a menu it is nothing to tick, also while it is on
  readonly text?: true;                    // it is seen as words: its label, or what its look says
  readonly minTextWidth?: number;          // digits to leave room for when the words can change
  readonly more?: string;                  // the control that an arrow beside it opens: the kinds of bullets there are
  run(on: A, anchor: HTMLElement): unknown;
}
export interface MenuControl<A> extends Described<A> {
  readonly kind: 'menu';
  readonly text?: true;                    // its button says what its look says, as of a value that one chooses
  entries(on: A): Entries<A> | Promise<Entries<A>>;
}
// Anything: a gallery, a form, a grid to choose the size of a table from.
export interface PanelControl<A> extends Described<A> {
  readonly kind: 'panel';
  readonly width?: number;
  panel(on: A, close: () => void): Node | Promise<Node>;
}
export interface SelectControl<A> extends Described<A> {
  readonly kind: 'select';
  readonly width: number;
  readonly listWidth?: number;
  options(on: A): readonly Option[] | Promise<readonly Option[]>;
  ready?(on: A): unknown;                  // fetches what the list is going to show, as the pointer comes near
  pick(on: A, value: string): unknown;
  type?(on: A, text: string): unknown;     // for values that are not in the list
  readonly exact?: true;                   // what is typed is meant so, even if something in the list begins with it: 1, not 10
}
export interface ColorControl<A> extends Described<A> {
  readonly kind: 'color';
  readonly none?: string;                  // what no color is called: Automatic, No fill
  readonly first?: Color;                  // what the button gives before a color was taken
  palette(on: A): Palette;
  pick(on: A, color: Color | null): unknown;
}
export type Control<A> = ButtonControl<A> | MenuControl<A> | PanelControl<A> | SelectControl<A> | ColorControl<A>;

export interface Option {
  readonly value: string;
  readonly label?: string;
  readonly under?: string;                 // a heading, before the first that has it
  readonly style?: Readonly<Record<string, string | undefined>>; // so that a font or a style is seen in itself
  readonly note?: string;                  // at the right of it, an example
  readonly drawn?: { readonly name: string; readonly shape: DrawnNames[string] }; // the name that its label begins with, in a font that need not be there
}

// What is in a menu: a control by its id, `-` for a line between, or something of this menu's own.
export type Entry<A> = string | Item<A> | { readonly heading: string } | { readonly node: () => Node };
export type Entries<A> = readonly (Entry<A> | false | undefined)[];
export interface Item<A> {
  readonly label: string;
  readonly icon?: string;
  readonly note?: string;
  readonly off?: boolean;
  readonly on?: boolean;                   // told of what is turned on and off, which has a box to tick
  readonly one?: boolean;                  // one of several, which another takes the place of: its color says that it is on, without a box
  readonly picks?: true;
  readonly run?: (on: A, anchor: HTMLElement) => unknown;
  readonly menu?: Entries<A> | (() => Entries<A> | Promise<Entries<A>>);
}

export type Controls<A> = ReadonlyMap<string, Control<A>>;
export const controlsOf = <A>(...lists: readonly (readonly Control<A>[])[]): Map<string, Control<A>> => new Map(lists.flat().map((control) => [control.id, control]));

// How a control looks, also if asking it fails: a document may be in a state that a button did not think of, and must not lose its toolbar.
export function lookOf<A>(control: Control<A>, on: A): Look {
  try { return control.look?.(on) ?? {}; } catch { return { off: true }; }
}
