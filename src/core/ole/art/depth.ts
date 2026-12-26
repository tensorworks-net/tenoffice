// The depth of old shapes (MS-ODRAW 2.3.15 and 2.3.16: extrusions). DrawingML has cameras, lights and a material for just
// these, whose names begin with "legacy"; that is what PowerPoint makes of them too.
import type { Color } from '../../color.ts';
import { readColor as readXmlColor, writeColor as writeXmlColor } from '../../drawing/ooxml/color.ts';
import { attribute, child, parseXml, serialize, xml, type XmlElement } from '../../package/xml.ts';
import { colorOf, type SchemeColor } from './color.ts';
import type { ArtProps } from './properties.ts';

// Where the back of the shape is seen, by the angle that it slants in: eighths of a turn from -180 on.
const SIDES = ['Right', 'TopRight', 'Top', 'TopLeft', 'Left', 'BottomLeft', 'Bottom', 'BottomRight'] as const, FRONT = 'Front';
const DEPTH = 457_200, EDGE = 13_500, SKEW_ANGLE = -135, SKEW = 50, VIEW = 1_250_000, FAR = 9_000_000, LIGHT = 50_000;
// How strong things are, as parts of 1; the first two are what a shape has that says nothing.
const KEY = 38_000 / 65_536, AMBIENT = 20_000 / 65_536, DARK = 10_000 / 65_536, DIM = 30_000 / 65_536, HARSH = 8_000 / 65_536, SHINY = 80_000 / 65_536;
const NEAR = 1 / 65_536;                   // values that differ by less are the same
const MATERIALS = { wireframe: 'legacyWireframe', metal: 'legacyMetal', plastic: 'legacyPlastic', matte: 'legacyMatte' } as const;

const turned = (degrees: number): string => String(Math.round((((degrees % 360) + 360) % 360) * 60_000));

export function readDepth(props: ArtProps, scheme: SchemeColor): string | undefined {
  if (!props.f3D) return undefined;
  const { c3DXViewpoint: x = VIEW, c3DYViewpoint: y = -VIEW, c3DSkewAngle: angle = SKEW_ANGLE, c3DSkewAmount: amount = SKEW, c3DXRotationAngle: lat = 0, c3DYRotationAngle: lon = 0 } = props;
  const isParallel = props.fc3DParallel !== false, seen = `${y < 0 ? 'Top' : y > 0 ? 'Bottom' : ''}${x < 0 ? 'Left' : x > 0 ? 'Right' : ''}` || FRONT;
  const camera = isParallel ? `legacyOblique${amount ? SIDES[Math.round((angle + 180) / 45) & 7]! : FRONT}` : `legacyPerspective${seen}`;
  const { c3DKeyIntensity: key = KEY, c3DAmbientIntensity: ambient = AMBIENT } = props, harsh = key > KEY + NEAR || ambient < DARK, dim = key < KEY - NEAR;
  const before = Math.max(0, props.c3DExtrudeForward ?? 0), depth = before + (props.c3DExtrudeBackward ?? DEPTH); // of the page
  const material = props.c3DRenderMode ? 'wireframe' : props.fc3DMetallic ? 'metal' : (props.c3DSpecularAmt ?? 0) > 0 ? 'plastic' : 'matte';
  // A color that is stated counts. Files always say as well that it does not (fc3DUseExtrusionColor), but the pictures that
  // PowerPoint keeps of its first slides show it. Without one the sides have the color of the shape.
  const colored = props.c3DExtrusionColor !== undefined ? 'c3DExtrusionColor' as const : !props.fillType ? 'fillColor' as const : undefined;
  const bevel = { w: EDGE, h: EDGE, prst: 'angle' };
  return [
    xml('a:scene3d', null, xml('a:camera', { prst: camera }, (lat !== 0 || lon !== 0) && xml('a:rot', { lat: turned(-lat), lon: turned(lon), rev: 0 })),
      xml('a:lightRig', { rig: `${harsh ? 'legacyHarsh' : dim ? 'legacyNormal' : 'legacyFlat'}3`, dir: (props.c3DKeyX ?? LIGHT) < 0 ? 't' : 'b' })),
    xml('a:sp3d', { z: before || undefined, extrusionH: Math.max(0, depth - 2 * EDGE), prstMaterial: MATERIALS[material] },
      xml('a:bevelT', bevel), xml('a:bevelB', bevel), colored && xml('a:extrusionClr', null, writeXmlColor(colorOf(colored, props, scheme)))),
  ].map((node) => serialize(node)).join('');
}

const LEGACY = /^legacy(Oblique|Perspective)(\w+)$/;

// Only what old versions know: cameras and bevels of newer ones have nothing here.
export function writeDepth(scene3d: string | undefined, write: (color: Color) => number): ArtProps {
  if (!scene3d?.includes('legacy')) return {};
  let root: XmlElement;
  try {
    root = parseXml(`<x>${scene3d}</x>`);
  } catch {
    return {};
  }
  const camera = child(root, 'a:scene3d', 'a:camera'), solid = child(root, 'a:sp3d'), light = child(root, 'a:scene3d', 'a:lightRig'), [, kind, side = FRONT] = LEGACY.exec(attribute(camera, 'prst') ?? '') ?? [];
  if (!kind || !solid) return {};
  const at = SIDES.indexOf(side as (typeof SIDES)[number]), rotation = child(camera, 'a:rot'), angle = (name: string): number => { const value = (Number(attribute(rotation, name)) || 0) / 60_000; return value > 180 ? value - 360 : value; };
  const before = Math.max(0, Number(attribute(solid, 'z')) || 0), [lat, lon] = [angle('lat'), angle('lon')], color = readXmlColor(child(solid, 'a:extrusionClr')), material = attribute(solid, 'prstMaterial'), rig = attribute(light, 'rig') ?? '';
  return {
    f3D: true, ...(before && { c3DExtrudeForward: before }), c3DExtrudeBackward: Math.max(0, (Number(attribute(solid, 'extrusionH')) || 0) + 2 * EDGE - before), ...(color && { c3DExtrusionColor: write(color), fc3DUseExtrusionColor: true }),
    ...(kind === 'Oblique' ? { ...(at >= 0 ? at !== 1 && { c3DSkewAngle: at * 45 - 180 } : { c3DSkewAmount: 0 }) } : {
      fc3DParallel: false, c3DXViewpoint: side.includes('Left') ? -VIEW : side.includes('Right') ? VIEW : 0, c3DYViewpoint: side.startsWith('Top') ? -VIEW : side.startsWith('Bottom') ? VIEW : 0, c3DZViewpoint: FAR,
      c3DOriginX: side.includes('Left') ? -0.5 : side.includes('Right') ? 0.5 : 0, c3DOriginY: side.startsWith('Top') ? -0.5 : side.startsWith('Bottom') ? 0.5 : 0,
    }),
    ...(lat && { c3DXRotationAngle: -lat }), ...(lon && { c3DYRotationAngle: lon }), ...(attribute(light, 'dir') === 't' && { c3DKeyX: -LIGHT, c3DFillX: LIGHT }),
    ...(rig.startsWith('legacyHarsh') && { c3DAmbientIntensity: HARSH }), ...(rig.startsWith('legacyNormal') && { c3DKeyIntensity: DIM }),
    ...(material === MATERIALS.wireframe && { c3DRenderMode: 1 }), ...(material === MATERIALS.metal && { fc3DMetallic: true, c3DSpecularAmt: SHINY }), ...(material === MATERIALS.plastic && { c3DSpecularAmt: SHINY }),
  };
}
