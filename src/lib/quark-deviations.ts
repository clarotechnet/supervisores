import type { Database, Tables } from "@/integrations/supabase/types";
import {
  formatMinutes,
  personKey,
  resolvePersonCity,
  resolvePersonSector,
  type QuarkPersonView,
} from "@/lib/quark";
import { normalizeQuarkPersonName } from "@/lib/quark-directory-import";

export type QuarkToaWindow = Tables<"quark_toa_windows">;
export type QuarkPunchWindow =
  Database["public"]["Functions"]["get_quark_deviation_punch_windows"]["Returns"][number];
export type QuarkPunchDay = Pick<QuarkPunchWindow, "unit_id" | "collaborator_id" | "work_date">;

export const deviationStatuses = {
  compared: "Comparado",
  unlinked: "Sem vínculo no Quark",
  ambiguous: "Vínculo ambíguo",
  noToa: "Sem conclusão válida no TOA",
  incompleteToa: "Apenas um horário concluído no TOA",
  noPunches: "Sem batidas no Quark",
  incompletePunches: "Batidas incompletas no Quark",
} as const;

export type DeviationStatus = keyof typeof deviationStatuses;
type LinkedWindow = {
  window: QuarkToaWindow;
  person: QuarkPersonView | null;
  ambiguous: boolean;
};

export interface QuarkDeviationRow {
  key: string;
  technicianKey: string;
  date: string;
  name: string;
  person: QuarkPersonView | null;
  logins: string[];
  buckets: string[];
  status: DeviationStatus;
  quarkStart: number | null;
  quarkEnd: number | null;
  toaStart: number | null;
  toaEnd: number | null;
  startDelta: number | null;
  endDelta: number | null;
  totalDelta: number | null;
}

export interface QuarkDeviationScope {
  search: string;
  unit: string;
  city: string;
  sector: string;
  supervisor: string;
}

export const punchDayKey = (day: QuarkPunchDay) =>
  JSON.stringify([day.unit_id, day.collaborator_id, day.work_date]);

function dateForPerson(person: QuarkPersonView, date: string): QuarkPunchDay {
  return { unit_id: person.unit_id, collaborator_id: person.collaborator_id, work_date: date };
}

export function linkQuarkToaWindows(
  windows: readonly QuarkToaWindow[],
  people: readonly QuarkPersonView[],
): LinkedWindow[] {
  const byName = new Map<string, QuarkPersonView[]>();
  const byLogin = new Map<string, QuarkPersonView[]>();
  for (const person of people) {
    const name = normalizeQuarkPersonName(person.full_name);
    const login = String(person.registration ?? "")
      .trim()
      .toUpperCase();
    if (name) byName.set(name, [...(byName.get(name) ?? []), person]);
    if (login) byLogin.set(login, [...(byLogin.get(login) ?? []), person]);
  }
  const linked = windows.map((window): LinkedWindow => {
    const names = byName.get(normalizeQuarkPersonName(window.technician_name)) ?? [];
    const logins = window.login ? (byLogin.get(window.login) ?? []) : [];
    const candidates =
      names.length && logins.length
        ? logins.filter((person) => names.includes(person))
        : logins.length
          ? logins
          : names;
    return {
      window,
      person: candidates.length === 1 ? (candidates[0] ?? null) : null,
      ambiguous:
        candidates.length > 1 || (candidates.length === 0 && names.length > 0 && logins.length > 0),
    };
  });
  // Don't merge different TOA logins onto one Quark person solely by name.
  const loginsByPersonDay = new Map<string, Set<string>>();
  for (const { window, person } of linked) {
    if (!person || !window.login) continue;
    const key = punchDayKey(dateForPerson(person, window.work_date));
    const logins = loginsByPersonDay.get(key) ?? new Set<string>();
    logins.add(window.login);
    loginsByPersonDay.set(key, logins);
  }
  return linked.map((entry) =>
    entry.person &&
    (loginsByPersonDay.get(punchDayKey(dateForPerson(entry.person, entry.window.work_date)))
      ?.size ?? 0) > 1
      ? { ...entry, person: null, ambiguous: true }
      : entry,
  );
}

export function quarkDeviationDays(linked: readonly LinkedWindow[]): QuarkPunchDay[] {
  const targets = new Map<string, QuarkPunchDay>();
  for (const { person, window } of linked) {
    if (!person) continue;
    const target = dateForPerson(person, window.work_date);
    targets.set(punchDayKey(target), target);
  }
  return [...targets.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, target]) => target);
}

