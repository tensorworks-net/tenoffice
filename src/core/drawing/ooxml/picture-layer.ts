// What Office 2010 computed into a picture, with the picture as it was before (a14:imgProps, [MS-ODRAWXML] 2.3.1.17). Office keeps that
// one as JPEG XR.
import { entryOf } from '../../entries.ts';
import { attribute, child, elements, xml, type XmlElement, type XmlNode } from '../../package/xml.ts';
import type { ImageFill, PictureEffect } from '../model.ts';
import { ARTISTIC_EFFECTS, type ArtisticName, type ArtisticScale } from '../picture-effects.ts';
import { keepXml, readTarget, relateMedia, restoreXml, type ReadContext, type WriteContext } from './context.ts';
import { extension } from './extra.ts';
import { bool, defined, fraction, localName, number, toFraction } from './values.ts';

const LAYER = '{BEBA8EAE-BF5A-486C-A8C5-ECC9F3942E4B}', HD_PHOTO = 'http://schemas.microsoft.com/office/2007/relationships/hdphoto';
type Layer = NonNullable<ImageFill['layer']>;

export function readLayer(blip: XmlElement | undefined, context: ReadContext): Layer | undefined {
  const layer = child(extension(blip, LAYER), 'a14:imgProps', 'a14:imgLayer');
  if (!layer) return undefined;
  const effects = [...elements(layer)].flatMap((effect): PictureEffect[] => {
    const [what] = elements(effect), read = what && readEffect(what, context);
    return read ? [{ ...read, ...(bool(attribute(effect, 'visible')) === false && { hidden: true }) }] : [];
  });
  return defined<Layer>({ media: readTarget(attribute(layer, 'r:embed'), context).media, effects });
}

function readEffect(element: XmlElement, context: ReadContext): PictureEffect {
  const said = (name: string): string | undefined => attribute(element, name), name = localName(element), scale: ArtisticScale | undefined = entryOf(ARTISTIC_EFFECTS, name);
  if (scale) return defined<PictureEffect>({ type: 'artistic', name: name as ArtisticName, amount: number(said(scale.attribute)), transparency: fraction(said('trans')) });
  switch (name) {
    case 'brightnessContrast': return { type: 'light', brightness: fraction(said('bright')) ?? 0, contrast: fraction(said('contrast')) ?? 0 };
    case 'colorTemperature': return { type: 'temperature', kelvin: number(said('colorTemp')) ?? 6500 };
    case 'saturation': return { type: 'saturation', amount: fraction(said('sat')) ?? 1 };
    case 'sharpenSoften': return { type: 'sharpness', amount: fraction(said('amount')) ?? 0 };
    default: return { type: 'other', extra: keepXml(element, context) };
  }
}

// As one of the extensions of a:blip.
export function writeLayer(layer: Layer | undefined, context: WriteContext): XmlElement | undefined {
  if (!layer) return undefined;
  const embed = relateMedia(layer.media, context, 'hdphoto', HD_PHOTO), effects = layer.effects.flatMap((effect) => {
    const what = writeEffect(effect, context);
    return what ? [xml('a14:imgEffect', { visible: effect.hidden && false }, what)] : [];
  });
  return xml('a:ext', { uri: LAYER }, xml('a14:imgProps', null, xml('a14:imgLayer', { 'r:embed': embed }, effects)));
}

function writeEffect(effect: PictureEffect, context: WriteContext): XmlNode | undefined {
  switch (effect.type) {
    case 'light': return xml('a14:brightnessContrast', { bright: toFraction(effect.brightness) || undefined, contrast: toFraction(effect.contrast) || undefined });
    case 'temperature': return xml('a14:colorTemperature', { colorTemp: Math.round(effect.kelvin) });
    case 'saturation': return xml('a14:saturation', { sat: toFraction(effect.amount) });
    case 'sharpness': return xml('a14:sharpenSoften', { amount: toFraction(effect.amount) });
    case 'artistic': return xml(`a14:${effect.name}`, { trans: toFraction(effect.transparency), [ARTISTIC_EFFECTS[effect.name].attribute]: effect.amount });
    case 'other': return { raw: restoreXml(effect.extra, context) };
  }
}
