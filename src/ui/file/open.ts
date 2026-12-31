// Reads another file, for something to be done with it in the document that is open: compared with it, or its rows put into it.
import { type AnyDocument, DocumentError, read } from '../../index.ts';
import type { Kit } from '../kit/flyout.ts';
import { ask } from '../kit/form.ts';

type Of<K extends AnyDocument['kind']> = Extract<AnyDocument, { kind: K }>;
export interface OtherFile<K extends AnyDocument['kind'] = AnyDocument['kind']> { readonly name: string; readonly document: Of<K> }

const WANTED = { word: 'This is no text document', sheets: 'This is no spreadsheet' } as const;

// Nothing if it is no such file, which is said, or nobody knows its password.
export async function openOther<K extends keyof typeof WANTED>(kit: Kit, kind: K, file: File): Promise<OtherFile<K> | undefined> {
  const data = new Uint8Array(await file.arrayBuffer()), { name } = file;
  let password: string | undefined;
  for (;;) {
    try {
      const document = await read(data, { name, ...(password !== undefined && { password }) });
      if (document.kind === kind) return { name, document: document as Of<K> };
      kit.say(WANTED[kind], 'error');
      return undefined;
    } catch (error) {
      if (!(error instanceof DocumentError)) throw error;
      if (error.reason !== 'password') { kit.say(error.reason === 'unsupported' ? error.message : 'This file cannot be read', 'error'); return undefined; }
      const wasWrong = password !== undefined, given = await ask(kit, name, { fields: { password: { kind: 'password', label: wasWrong ? 'Another password' : 'Password' } }, done: 'Open', width: 340 });
      if (!given) return undefined;
      ({ password } = given);
    }
  }
}
