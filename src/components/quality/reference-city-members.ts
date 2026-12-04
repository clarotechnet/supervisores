import { qualityCityKey } from "../../lib/quality-city";

/** Return the actual stored city values belonging to the displayed city group. */
export function referenceCityMembers(label: string, available: readonly string[]): string[] {
  const group = qualityCityKey(label);
  if (!group) return [];
  return [...new Set(available)].filter((city) => qualityCityKey(city) === group);
}
