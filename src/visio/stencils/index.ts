// The libraries of ready shapes, which Visio calls stencils: each is a drawing whose masters are the shapes, for `dropMasters`
// of visio/edit to put copies of them on a page. One is loaded when somebody opens it.
import type { VisioDocument } from '../model.ts';

export interface Stencil {
  readonly id: string;
  readonly name: string;
  readonly group: string;
  readonly load: () => Promise<VisioDocument>;
}

type Module = Promise<{ readonly default: VisioDocument }>;
const entry = (group: string, id: string, name: string, load: () => Module): Stencil => ({ id, name, group, load: async () => (await load()).default });

export const STENCILS: readonly Stencil[] = [
  entry('General', 'basic', 'Basic shapes', () => import('./basic.ts')),
  entry('General', 'arrows', 'Arrows', () => import('./arrows.ts')),
  entry('General', 'containers', 'Containers and callouts', () => import('./containers.ts')),
  entry('General', 'connectors', 'Connectors', () => import('./connectors.ts')),
  entry('Process', 'flowchart', 'Flowchart', () => import('./flowchart.ts')),
  entry('Process', 'swimlanes', 'Swimlanes', () => import('./swimlanes.ts')),
  entry('Process', 'bpmn', 'BPMN', () => import('./bpmn.ts')),
  entry('Process', 'bpmn-events', 'BPMN events', () => import('./bpmn-events.ts')),
  entry('Process', 'data-flow', 'Data flow', () => import('./data-flow.ts')),
  entry('Business', 'org-chart', 'Org chart', () => import('./org-chart.ts')),
  entry('Business', 'mind-map', 'Mind map and brainstorming', () => import('./mind-map.ts')),
  entry('Business', 'charts', 'Business charts', () => import('./charts.ts')),
  entry('Business', 'timeline', 'Timeline and Gantt', () => import('./timeline.ts')),
  entry('Business', 'kanban', 'Kanban', () => import('./kanban.ts')),
  entry('Software', 'uml-class', 'UML classes', () => import('./uml-class.ts')),
  entry('Software', 'uml-use-case', 'UML use cases', () => import('./uml-use-case.ts')),
  entry('Software', 'uml-sequence', 'UML sequence', () => import('./uml-sequence.ts')),
  entry('Software', 'uml-activity', 'UML activity and state', () => import('./uml-activity.ts')),
  entry('Software', 'uml-component', 'UML components and deployment', () => import('./uml-component.ts')),
  entry('Software', 'crows-foot', 'Database tables', () => import('./crows-foot.ts')),
  entry('Software', 'chen', 'Entities and relationships', () => import('./chen.ts')),
  entry('Network and cloud', 'network', 'Network', () => import('./network.ts')),
  entry('Network and cloud', 'cloud', 'Cloud', () => import('./cloud.ts')),
  entry('Engineering', 'electrical', 'Electrical', () => import('./electrical.ts')),
  entry('Engineering', 'logic', 'Logic gates', () => import('./logic.ts')),
  entry('Engineering', 'piping', 'Piping and valves', () => import('./piping.ts')),
  entry('Floor plans', 'floor-plan', 'Floor plan', () => import('./floor-plan.ts')),
  entry('Wireframes', 'wireframe', 'Web wireframes', () => import('./wireframe.ts')),
  entry('Wireframes', 'wireframe-phone', 'Phone wireframes', () => import('./wireframe-phone.ts')),
  entry('Symbols', 'symbols', 'Signs and symbols', () => import('./symbols.ts')),
];
