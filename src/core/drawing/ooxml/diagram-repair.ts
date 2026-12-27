// A point whose id was damaged can still have its place in an otherwise complete diagram (fdo79129).
// Keep all of the original XML except where the correction is unambiguous.
import { child, elements, type XmlElement } from '../../package/xml.ts';
import { changed } from './diagram-text.ts';

// CT_LayoutVariablePropertySet. In particular chMax and chPref precede bulletEnabled.
export const VARIABLES = ['orgChart', 'chMax', 'chPref', 'bulletEnabled', 'dir', 'hierBranch', 'animOne', 'animLvl', 'resizeHandles'];
const order = ({ name }: XmlElement): number => name.startsWith('dgm:') ? VARIABLES.indexOf(name.slice(4)) : -1;

export function repairPoints(root: XmlElement): XmlElement {
  const list = child(root, 'dgm:ptLst'), points = elements(list, 'dgm:pt');
  const edits = new Map<XmlElement, XmlElement>();
  if (points.some(({ attributes: { modelId, cxnId } }) => (modelId && !validId(modelId)) || (cxnId && !validId(cxnId)))) {
    repairIds(root, points, edits);
  }
  for (const point of points) {
    const variables = child(point, 'dgm:prSet', 'dgm:presLayoutVars');
    if (!variables) continue;
    const values = elements(variables);
    if (values.some((v) => order(v) < 0) || !values.some((v, i) => i > 0 && order(v) < order(values[i - 1]!))) continue;
    const sorted = { ...variables, children: values.toSorted((a, b) => order(a) - order(b)) };
    edits.set(point, changed(edits.get(point) ?? point, 'dgm:prSet', (set) => changed(set, 'dgm:presLayoutVars', () => sorted)));
  }
  return edits.size ? changed(root, 'dgm:ptLst', (list) => changed(list, 'dgm:pt', (point) => edits.get(point) ?? point)) : root;
}

// ST_ModelId is an int or a GUID.
const validId = (id: string): boolean => /^\{[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}\}$/.test(id)
  || (/^[+-]?\d+$/.test(id) && Number(id) >= -2147483648 && Number(id) <= 2147483647);

function repairIds(root: XmlElement, points: readonly XmlElement[], edits: Map<XmlElement, XmlElement>): void {
  const known = new Set(points.map((point) => point.attributes['modelId'])), referenced = new Set<string>();
  const transitions = new Map<string, string | undefined>(), missing = new Set<string>();
  for (const { attributes } of elements(child(root, 'dgm:cxnLst'), 'dgm:cxn')) {
    const { modelId, srcId, destId, type = 'parOf', parTransId, sibTransId } = attributes;
    if (srcId) referenced.add(srcId);
    if (destId) referenced.add(destId);
    if (type !== 'parOf') continue;
    if (destId && validId(destId) && !known.has(destId)) missing.add(destId);
    for (const id of [parTransId, sibTransId]) if (id) transitions.set(id, transitions.has(id) ? undefined : modelId);
  }
  // An invalid reverse reference on a transition can be recovered from its owning connection.
  for (const point of points) {
    const { modelId, type, cxnId } = point.attributes;
    if (type !== 'parTrans' && type !== 'sibTrans') continue;
    const owner = modelId && transitions.get(modelId);
    if (owner && validId(owner) && cxnId && !validId(cxnId)) edits.set(point, { ...point, attributes: { ...point.attributes, cxnId: owner } });
  }
  // A single missing child can be paired with a single unreferenced node. Alternatives may hide other nodes.
  if (missing.size !== 1 || child(child(root, 'dgm:ptLst'), 'mc:AlternateContent')) return;
  const orphans = points.filter(({ attributes: { type = 'node', modelId } }) =>
    (type === 'node' || type === 'asst') && modelId && !validId(modelId) && !referenced.has(modelId));
  if (orphans.length !== 1) return;
  const point = orphans[0]!, [modelId] = missing;
  edits.set(point, { ...point, attributes: { ...point.attributes, modelId: modelId! } });
}
