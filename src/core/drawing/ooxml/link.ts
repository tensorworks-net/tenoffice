// Links and actions: a:hlinkClick and a:hlinkHover of drawings and text.
import { attribute, child, xml, type XmlElement } from '../../package/xml.ts';
import type { Hyperlink } from '../../text/properties.ts';
import type { ReadContext, WriteContext } from './context.ts';
import { extension, writeExtension } from './extra.ts';
import { defined } from './values.ts';

const COLOR = '{A12FA001-AC4F-418D-AE19-62706E023703}';
const JUMP = 'ppaction://hlinkshowjump?jump=', TO_SLIDE = 'ppaction://hlinksldjump';

export function readLink(element: XmlElement, context: ReadContext): Hyperlink {
  const found = context.package.relationship(context.source, attribute(element, 'r:id'));
  const action = attribute(element, 'action') || undefined;
  const local = found?.target.startsWith('#') ? found.target.slice(1) : undefined;
  const anchor = local ?? (found && !found.external ? context.anchor?.(found.target) : undefined);
  return defined<Hyperlink>({
    url: found?.external && local === undefined ? found.target : undefined,
    anchor,
    tooltip: attribute(element, 'tooltip') || undefined,
    action: action?.startsWith(JUMP) ? action.slice(JUMP.length) : action === TO_SLIDE && anchor !== undefined ? undefined : action,
    target: attribute(element, 'tgtFrame') || undefined,
    color: attribute(child(extension(element, COLOR), 'a18hc:hlinkClr'), 'val') === 'tx' ? 'text' : undefined,
  });
}

export function writeLink(link: Hyperlink, name: string, context: WriteContext): XmlElement | undefined {
  const { url, anchor, tooltip, target, color } = link;
  const wanted = link.action !== undefined && context.action ? context.action(link.action) : link.action;
  if (link.action !== undefined && wanted === undefined && url === undefined && anchor === undefined) return undefined;
  const relate = (type: string, to: string, external = false): string => context.package.relate(context.source, type, to, { external });
  const part = anchor === undefined ? undefined : context.part?.(anchor);
  const action = wanted === undefined ? (part ? TO_SLIDE : undefined) : wanted.includes(':') ? wanted : JUMP + wanted;
  // A click can have an action of its own, or just a tooltip. Only the former takes an empty relationship id.
  const id = url !== undefined ? relate('hyperlink', url, true) : part ? relate('slide', part)
    : anchor !== undefined ? relate('hyperlink', `#${anchor}`) : action ? '' : undefined;
  return xml(name, { 'r:id': id, action, tgtFrame: target, tooltip },
    color && writeExtension(COLOR, xml('a18hc:hlinkClr', { val: 'tx' })));
}
