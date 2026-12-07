/*
 * Initials and colour of a record. The Resident App (app/src/avatar.ts) and Admin Web (web/src/avatar.ts) keep identical
 * copies, so the same person or record looks the same in both; web/src/avatar.test.ts checks that they match.
 */

/** Every colour is dark enough for white text (contrast of at least 4.5:1). */
export const avatarColors = ['#0052E0', '#087754', '#A34E07', '#5338E8', '#B42335', '#0B6A86', '#8A3FA0', '#4A6512', '#A32C77', '#44546A', '#00695C', '#7A4B00'] as const;

/** People get up to two initials (Rahul Patel → RP); anything else gets the first letter of its title (Vehicle entry → V). */
export function avatarInitials(name?: string | null, single = false) {
  const words = (name ?? '').trim().split(/\s+/).map(word => Array.from(word).find(letter => /[\p{L}\p{N}]/u.test(letter)) ?? '').filter(Boolean);
  const letters = single || words.length < 2 ? words.slice(0, 1) : [words[0]!, words[words.length - 1]!];
  return letters.join('').toUpperCase() || '?';
}

/** The same text always gives the same colour. */
export function avatarColor(seed?: string | null) {
  const text = (seed ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!text) return '#5B6573';
  let hash = 2166136261;
  for (const letter of text) hash = Math.imul(hash ^ letter.codePointAt(0)!, 16777619) >>> 0;
  return avatarColors[hash % avatarColors.length]!;
}
