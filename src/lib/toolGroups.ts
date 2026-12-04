/** Map toolbar grouping for short screens: related tools share one button with a fly-out. */
export type ToolGroupId = "draw" | "annotate" | "measure" | "analyse";
export const TOOL_GROUPS: { id: ToolGroupId; label: string; tools: string[] }[] = [
  { id: "draw", label: "Draw", tools: ["line", "circle", "polygon", "freehand"] },
  { id: "annotate", label: "Annotate", tools: ["text", "marker"] },
  { id: "measure", label: "Measure", tools: ["measure", "measure-area"] },
  { id: "analyse", label: "Analyse", tools: ["query", "nearest"] },
];
export type ToolbarItem<T extends string> = { type: "tool"; tool: T } | { type: "group"; group: ToolGroupId; tools: T[] };

/** Flat list on tall screens; grouped (in toolbar order) when `grouped`. A group with one shown tool stays a plain button. */
export function groupTools<T extends string>(shown: T[], grouped: boolean): ToolbarItem<T>[] {
  if (!grouped) return shown.map((tool) => ({ type: "tool", tool }));
  const out: ToolbarItem<T>[] = [];
  const done = new Set<ToolGroupId>();
  for (const t of shown) {
    const g = TOOL_GROUPS.find((x) => x.tools.includes(t));
    if (!g) { out.push({ type: "tool", tool: t }); continue; }
    if (done.has(g.id)) continue;
    done.add(g.id);
    const members = shown.filter((x) => g.tools.includes(x));
    out.push(members.length > 1 ? { type: "group", group: g.id, tools: members } : { type: "tool", tool: t });
  }
  return out;
}
