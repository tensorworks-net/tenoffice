import type { Presentation, Section } from './model.ts';

// Which slides belong to which section when each slide stands where it stands now. A slide that is in no section, or in
// one that would tear another apart, belongs to that of the slide before it. `wanted` says so for some that have moved.
export function arranged({ slides, sections = [] }: Pick<Presentation, 'slides' | 'sections'>, wanted: ReadonlyMap<string, number> = new Map()): readonly Section[] {
  const said = new Map<string, number>();
  for (const [i, section] of sections.entries()) for (const id of section.slides) if (!said.has(id)) said.set(id, i);
  const lists = sections.map((): string[] => []);
  let current = 0;
  for (const { id } of slides) {
    current = Math.max(current, wanted.get(id) ?? said.get(id) ?? 0);
    lists[current]?.push(id);
  }
  return sections.map((section, i) => ({ ...section, slides: lists[i]! }));
}
