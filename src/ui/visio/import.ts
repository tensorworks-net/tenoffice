// Bringing drawings in: from a file, or a flowchart as it is written for Mermaid. They go into the middle of what is seen, or beside
// all that is there already.
import { DocumentError } from '../../core/error.ts';
import { boxOfMade, INCOMING, incomingFile, incomingFlow, putBeside, type Incoming } from '../../visio/input/incoming.ts';
import { chooseFile } from '../drawing/controls.ts';
import { ask } from '../kit/form.ts';
import type { ChartUi } from './ui.ts';

function put(ui: ChartUi, incoming: Incoming): void {
  const { path, view } = ui;
  let ids: ReadonlySet<string> | undefined;
  ui.input.run((drawing) => { const made = putBeside(incoming, drawing, path, view.middle); ids = new Set(made.ids); return made; });
  const box = ids && boxOfMade(ui.document, path, ids);
  if (box) ui.bring(box);
  ui.focus();
}
const problemOf = (error: unknown): string => {
  if (!(error instanceof DocumentError)) throw error;
  return error.reason === 'unsupported' ? error.message : 'This file cannot be read';
};

export async function importFile(ui: ChartUi): Promise<void> {
  const file = await chooseFile(INCOMING);
  if (!file) return;
  try { put(ui, await incomingFile(new Uint8Array(await file.arrayBuffer()), file.name, { presets: ui.presets })); } catch (error) { ui.kit.say(problemOf(error)); }
}

const EXAMPLE = 'flowchart TD\n  A[Start] --> B{Ready?}\n  B -->|yes| C[Go]\n  B -->|no| A';
export async function importMermaid(ui: ChartUi): Promise<void> {
  let incoming: Incoming | undefined;
  const { isMermaid } = await import('../../visio/mermaid/read.ts'), given = await ask(ui.kit, 'Mermaid flowchart', {
    fields: { text: { kind: 'text', label: 'Flowchart', long: 10, hint: EXAMPLE } }, done: 'Insert', width: 420,
    check: ({ text }) => (text.trim() && !isMermaid(text) ? 'It begins with \u201cflowchart\u201d or \u201cgraph\u201d' : undefined),
  });
  if (!given?.text.trim()) return;
  try { incoming = await incomingFlow(given.text, { presets: ui.presets }); } catch (error) { ui.kit.say(problemOf(error)); return; }
  put(ui, incoming);
}
