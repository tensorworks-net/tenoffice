// Forms to be filled in (ISO 32000-1, 12.7). A field has its value, and one or several widgets on the pages, each with a picture of
// itself: what the page shows without a form. A program in which somebody writes in it draws a new one.
import { standardFont } from './standard-fonts.ts';
import type { Field, Rect } from '../scene.ts';
import { rectangle } from './paint.ts';
import { name, type Name, number, numbers, type PdfDictionary, type PdfFile, type PdfValue, type Ref } from './file.ts';
import type { Element } from './structure.ts';
import type { PdfFonts } from './text.ts';

export interface PlacedField {
  readonly field: Field;
  readonly bounds: Rect;                   // on the page, from the bottom
  readonly look: Ref;                      // as it is now
  readonly other?: Ref;                    // a box or a button: as it is otherwise
  readonly element?: Element;
}

interface Widget { readonly ref: Ref; readonly dictionary: PdfDictionary; readonly on: Name; readonly checked?: boolean }

const REQUIRED = 1 << 1, LINES = 1 << 12, ALWAYS_ONE = 1 << 14, RADIO = 1 << 15, LIST = 1 << 17, OPEN = 1 << 18;
const PRINTED = 4, OFF = name('Off'), YES = name('Yes');

export class Forms {
  readonly #fields = new Map<string, { readonly field: Field; readonly widgets: Widget[] }>();
  readonly #fonts = new Map<string, Ref>();

  // The annotation that shows it. `number` is what the structure knows it by.
  add({ field, bounds, look, other }: PlacedField, ref: Ref, page: Ref, number: number | undefined): Ref {
    // Points in a name would make it a field within a field. Those of one name are one field, if they are of one kind.
    const plain = field.name.replaceAll('.', '_') || 'Field';
    let title = plain;
    for (let i = 2; this.#fields.has(title) && this.#fields.get(title)!.field.kind !== field.kind; i++) title = `${plain} ${i}`;
    let known = this.#fields.get(title);
    if (!known) this.#fields.set(title, known = { field, widgets: [] });
    const { kind, checked } = field, isSwitch = kind === 'checkbox' || kind === 'radio', on = kind === 'radio' ? name(`Choice${known.widgets.length + 1}`) : YES;
    known.widgets.push({ ref, on, checked, dictionary: {
      Type: name('Annot'), Subtype: name('Widget'), Rect: rectangle(bounds), F: PRINTED, P: page, StructParent: number,
      AP: { N: isSwitch ? { [checked ? on.name : 'Off']: look, [checked ? 'Off' : on.name]: other } : look },
      AS: isSwitch ? (checked ? on : OFF) : undefined, MK: {},
    } });
    return ref;
  }

  // Writes them, and gives what the catalog says of them.
  finish(file: PdfFile, fonts: PdfFonts): PdfDictionary | undefined {
    if (!this.#fields.size) return undefined;
    const all = Array.from(this.#fields, ([title, { field, widgets }]) => {
      const own: PdfDictionary = { T: title, TU: field.label || title, ...this.#about(field, widgets, fonts) }, [first] = widgets;
      if (widgets.length === 1) return file.add({ ...first!.dictionary, ...own }, first!.ref);
      const parent = file.reserve();
      for (const { ref, dictionary } of widgets) file.add({ ...dictionary, Parent: parent }, ref);
      return file.add({ ...own, Kids: widgets.map(({ ref }) => ref) }, parent);
    });
    return { Fields: all, DR: { Font: Object.fromEntries(this.#fonts) } };
  }

  #about(field: Field, widgets: readonly Widget[], fonts: PdfFonts): PdfDictionary {
    const { kind, value = '', required, choices = [], open, lines, longest } = field, flags = required ? REQUIRED : 0;
    switch (kind) {
      case 'checkbox': case 'radio':
        return { FT: name('Btn'), Ff: flags | (kind === 'radio' ? RADIO | ALWAYS_ONE : 0), V: widgets.find(({ checked }) => checked)?.on ?? OFF };
      case 'choice': {
        const chosen = choices.find(({ text }) => text === value);
        return { FT: name('Ch'), Ff: flags | LIST | (open ? OPEN : 0), V: chosen?.value ?? value, Opt: choices.map(({ text, value = text }): PdfValue => (value === text ? text : [value, text])), DA: this.#letters(field, fonts) };
      }
      case 'text': return { FT: name('Tx'), Ff: flags | (lines ? LINES : 0), V: value, MaxLen: longest, DA: this.#letters(field, fonts) };
    }
  }

  // How what is written will look: in one of the fonts that every program has, for that in the file has only the letters it shows.
  #letters({ font = { family: 'Helvetica', size: 11 }, color: [red, green, blue] = [0, 0, 0, 1] }: Field, fonts: PdfFonts): string {
    const own = standardFont(font).name.replace('-', '');
    if (!this.#fonts.has(own)) this.#fonts.set(own, fonts.standard(standardFont(font).name));
    return `/${own} ${number(font.size)} Tf ${numbers(red / 255, green / 255, blue / 255)} rg`;
  }
}
