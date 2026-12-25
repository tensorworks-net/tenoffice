// Word's fields: `mso-element: field-begin`, the instruction, `field-separator`, the result, `field-end`. Those within an
// instruction become part of it, in the way the model has them.
import type { FieldStart } from '../model.ts';
import type { Flow } from './flow.ts';

interface OpenField {
  instruction: string;
  isResult: boolean;                       // the instruction is over
}

export class Fields {
  readonly #open: OpenField[] = [];

  // The outermost field whose instruction is being read.
  get #collecting(): OpenField | undefined { return this.#open.find(({ isResult }) => !isResult); }

  // Whether the text is part of an instruction, and so not seen.
  take(text: string): boolean {
    const field = this.#collecting;
    if (field) field.instruction += text.replace(/[\s\u00a0]+/g, ' ');
    return field !== undefined;
  }
  get isTaking(): boolean { return this.#collecting !== undefined; }

  mark(kind: string, flow: Flow): void {
    if (kind === 'field-begin') {
      this.take('\x13');
      this.#open.push({ instruction: '', isResult: false });
      return;
    }
    const field = this.#open.at(-1);
    if (!field) return;
    const around = this.#open.slice(0, -1).find(({ isResult }) => !isResult);
    if (!field.isResult) {
      if (!around) flow.marker({ type: 'fieldStart', instruction: field.instruction.trim() } as FieldStart);
      field.isResult = true;
    }
    if (kind === 'field-separator') { if (around) around.instruction += '\x14'; return; }
    this.#open.pop();
    if (around) around.instruction += '\x15';
    else flow.marker({ type: 'fieldEnd' });
  }

  // Those that a damaged page leaves open.
  finish(flow: Flow): void {
    while (this.#open.length) this.mark('field-end', flow);
  }
}
