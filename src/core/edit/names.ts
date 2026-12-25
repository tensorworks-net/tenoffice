// What the things in a document are called, whatever happens around them, and where what has such a name is now. A name
// says how something came to be there: with the document, as its element or property, or by an operation (change.ts).
import { get, type Path } from '../document/op.ts';
import { isRichText } from '../text/text.ts';
import { bornId, elementId, isPlainObject, parseId, propertyId, type ObjectId } from './change.ts';
import type { Kind, Place } from './check.ts';
import { LIST, TEXT } from './elements.ts';
import type { Grids, Location } from './grids.ts';
import type { History } from './history.ts';
import { BASE, type Id } from './sequence.ts';
import { elementOf, whereShown, type Entry, type Holder, type Order, type Register } from './state.ts';

// What a replica has.
interface Values {
  readonly root: Holder;
  readonly orders: ReadonlyMap<ObjectId, Order>;
  readonly registers: ReadonlyMap<ObjectId, Register>;
  history(): History;
  grids(): Grids | undefined;
}

// A location while it is being put together.
interface Way {
  readonly holder: Holder;
  readonly path: (string | number)[];
}

export class Names {
  readonly #values: Values;

  constructor(values: Values) {
    this.#values = values;
  }

  // ---- from places to identities ----

  identify(path: Path): ObjectId {
    let id: ObjectId = '';
    let value: unknown = this.#values.root.value;
    for (const key of path) {
      if (typeof key === 'number' && (Array.isArray(value) || isRichText(value))) id = this.#elementAt(id, key);
      else {
        id = propertyId(id, String(key));
        const current = this.#values.registers.get(id)?.current;
        if (current?.by) id = bornId(current.id);
      }
      value = get(value, [key]);
    }
    return id;
  }

  #elementAt(object: ObjectId, index: number): ObjectId {
    const order = this.#values.orders.get(object);
    if (!order) return elementId(object, [BASE, index]);
    const { run, offset } = order.sequence.at(index), { client, counter } = elementOf(run);
    return elementId(object, [client, counter + offset]);
  }

  // ---- from identities to places ----

  locate(id: ObjectId): Location {
    return this.#locate(id);
  }

  #locate(id: ObjectId): Way {
    const parsed = parseId(id);
    if (parsed.type === 'document') return { holder: this.#values.root, path: [] };
    if (parsed.type === 'property') {
      const register = this.#values.registers.get(id);
      return register
        ? this.#locateEntry(parsed.object, parsed.key, register, register.entries[0]!)
        : this.#inside(parsed.object, parsed.key);
    }
    if (parsed.type === 'element') return this.#locateElement(parsed.object, [BASE, parsed.index]);
    const op = this.#values.history().opOf(parsed.id);
    if ('key' in op) {
      const register = this.#values.registers.get(propertyId(op.object, op.key))!;
      const own = register.entries.find(({ id: [client, counter] }) => client === parsed.id[0] && counter === parsed.id[1])!;
      return this.#locateEntry(op.object, op.key, register, own);
    }
    if ('insert' in op || 'write' in op) return this.#locateElement(op.object, parsed.id);
    throw new TypeError(`${id} is not a value`);
  }

  #locateEntry(object: ObjectId, key: string, register: Register, entry: Entry): Way {
    return entry === register.current ? this.#inside(object, key) : { holder: entry, path: [] };
  }

  #locateElement(object: ObjectId, element: Id): Way {
    const order = this.#values.orders.get(object);
    if (!order) return this.#inside(object, element[1]);
    const { run, offset } = order.sequence.find(element), shown = whereShown(run);
    return shown ? this.#inside(object, order.sequence.indexOf(shown) + offset) : { holder: run, path: [offset] };
  }

  #inside(object: ObjectId, key: string | number): Way {
    const way = this.#locate(object);
    way.path.push(key);
    return way;
  }

  // What a stranger names may be nothing at all.
  locateIfKnown(object: ObjectId): Location | undefined {
    try {
      return this.locate(object);
    } catch {
      return undefined;
    }
  }

  // Looked at from the document down, step by step, so that nothing can be reached under a second name (the third of a
  // record), nor the inside of what is only whole: the blocks of a text, whatever a grid is made of.
  kindOf(object: ObjectId): Kind | undefined {
    const order = this.#values.orders.get(object);
    if (order) return order.elements === TEXT ? 'text' : order.elements === LIST ? 'list' : 'rows';
    const parsed = parseId(object), around = 'object' in parsed ? this.kindOf(parsed.object) : undefined;
    if (parsed.type === 'property') {
      if (around === 'grid') return this.#values.grids()!.axis(parsed.object, parsed.key) && 'rows';
      if (around !== 'object' && around !== 'text') return undefined;
    } else if (parsed.type === 'element' && around !== 'list' && around !== 'text') return undefined;
    const location = this.locateIfKnown(object);
    if (!location) return undefined;

    const value = get(location.holder.value, location.path);
    const born = parsed.type === 'born' ? this.#values.history().opOf(parsed.id) : undefined;
    // `blocks` make a text of what has them, so they are neither made nor changed by themselves.
    const key = parsed.type === 'property' ? parsed.key : born && 'key' in born ? born.key : undefined;
    if (key === 'blocks' && (around === 'text' || value === undefined)) return undefined;
    if (isRichText(value)) return 'text';
    if (Array.isArray(value)) return 'list';
    if (isPlainObject(value)) return 'object';
    if (value === undefined) return key === undefined ? undefined : 'nothing'; // and may become a list
    return typeof value === 'object' && value !== null && !(value instanceof Uint8Array) && this.#values.grids() ? 'grid' : 'value';
  }

  placeOf(object: ObjectId): Place {
    const names: string[] = [];
    for (let parsed = parseId(object); parsed.type !== 'document'; ) {
      const from = parsed.type === 'born' ? this.#values.history().opOf(parsed.id) : parsed;
      if ('undo' in from) break;
      names.push('key' in from ? from.key : '*');
      parsed = parseId(from.object);
    }
    return names.reverse();
  }

  isInText(object: ObjectId): boolean {
    const parsed = parseId(object);
    if (parsed.type === 'element') return this.kindOf(parsed.object) === 'text';
    return parsed.type === 'born' && 'write' in this.#values.history().opOf(parsed.id);
  }
}
