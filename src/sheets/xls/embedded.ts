// Embedded documents. Each is a storage of its own; one that is a zip file itself, as those of Office 2007 and later are, is
// a stream in it, and the storage says by its class which program it is of.
import type { Media } from '../../core/document/document.ts';
import { hasStream, isCfb, readCfb, readStream, writeCfb, type CfbSource, type CfbStorage } from '../../core/package/cfb.ts';

const PACKAGE = 'Package', TYPES = 'application/vnd.openxmlformats-officedocument.';
const KNOWN: readonly { readonly program: RegExp; readonly type: string; readonly clsid: string }[] = [
  { program: /^Excel\.Sheet\.12/i, type: `${TYPES}spreadsheetml.sheet`, clsid: '00020830-0000-0000-C000-000000000046' },
  {
    program: /^Excel\.SheetMacroEnabled/i, type: 'application/vnd.ms-excel.sheet.macroEnabled.12',
    clsid: '00020832-0000-0000-C000-000000000046',
  },
  {
    program: /^Excel\.SheetBinary/i, type: 'application/vnd.ms-excel.sheet.binary.macroEnabled.12',
    clsid: '00020833-0000-0000-C000-000000000046',
  },
  { program: /^Word\.Document\.12/i, type: `${TYPES}wordprocessingml.document`, clsid: 'F4754C9B-64F5-4B40-8AF4-679732AC0607' },
  {
    program: /^PowerPoint\.Show\.12/i, type: `${TYPES}presentationml.presentation`, clsid: 'CF4F55F4-8F87-4D47-80BB-5808164BB3F8',
  },
  { program: /^PowerPoint\.Slide\.12/i, type: `${TYPES}presentationml.slide`, clsid: '048EB43E-2059-422F-95E0-557DA96038AF' },
];

export function readEmbedded(storage: CfbStorage, program = ''): Media {
  const content = hasStream(storage, PACKAGE) ? readStream(storage, PACKAGE) : undefined;
  return content ? { type: KNOWN.find((one) => one.program.test(program))?.type ?? `${TYPES}package`, data: content }
    : { type: `${TYPES}oleObject`, data: writeCfb(storage) };
}

export function writeEmbedded(data: Uint8Array, program: string): CfbSource {
  if (isCfb(data)) return readCfb(data);
  const clsid = KNOWN.find((one) => one.program.test(program))?.clsid;
  return { ...(clsid && { clsid }), entries: [[PACKAGE, data]] };
}
