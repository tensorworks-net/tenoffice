// Links and actions: a:hlinkClick and a:hlinkHover of drawings and text.
import { attribute, xml, type XmlElement } from '../../package/xml.ts';
import type { Hyperlink } from '../../text/properties.ts';
import type { ReadContext, WriteContext } from './context.ts';
import { defined } from './values.ts';

const JUMP = 'ppaction://hlinkshowjump?jump=', TO_SLIDE = 'ppaction://hlinksldjump';

export function readLink(element: XmlElement, context: ReadContext): Hyperlink {
  const found = context.package.relationship(context.source, attribute(element, 'r:id'));
  const action = attribute(element, 'action') || undefined;
  const local = found?.target.startsWith('#') ? found.target.slice(1) : undefined;
  return defined<Hyperlink>({
    url: found?.external && local === undefined ? found.target : undefined,
    anchor: local ?? (found && !found.external ? context.anchor?.(found.target) : undefined),
    tooltip: attribute(element, 'tooltip') || undefined,
    action: action?.startsWith(JUMP) ? action.slice(JUMP.length) : action === TO_SLIDE ? undefined : action,
    target: attribute(element, 'tgtFrame') || undefined,
  });
}

export function writeLink(link: Hyperlink, name: string, context: WriteContext): XmlElement {
  const { url, anchor, tooltip, target } = link;
  const relate = (type: string, to: string, external = false): string => context.package.relate(context.source, type, to, { external });
  const part = anchor === undefined ? undefined : context.part?.(anchor);
  const id = url !== undefined ? relate('hyperlink', url, true) : part ? relate('slide', part) : anchor !== undefined ? relate('hyperlink', `#${anchor}`) : '';
  const action = link.action === undefined ? (part ? TO_SLIDE : undefined) : link.action.includes(':') ? link.action : JUMP + link.action;
  return xml(name, { 'r:id': id, action, tgtFrame: target, tooltip });
}
