// What a shape's `scene3d` says, the XML of a:scene3d and a:sp3d: from where it is seen, how it is lit, and how deep it is.
import type { Color } from '../../../color.ts';
import { attribute, child, parseXml, type XmlElement } from '../../../package/xml.ts';
import { readColor } from '../../ooxml/color.ts';
import { angle, fraction, length } from '../../ooxml/values.ts';

export type Turn = readonly [latitude: number, longitude: number, revolution: number]; // degrees

export interface Depth {
  readonly camera: string;                 // the name of a preset
  readonly turn?: Turn;                    // instead of the preset's
  readonly zoom: number;
  readonly fieldOfView?: number;           // degrees
  readonly light: string;                  // the name of a preset
  readonly lightFrom: string;              // 't', 'tl'…
  readonly lightTurn?: Turn;
  readonly height: number;                 // of the face over the page
  readonly extrusion: number;              // points, from the face to the back
  readonly extrusionColor?: Color;
  readonly contour: number;
  readonly contourColor?: Color;
  readonly material: string;
  readonly bevel?: Bevel;                  // around the face
  readonly backBevel?: Bevel;              // around the reverse face
}

export interface Bevel {
  readonly preset: string;
  readonly width: number;
  readonly height: number;
}

const known = new Map<string, Depth | undefined>(), MOST = 500; // what a file has of them is few, over and over

export function depthOf(scene3d: string | undefined): Depth | undefined {
  if (!scene3d) return undefined;
  if (known.size > MOST) known.clear();
  if (!known.has(scene3d)) known.set(scene3d, read(scene3d));
  return known.get(scene3d);
}

function read(text: string): Depth | undefined {
  let root: XmlElement;
  try {
    root = parseXml(`<x>${text}</x>`);
  } catch {
    return undefined;
  }
  const scene = child(root, 'a:scene3d'), solid = child(root, 'a:sp3d'), camera = child(scene, 'a:camera'), light = child(scene, 'a:lightRig');
  const turn = turnOf(camera), lightTurn = turnOf(light);
  const size = (element: XmlElement | undefined, name: string, usual = 0): number => Math.max(0, length(attribute(element, name)) ?? usual);
  const color = (name: string): Color | undefined => readColor(child(solid, name));
  const extrusionColor = color('a:extrusionClr'), contourColor = color('a:contourClr'), fieldOfView = angle(attribute(camera, 'fov'));
  const edge = (bevel: XmlElement | undefined): Bevel | undefined => {
    if (!bevel) return undefined;
    const width = size(bevel, 'w', 6), height = size(bevel, 'h', 6);
    return width && height ? { preset: attribute(bevel, 'prst') ?? 'circle', width, height } : undefined;
  };
  const bevel = edge(child(solid, 'a:bevelT')), backBevel = edge(child(solid, 'a:bevelB'));
  return {
    camera: attribute(camera, 'prst') ?? 'orthographicFront', ...(turn && { turn }), zoom: Math.min(10, Math.max(0.01, fraction(attribute(camera, 'zoom')) ?? 1)), ...(fieldOfView !== undefined && { fieldOfView }),
    light: attribute(light, 'rig') ?? 'threePt', lightFrom: attribute(light, 'dir') ?? 't', ...(lightTurn && { lightTurn }),
    height: length(attribute(solid, 'z')) ?? 0, extrusion: size(solid, 'extrusionH'), ...(extrusionColor && { extrusionColor }), contour: size(solid, 'contourW'), ...(contourColor && { contourColor }),
    material: attribute(solid, 'prstMaterial') ?? 'warmMatte', ...(bevel && { bevel }), ...(backBevel && { backBevel }),
  };
}

function turnOf(element: XmlElement | undefined): Turn | undefined {
  const turn = child(element, 'a:rot'), of = (name: string): number => angle(attribute(turn, name)) ?? 0;
  return turn && [of('lat'), of('lon'), of('rev')];
}

// Whether the shape is a body at all, on which light falls, or as flat as the page.
export const isSolid = ({ extrusion, contour, bevel, backBevel }: Depth): boolean => extrusion > 0 || contour > 0 || bevel !== undefined || backBevel !== undefined;

// Whether it comes from an old file: there a line around a body was kept, but not drawn.
export const isOld = ({ light, extrusion }: Depth): boolean => light.startsWith('legacy') && extrusion > 0;
