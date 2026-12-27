// The depth of custom shapes (draw:extrusion…, §19.162 to §19.187) ↔ the camera, lights and body of `scene3d`. The attributes
// say in other units what the properties of old shapes do, so both ways go by these. There are no words for bevels, contours
// and the lights and materials of Office since 2007: of such a shape its body stays, turned as the camera sees it.
import type { Color } from '../color.ts';
import type { Fill } from '../drawing/model.ts';
import { writeColor } from '../drawing/ooxml/color.ts';
import { turnOf } from '../drawing/paint/depth/camera.ts';
import { depthOf } from '../drawing/paint/depth/scene.ts';
import { entryOf } from '../entries.ts';
import { readDepth, writeDepth } from '../ole/art/depth.ts';
import type { ArtProps } from '../ole/art/properties.ts';
import { serialize, xml } from '../package/xml.ts';
import { fromEmu } from '../units.ts';
import { color as readColor, defined, length, number, percent, toLength, toPercent, type Attributes } from './values.ts';

const EMU = 12_700, FLAT = 1;              // the type of a fill: the sides have a color only if one is said
// What nothing said comes to: as in LibreOffice, for no other program is known to write any. A body that is filled with a
// picture or a pattern has sides of the plain color that is in its style as well.
const DEPTH = 36, KEY = 0.66, AMBIENT = 0.33, SKEW = 50, SKEW_ANGLE = -135;

const parts = (text: string | undefined): string[] => text?.match(/[^\s(),]+/g) ?? [];
const unlessUsual = (value: number | undefined, usual: number): number | undefined => (value === undefined || Math.abs(value - usual) < 0.005 ? undefined : value);
const swapped = (hex: string): string => `${hex.slice(4)}${hex.slice(2, 4)}${hex.slice(0, 2)}`; // red and blue
const toNumber = (color: Color | undefined): number | undefined => (color && 'rgb' in color ? Number.parseInt(swapped(color.rgb), 16) : undefined);

// `graphic`: the properties of the shape's style, `fill` what they come to.
export function readExtrusion(attributes: Attributes, graphic: Attributes, fill: Fill | undefined): string | undefined {
  if (attributes['draw:extrusion'] !== 'true') return undefined;
  const said = (name: string): string | undefined => attributes[`draw:extrusion-${name}`], numbers = (name: string): (number | undefined)[] => parts(said(name)).map(number);
  const [size, share] = parts(said('depth')), depth = fromEmu(length(size) ?? DEPTH), forward = Math.round(depth * Math.min(1, Math.max(0, number(share) ?? 0)));
  const [viewX, viewY] = parts(said('viewpoint')).map((part) => { const value = length(part); return value === undefined ? undefined : value * EMU; });
  const [amount = SKEW, slant = SKEW_ANGLE] = numbers('skew'), [turnX, turnY] = numbers('rotation-angle'), [lightX] = numbers('first-light-direction');
  const second = said('color') === 'true' ? toNumber(readColor(graphic['draw:secondary-fill-color'])) : undefined;
  return readDepth(defined<ArtProps>({
    f3D: true, fillType: FLAT, c3DExtrudeForward: forward, c3DExtrudeBackward: depth - forward, c3DExtrusionColor: second ?? toNumber(fill?.type === 'solid' ? fill.color : fill && fill.type !== 'none' ? readColor(graphic['draw:fill-color']) : undefined),
    fc3DParallel: attributes['dr3d:projection'] !== 'perspective', c3DSkewAmount: amount, c3DSkewAngle: slant, c3DXViewpoint: viewX, c3DYViewpoint: viewY,
    c3DXRotationAngle: turnX, c3DYRotationAngle: turnY, c3DKeyX: lightX, c3DKeyIntensity: unlessUsual(percent(said('first-light-level')), KEY),
    c3DAmbientIntensity: unlessUsual(percent(said('brightness')), AMBIENT), c3DRenderMode: attributes['dr3d:shade-mode'] === 'draft' ? 1 : undefined,
    fc3DMetallic: said('metal') === 'true' || undefined, c3DSpecularAmt: percent(said('specularity')),
  }), () => undefined);
}

