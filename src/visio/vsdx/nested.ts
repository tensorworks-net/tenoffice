// Some third-party writers replace a nested group's Master with the ID of its master's root
// shape in MasterShape. On timelines this makes every tick a copy of the entire timeline.
// Only repair an impossible reference to the enclosing group's own root. We need an unambiguous
// name, root ID and list of child shapes. Unnamed repetitions must agree with a named sibling.
import type { Warning } from '../../core/document/document.ts';
import type { Master, VisioShape } from '../model.ts';

type Repair = (parent: string, shapes: VisioShape[]) => void;

function layout(group: VisioShape, original: boolean): string {
  return JSON.stringify([original ? group.id : group.masterShape, group.shapes?.map((shape) => [original ? shape.id : shape.masterShape, shape.type])]);
}

export function nestedMasters(masters: readonly Master[], warn: (warning: Warning) => void): Repair {
  const roots = new Map<string, string>(), named = new Map<string, Master | null>();
  for (const master of masters) {
    const group = master.shapes[0];
    if (master.shapes.length !== 1 || group?.type !== 'group') continue;
    roots.set(master.id, group.id);
    for (const name of new Set([master.name, master.universalName])) if (name) named.set(name, named.has(name) ? null : master);
  }
  const layouts = new Map<Master, string>();
  return (parent, shapes) => {
    const root = roots.get(parent);
    if (root === undefined) return;
    const broken = (shape: VisioShape): boolean => shape.master === undefined && shape.masterShape === root && shape.type === 'group' && !!shape.shapes?.length && !shape.deleted;
    if (!shapes.some(broken)) return;
    const groups = new Map<string, Master | null>();
    for (const shape of shapes) {
      if (!broken(shape)) continue;
      const name = shape.universalName ?? shape.name;
      if (!name) continue;
      const key = layout(shape, false);
      const master = named.has(name) ? named.get(name) : (name.endsWith('.' + shape.id) ? named.get(name.slice(0, -shape.id.length - 1)) : undefined);
      if (master && !layouts.has(master)) layouts.set(master, layout(master.shapes[0]!, true));
      groups.set(key, master && master.id !== parent && layouts.get(master) === key && (!groups.has(key) || groups.get(key) === master) ? master : null);
    }
    for (const [i, shape] of shapes.entries()) {
      if (!broken(shape)) continue;
      const master = groups.get(layout(shape, false));
      if (!master) continue;
      const { masterShape: _, ...rest } = shape;
      shapes[i] = { ...rest, master: master.id };
      warn({ message: 'Recovered the master of a nested group', where: shape.id });
    }
  };
}
