// In what way a part of a formula is set: how large, with its limits above or beside, squeezed or not. That changes on the
// way down into the parts, as TeX has it with its styles. What stays the same everywhere is the `Env`.
import type { Fonts } from '../../fonts/fonts.ts';
import type { MathConstant } from '../../fonts/math.ts';
import { child } from '../../package/xml.ts';
import type { CharacterProps } from '../../text/properties.ts';
import type { TextStyle } from '../../text/layout.ts';
import { readLook, trackedLook } from '../look.ts';
import type { MathNode, MathRun, Row, Structure } from '../model.ts';
import type { MathSettings } from '../settings.ts';
import { faceOf, type Face } from './face.ts';

export interface Env {
  readonly fonts: Fonts;
  readonly face: Face;                     // for the signs and letters of mathematics
  readonly base: TextStyle;                // of the equation as a whole
  readonly styleOf: (look: CharacterProps) => TextStyle | undefined; // undefined: such parts are not shown
  readonly display: boolean;               // the equation has a line of its own
  readonly settings: MathSettings;
  readonly placeholders: boolean;          // empty parts are shown as squares
  readonly width?: number;                 // of the column
}

export interface Setting {
  readonly env: Env;
  readonly size: number;                   // of letters that are not in a script
  readonly level: 0 | 1 | 2;               // 1 in a script, 2 in a script of one
  readonly display: boolean;               // large sums with their limits above and below
  readonly cramped: boolean;               // under a bar: superscripts are lower
  readonly dotless?: boolean;              // a letter under an accent, which takes the place of its dot
}

export const sizeOf = ({ env: { face: { constants } }, size, level }: Setting): number =>
  size * (level === 0 ? 1 : level === 1 ? constants.scriptScale : constants.scriptScriptScale);

// A length that the font gives for its size.
export const constant = (setting: Setting, name: MathConstant): number => setting.env.face.constants[name] * sizeOf(setting);

export const levelled = (setting: Setting, by: number, cramped = setting.cramped): Setting =>
  ({ ...setting, level: Math.min(2, Math.max(0, setting.level + by)) as Setting['level'], display: setting.display && by <= 0, cramped });

// Smaller, by one step.
export const inScript = (setting: Setting, cramped = setting.cramped): Setting => ({ ...levelled(setting, 1, cramped), display: false });
export const cramped = (setting: Setting): Setting => (setting.cramped ? setting : { ...setting, cramped: true });

// What a row says about its own size (m:argPr): so many steps larger or smaller than usual there.
export function argumentSize(row: Row, setting: Setting): Setting {
  for (const node of row) {
    if (node.type !== 'kept' || node.xml.name !== 'm:argPr') continue;
    const by = Number(child(node.xml, 'm:argSz')?.attributes['m:val'] ?? 0);
    if (by) return levelled(setting, -by);
  }
  return setting;
}

// ---- looks ----

export interface Looked {
  readonly look: TextStyle;
  readonly setting: Setting;               // with the size the run has of its own
}

function looked(props: CharacterProps | undefined, tracked: CharacterProps | undefined, setting: Setting): Looked {
  const { env } = setting;
  if (!props && !tracked) return { look: env.base, setting };
  const look = env.styleOf({ ...props, ...tracked }) ?? env.base;
  return { look, setting: props?.size === undefined || look.size === setting.size ? setting : { ...setting, size: look.size } };
}
export const lookOf = (run: MathRun, setting: Setting): Looked => looked(readLook(run.look), trackedLook(run), setting);
export const controlLook = (structure: Structure, setting: Setting): Looked => looked(readLook(structure.control), trackedLook(structure), setting);

// Whether a part is not to be seen: hidden text, and what was deleted if the document is shown as it will be without it.
export function isHidden(node: MathRun | Structure, { env }: Setting): boolean {
  const own = readLook(node.type === 'run' ? node.look : node.control), tracked = trackedLook(node);
  return own?.hidden === true || ((own ?? tracked) !== undefined && env.styleOf({ ...own, ...tracked }) === undefined);
}

// The font for a run: words have their own, letters of mathematics one that is made for it, if the document names such a one.
export function runFace(run: MathNode & { type: 'run' }, { look, setting: { env } }: Looked): Face {
  const family = readLook(run.look)?.font?.latin;
  if (run.normal) return faceOf(env.fonts, look.font.latin, { ...(look.bold && { bold: true }), ...(look.italic && { italic: true }) });
  if (!family || family === env.settings.font) return env.face;
  const own = faceOf(env.fonts, family);
  return own.math ? own : env.face;
}