// The attributes of draw:enhanced-geometry and those of the style, which has the color of the sides.
export interface Extrusion { readonly geometry: Attributes; readonly graphic: Attributes }

export function writeExtrusion(scene3d: string | undefined, rgb: (color: Color) => string): Extrusion | undefined {
  const { f3D, ...props } = writeDepth(older(scene3d), (color) => Number.parseInt(swapped(rgb(color)), 16)), { c3DExtrusionColor: side, c3DSkewAngle: slant = SKEW_ANGLE, c3DSkewAmount: amount = SKEW } = props;
  if (!f3D) return undefined;
  const { c3DXViewpoint: x = 0, c3DYViewpoint: y = 0, c3DZViewpoint: z = 0, c3DOriginX = 0, c3DOriginY = 0, c3DXRotationAngle: lat, c3DYRotationAngle: lon, c3DKeyX, c3DSpecularAmt: specular } = props;
  const isNear = props.fc3DParallel === false, { c3DExtrudeForward: before = 0, c3DExtrudeBackward: behind = 0 } = props;
  return {
    graphic: side === undefined ? {} : { 'draw:secondary-fill-color': `#${swapped(side.toString(16).padStart(6, '0'))}` },
    geometry: defined<Attributes>({
      'draw:extrusion': 'true', 'draw:extrusion-depth': `${toLength((before + behind) / EMU)} ${before ? Math.round((before / (before + behind)) * 1000) / 1000 : 0}`, 'dr3d:projection': isNear ? 'perspective' : 'parallel',
      'dr3d:shade-mode': props.c3DRenderMode ? 'draft' : 'flat', 'draw:extrusion-skew': isNear ? undefined : `${amount} ${slant}`,
      'draw:extrusion-viewpoint': isNear ? `(${[x, y, z].map((emu) => toLength(emu / EMU)).join(' ')})` : undefined, 'draw:extrusion-origin': isNear ? `${c3DOriginX} ${c3DOriginY}` : undefined,
      'draw:extrusion-rotation-angle': lat || lon ? `${lat ?? 0} ${lon ?? 0}` : undefined, 'draw:extrusion-color': side === undefined ? undefined : 'true',
      'draw:extrusion-first-light-direction': c3DKeyX === undefined ? undefined : `(${Math.sign(c3DKeyX) * 5} 0 1)`, 'draw:extrusion-first-light-level': toPercent(props.c3DKeyIntensity ?? KEY),
      'draw:extrusion-brightness': toPercent(props.c3DAmbientIntensity ?? AMBIENT), 'draw:extrusion-metal': props.fc3DMetallic ? 'true' : undefined,
      'draw:extrusion-specularity': specular === undefined ? undefined : toPercent(specular),
    } as Record<string, string | undefined>),
  };
}

// The nearest that old shapes know of a body as Office has them since 2007.
function older(scene3d: string | undefined): string | undefined {
  const depth = depthOf(scene3d);
  if (!depth?.extrusion || depth.camera.startsWith('legacy')) return scene3d;
  const { camera, extrusion, extrusionColor, material } = depth, side = /^oblique(\w+)$/.exec(camera)?.[1] ?? 'Front', [lat, lon] = turnOf(depth).map((degrees) => Math.round((((degrees % 360) + 360) % 360) * 60_000));
  const kind = camera.startsWith('perspective') ? 'Perspective' : 'Oblique', like = entryOf({ metal: 'Metal', plastic: 'Plastic', legacyWireframe: 'Wireframe' }, material) ?? 'Matte';
  return [
    xml('a:scene3d', null, xml('a:camera', { prst: `legacy${kind}${side}` }, xml('a:rot', { lat, lon, rev: 0 })), xml('a:lightRig', { rig: 'legacyFlat3', dir: 'b' })),
    xml('a:sp3d', { extrusionH: Math.round(extrusion * EMU), prstMaterial: `legacy${like}` }, extrusionColor && xml('a:extrusionClr', null, writeColor(extrusionColor))),
  ].map((element) => serialize(element)).join('');
}
