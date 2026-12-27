// Compare only opaque bytes and the link from the main part. Never load or execute a project.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Package } from '../../src/core/package/opc.ts';

export const permitsVba = (format: string) => /^(?:do[ct]m|xl[st]m|xlsb|p(?:pt|ot|ps)m)$/.test(format);

export function projects(bytes: Uint8Array): string[] {
  const file = Package.read(bytes);
  const main = file.related('', 'officeDocument');
  const project = main && file.related(main, 'vbaProject');
  const parts = file.names.filter((name) => /^application\/vnd\.ms-office\.vbaProject/i.test(file.type(name)));
  if (parts.length || project) {
    assert.ok(project && parts.includes(project), 'VBA project is not linked from the main Office part');
  }
  return parts.map((name) => {
    const digest = createHash('sha256').update(file.data(name)!).digest('hex');
    return [name === project ? 'main' : 'other', file.type(name), digest].join(' ');
  }).sort();
}
