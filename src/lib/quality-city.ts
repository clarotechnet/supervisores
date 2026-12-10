import { norm } from "./quality-math";

const mainCityLabels = new Map([
  ["FORTALEZA", "Fortaleza"],
  ["MOSSORO", "Mossoró"],
  ["NATAL/PARNAMIRIM", "Natal / Parnamirim"],
  ["RECIFE", "Recife"],
]);

const clean = (value: string) =>
  String(value ?? "")
    .normalize("NFC")
    .trim()
    .replace(/\s+/g, " ");

/** City identity for the panel only. Imported names are retained on each record. */
export function qualityCityKey(value: string): string {
  const key = norm(clean(value)).replace(/\s*\/\s*/g, "/");
  return key === "NATAL" || key === "PARNAMIRIM" ? "NATAL/PARNAMIRIM" : key;
}

export function qualityCityLabel(value: string): string {
  return mainCityLabels.get(qualityCityKey(value)) ?? clean(value);
}

export function isQualityMainCity(value: string): boolean {
  return mainCityLabels.has(qualityCityKey(value));
}

const labelScore = (label: string) =>
  2 * Number(/\p{M}/u.test(label.normalize("NFD"))) +
  Number(/\p{Lu}/u.test(label) && /\p{Ll}/u.test(label));

/** One option per city, preferring an available accented, mixed-case spelling. */
export function qualityCityOptions(values: Iterable<string>): string[] {
  const options = new Map<string, { label: string; score: number }>();
  for (const value of new Set(values)) {
    const key = qualityCityKey(value);
    if (!key) continue;
    const label = mainCityLabels.get(key) ?? clean(value);
    const score = labelScore(label);
    const current = options.get(key);
    if (
      !current ||
      score > current.score ||
      (score === current.score && label.localeCompare(current.label, "pt-BR") < 0)
    )
      options.set(key, { label, score });
  }
  return [...options.values()]
    .map(({ label }) => label)
    .sort((a, b) => a.localeCompare(b, "pt-BR"));
}
