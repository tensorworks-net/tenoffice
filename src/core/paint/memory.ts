// What took some work to make and will be wanted again: a scene is painted many times, on every keystroke, with mostly
// the same objects in it. It is remembered with the object it was made from and goes with it, or earlier when there is
// too much: first what has not been used for longest.
interface Place {
  readonly among: WeakRef<Map<string, unknown>>; // all that is remembered with the same object
  readonly key: string;
  pixels: number;
}

// Gives what was made for the same object and key, or makes it. `weigh` says how many pixels it takes, also later on. What is
// made in `passing` will not be wanted again, and takes nobody's place.
export type Remember<T> = (of: object, key: string, make: (weigh: (pixels: number) => void) => T, passing?: boolean) => T;

const LEAST = 1024;                        // so that there are not endlessly many without any pixels

export function memory<T>(mostPixels: number | (() => number)): Remember<T> {
  const all = new WeakMap<object, Map<string, { readonly value: T; readonly place: Place }>>();
  const places = new Set<Place>();         // the one used last at the end
  let total = 0;

  function makeRoom(): void {
    const most = typeof mostPixels === 'number' ? mostPixels : mostPixels();
    for (const place of places) {
      if (total <= most) return;
      places.delete(place);
      place.among.deref()?.delete(place.key);
      total -= place.pixels;
    }
  }

  return (of, key, make, passing = false) => {
    let some = all.get(of);
    if (!some) all.set(of, some = new Map());
    const found = some.get(key);
    if (found) {
      places.delete(found.place);
      places.add(found.place);
      return found.value;
    }
    if (passing) return make(() => {});
    const place: Place = { among: new WeakRef(some), key, pixels: 0 };
    const weigh = (pixels: number): void => {
      if (!places.has(place)) return;      // had to go before it was done
      place.pixels += pixels;
      total += pixels;
      makeRoom();
    };
    places.add(place);
    weigh(LEAST);
    const value = make(weigh);
    if (places.has(place)) some.set(key, { value, place });
    return value;
  };
}

const numbers = new WeakMap<object, number>();
let last = 0;

// Tells objects apart in a key.
export function numberOf(object: object | undefined): number {
  if (!object) return 0;
  const number = numbers.get(object) ?? ++last;
  numbers.set(object, number);
  return number;
}
