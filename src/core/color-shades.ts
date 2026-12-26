// Lighter and darker colors of a theme, as Office's applications compute them: hue, luminance and saturation, of which only the
// luminance changes. PowerPoint does it with fractions (`lumMod` in color.ts), Excel and Word with whole numbers, each in its
// own way, and so the same shade of a color is not quite the same in all three. Nowhere documented: found in what they write.
type Rgb = readonly [red: number, green: number, blue: number]; // 0–255

interface Way {
  readonly steps: number;                                     // that hue, luminance and saturation have
  readonly divide: (value: number, by: number) => number;
  readonly turn: (from: number, to: number, most: number, range: number) => number; // from a channel to another, a sixth of the circle at most
}

const { floor, max, min, round, trunc } = Math;
const nearest = (value: number, by: number): number => floor((value + floor(by / 2)) / by);
const cut = (value: number, by: number): number => floor(value / by);

// As in the dialog of Windows (ColorRGBToHLS).
const EXCEL: Way = { steps: 240, divide: nearest, turn: (from, to, most, range) => nearest((most - from) * 40, range) - nearest((most - to) * 40, range) };
const WORD: Way = { steps: 1530, divide: cut, turn: (from, to, _, range) => trunc(((to - from) * 255) / range) };

// `tint` from -1, black, to 1, white: ECMA-376-1 18.8.3 has the formula. Files say 0.7999816888943144 for 0.8.
export function excelTint(color: Rgb, tint: number): Rgb {
  const rest = 1 - Math.abs(tint) + 1e-9; // 1 - 0.8 is a little less than 0.2
  return withLight(EXCEL, color, (light, steps) => floor(light * rest) + (tint < 0 ? 0 : steps - floor(steps * rest)));
}

// `share` of the color that stays, 0–1, the rest being white or black: w:themeTint and w:themeShade, which are of 255.
export const wordTint = (color: Rgb, share: number): Rgb =>
  withLight(WORD, color, (light, steps) => cut(light * round(share * 255), 255) + steps - cut(steps * round(share * 255), 255));
export const wordShade = (color: Rgb, share: number): Rgb => withLight(WORD, color, (light) => cut(light * round(share * 255), 255));

function withLight({ steps, divide, turn }: Way, color: Rgb, change: (light: number, steps: number) => number): Rgb {
  const [red, green, blue] = color, most = max(...color), least = min(...color), sum = most + least, range = most - least, third = steps / 3;
  const hue = !range ? 0 : red === most ? turn(blue, green, most, range) : green === most ? third + turn(red, blue, most, range) : 2 * third + turn(green, red, most, range);
  const saturation = range && divide(range * steps, sum <= 255 ? sum : 510 - sum), light = change(divide(sum * steps, 510), steps);

  const high = 2 * light <= steps ? divide(light * (steps + saturation), steps) : light + saturation - divide(light * saturation, steps), low = 2 * light - high;
  const channel = (turned: number): number => {
    const at = (turned + steps) % steps, beside = min(at, 2 * third - at); // how far into the four sixths in which there is any of it
    const amount = beside <= 0 ? low : beside < steps / 6 ? low + divide((high - low) * beside, steps / 6) : high;
    return min(255, max(0, divide(amount * 255, steps)));
  };
  return [channel(hue + third), channel(hue), channel(hue - third)];
}
