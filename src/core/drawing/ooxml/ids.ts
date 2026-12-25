// Ids of drawings. Files number them, for each part anew and often more than once in one; in a document they are text and
// unique. The number stands at the end of the id, behind the scope ('256:4'), and goes back into the file if it is free.
import { isElement, type XmlElement } from '../../package/xml.ts';
import { number } from './values.ts';

const LARGEST = 0x7fffffff;

export class ShapeIds {
  readonly #scope: string;
  readonly #ids = new Map<XmlElement, string>();
  #free: number;

  // All drawings under `root`. A number that was seen before, and 0, is replaced by one that nothing has. `names` are for
  // those that go by another id than that of their properties.
  constructor(root: XmlElement, scope = '', names: ReadonlyMap<XmlElement, string> = new Map()) {
    this.#scope = scope;
    const found = propertiesIn(root);
    const seen = new Set<number>();
    this.#free = found.reduce((most, element) => Math.max(most, numberOf(element) ?? 0), 0) % LARGEST;
    for (const element of found) {
      let id = numberOf(element);
      if (id === undefined || seen.has(id)) id = ++this.#free;
      seen.add(id);
      this.#ids.set(element, scope + (names.get(element) ?? id));
    }
  }

  // `properties` is the element that has the id: *:cNvPr or wp:docPr.
  of(properties: XmlElement): string {
    return this.#ids.get(properties) ?? this.refer(properties.attributes['id'] ?? '0');
  }

  // For a drawing that has none in the file.
  another(): string {
    return this.#scope + ++this.#free;
  }

  // The drawing that a number in the file means.
  refer(id: string): string {
    return this.#scope + (number(id) ?? id);
  }
}

function numberOf(element: XmlElement): number | undefined {
  const id = number(element.attributes['id']);
  return id !== undefined && Number.isInteger(id) && id > 0 && id <= 0xffffffff ? id : undefined;
}

// Goes through every element of a part, so it is made for speed.
function propertiesIn(element: XmlElement, found: XmlElement[] = []): XmlElement[] {
  for (const inner of element.children) {
    if (!isElement(inner)) continue;
    if (/(?:^|:)(?:cNvPr|docPr)$/.test(inner.name)) found.push(inner);
    else if (inner.children.length && !/(?:^|:)(?:txBody|spPr)$/.test(inner.name)) propertiesIn(inner, found);
  }
  return found;
}

// Numbers for a part that is being written. All ids there are given first, so that the ones a file had stay.
export class ShapeNumbers {
  readonly #numbers = new Map<string, number>();
  readonly #used: Set<number>;
  #next = 1;

  constructor(ids: Iterable<string>, reserved: Iterable<number> = []) {
    this.#used = new Set(reserved);
    const later: string[] = [];
    for (const id of ids) {
      const wanted = Number(/(?:^|\D)(\d{1,10})$/.exec(id)?.[1] ?? NaN);
      if (wanted > 0 && wanted <= LARGEST && !this.#used.has(wanted)) this.#take(id, wanted);
      else later.push(id);
    }
    for (const id of later) this.write(id);
  }

  write(id: string): number {
    const known = this.#numbers.get(id);
    if (known !== undefined) return known;
    while (this.#used.has(this.#next)) this.#next++;
    return this.#take(id, this.#next);
  }

  #take(id: string, value: number): number {
    this.#numbers.set(id, value);
    this.#used.add(value);
    return value;
  }
}
