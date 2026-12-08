/* What is chosen on the Add Society form. Each choice depends on the ones before it. */
export type Option = { id: string; label: string; detail?: string; source?: 'master' | 'legacy' };
export const levels = ['country', 'state', 'city', 'society', 'block', 'flat'] as const;
export type Level = typeof levels[number];
export type Choices = Partial<Record<Level, Option>>;

/** Sets one choice. A different value clears everything chosen after it: a new society clears the block and the flat. */
export function choose(current: Choices, level: Level, option: Option | undefined): Choices {
  if (option && current[level]?.id === option.id) return current;
  const next: Choices = {};
  for (const key of levels) {
    if (key === level) { if (option) next[key] = option; break; }
    if (current[key]) next[key] = current[key];
  }
  return next;
}
export const complete = (choices: Choices) => levels.every(level => choices[level]);
/** Options containing every word typed, in the name or in the detail line. */
export function matching(items: Option[], search: string) {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter(item => words.every(word => (item.label + ' ' + (item.detail ?? '')).toLowerCase().includes(word)));
}