export function buildQuarkDeviations(
  linked: readonly LinkedWindow[],
  punches: readonly QuarkPunchWindow[],
  buckets: readonly string[] = [],
): QuarkDeviationRow[] {
  const selectedBuckets = new Set(buckets);
  const punchWindows = new Map(punches.map((row) => [punchDayKey(row), row]));
  const groups = new Map<string, [LinkedWindow, ...LinkedWindow[]]>();
  for (const entry of linked) {
    const { window, person } = entry;
    if (selectedBuckets.size && !selectedBuckets.has(window.bucket)) continue;
    const key = person
      ? punchDayKey(dateForPerson(person, window.work_date))
      : JSON.stringify([window.bucket, window.resource_key, window.work_date]);
    const rows = groups.get(key);
    if (rows) rows.push(entry);
    else groups.set(key, [entry]);
  }
  return [...groups]
    .map(([key, rows]): QuarkDeviationRow => {
      const { window, person, ambiguous } = rows[0];
      const starts = rows.flatMap(({ window }) =>
        window.first_minute === null ? [] : [window.first_minute],
      );
      const ends = rows.flatMap(({ window }) =>
        window.last_minute === null ? [] : [window.last_minute],
      );
      const toaStart = starts.length ? Math.min(...starts) : null;
      const toaEnd = ends.length ? Math.max(...ends) : null;
      const punch = person ? punchWindows.get(key) : undefined;
      const quarkStart = punch?.first_minute ?? null;
      const quarkEnd = punch && punch.distinct_marks > 1 ? punch.last_minute : null;
      let status: DeviationStatus;
      let startDelta = null;
      let endDelta = null;
      if (!person) status = ambiguous ? "ambiguous" : "unlinked";
      else if (toaStart === null || toaEnd === null) status = "noToa";
      else if (toaStart === toaEnd) status = "incompleteToa";
      else if (quarkStart === null) status = "noPunches";
      else if (quarkEnd === null) status = "incompletePunches";
      else {
        status = "compared";
        startDelta = toaStart - quarkStart;
        endDelta = quarkEnd - toaEnd;
      }
      return {
        key,
        technicianKey: person ? personKey(person) : key,
        date: window.work_date,
        name: person?.full_name ?? window.technician_name,
        person,
        logins: [
          ...new Set(rows.flatMap(({ window }) => (window.login ? [window.login] : []))),
        ].sort(),
        buckets: [...new Set(rows.map(({ window }) => window.bucket))].sort(),
        status,
        quarkStart,
        quarkEnd,
        toaStart,
        toaEnd: toaEnd === toaStart ? null : toaEnd,
        startDelta,
        endDelta,
        totalDelta: startDelta !== null && endDelta !== null ? startDelta + endDelta : null,
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name, "pt-BR"));
}

export function matchesQuarkDeviationScope(row: QuarkDeviationRow, scope: QuarkDeviationScope) {
  const { person } = row;
  if (scope.unit !== "all" && String(person?.unit_id) !== scope.unit) return false;
  if (scope.city !== "all" && (!person || resolvePersonCity(person) !== scope.city)) return false;
  if (scope.sector !== "all" && (!person || resolvePersonSector(person) !== scope.sector))
    return false;
  if (scope.supervisor !== "all" && person?.directory?.supervisor !== scope.supervisor)
    return false;
  const search = normalizeQuarkPersonName(scope.search);
  return (
    !search ||
    [row.name, ...row.logins, person?.registration, person?.job_title].some((value) =>
      normalizeQuarkPersonName(value).includes(search),
    )
  );
}

export function formatDeviation(minutes: number | null): string {
  return minutes === null ? "—" : `${minutes > 0 ? "+" : ""}${formatMinutes(minutes)}`;
}

export function summarizeQuarkDeviations(rows: readonly QuarkDeviationRow[]) {
  type Totals = { count: number; start: number; end: number; total: number };
  const zero = () => ({ count: 0, start: 0, end: 0, total: 0 });
  const totals: Totals = zero();
  const byTechnician = new Map<string, Totals & { name: string; login: string }>();
  const byDate = new Map<string, Totals & { date: string }>();
  for (const row of rows) {
    if (row.startDelta === null || row.endDelta === null || row.totalDelta === null) continue;
    const tech = byTechnician.get(row.technicianKey) ?? {
      ...zero(),
      name: row.name,
      login: row.logins[0] ?? row.person?.registration ?? "",
    };
    const day = byDate.get(row.date) ?? { ...zero(), date: row.date };
    for (const item of [totals, tech, day]) {
      item.count++;
      item.start += row.startDelta;
      item.end += row.endDelta;
      item.total += row.totalDelta;
    }
    byTechnician.set(row.technicianKey, tech);
    byDate.set(row.date, day);
  }
  return {
    ...totals,
    pending: rows.length - totals.count,
    technicians: [...byTechnician.entries()]
      .map(([key, item]) => ({ ...item, key }))
      .sort(
        (a, b) => Math.abs(b.total) - Math.abs(a.total) || a.name.localeCompare(b.name, "pt-BR"),
      ),
    days: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)),
  };
}
