// The additions of later versions, which stand in "binary tags" with the version's name so that older ones pass them
// over: '___PPT9' for 2000, '___PPT10' for 2002, '___PPT12' for 2007.
import { findRecord, readUtf16, records, type OleRecord } from '../../core/ole/records.ts';
import { T } from './names.ts';

export type Version = 9 | 10 | 11 | 12;

// The records that a version has added to a document, a slide or a shape. `list` is what these consist of.
export function added(list: readonly OleRecord[], version: Version): readonly OleRecord[] {
  for (const tags of list) {
    if (tags.type !== T.ProgTags) continue;
    for (const tag of records(tags)) {
      if (tag.type !== T.ProgBinaryTag) continue;
      const parts = records(tag), name = findRecord(parts, T.String), data = findRecord(parts, T.BinaryTagData);
      if (name && data && readUtf16(name.data) === `___PPT${version}`) return records(data);
    }
  }
  return [];
}

export const stringAt = (list: readonly OleRecord[], instance: number): string | undefined => {
  const found = findRecord(list, T.String, instance);
  return found && readUtf16(found.data);
};
