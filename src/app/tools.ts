import { DRILL_ICON, POUR_ICON } from './icons';

/** What the left mouse button does. */
export const Tool = { Drill: 'drill', Pour: 'pour' } as const;
export type Tool = (typeof Tool)[keyof typeof Tool];

/** Every tool sits on a number key: the first press takes it, the second puts it away. */
export const TOOLS: { tool: Tool; key: string; name: string; icon: string }[] = [
  { tool: Tool.Drill, key: '1', name: 'Бур', icon: DRILL_ICON },
  { tool: Tool.Pour, key: '2', name: 'Сброс', icon: POUR_ICON },
];
