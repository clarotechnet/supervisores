import { fixedRestDeclaration } from "./schedule-fixed-rest-value.ts";
import { employeeKey, type Payload } from "./schedule-operational.ts";

const value = (s: unknown) => typeof s === "string" ? s.trim().replace(/\s+/g, " ") : "";

/** A aprovação é da versão salva, não de mudanças posteriores feitas na planilha. */
export function estoqueTabMatchesDraft(saved: Payload, sheet: Payload) {
  if (!saved || !Array.isArray(saved.dates) || !Array.isArray(saved.people) || !saved.people.length ||
      saved.dates.length !== sheet.dates.length || saved.people.length !== sheet.people.length ||
      saved.dates.some((date, index) => date !== sheet.dates[index])) return false;

  const team = new Map(sheet.people.map((p) => [employeeKey(p), p]));
  const seen = new Set<string>();
  if (team.size !== sheet.people.length) return false;
  return saved.people.every((p) => {
    if (!p || typeof p.name !== "string" || !p.name.trim() || !p.assignments) return false;
    const key = employeeKey(p);
    const actual = team.get(key);
    if (!actual || seen.has(key)) return false;
    seen.add(key);
    const fixed = fixedRestDeclaration(p);
    const actualFixed = fixedRestDeclaration(actual);
    return value(p.login) === value(actual.login) &&
      value(p.jobTitle) === value(actual.jobTitle) &&
      (fixed.day !== null ? actualFixed.day === fixed.day : actualFixed.label === fixed.label) &&
      saved.dates.every((date) => {
        const code = value(p.assignments[date]);
        return !!code && code === value(actual.assignments[date]);
      });
  });
}
