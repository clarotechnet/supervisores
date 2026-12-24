import type { SchedulePerson } from "./types";
import { scheduleCodeKind } from "./schedule-import";

export function scheduleMonthDates(month: string): string[] {
  const [year = 0, monthNumber = 1] = month.split("-").map(Number);
  const dayCount = new Date(year, monthNumber, 0, 12).getDate();
  return Array.from(
    { length: dayCount },
    (_, index) => `${month.slice(0, 7)}-${String(index + 1).padStart(2, "0")}`,
  );
}

// A duty filter always belongs to the city/front/month already selected.
// Use today for the current month and its first day for another month.
export function scheduleDutyDate(month: string, chosen: string, today: string): string {
  if (!/^\d{4}-(0[1-9]|1[0-2])(?:-01)?$/.test(month)) return "";
  const dates = scheduleMonthDates(month);
  if (dates.includes(chosen)) return chosen;
  return dates.includes(today) ? today : (dates[0] ?? "");
}

export function schedulePeopleOnDuty(people: SchedulePerson[], date: string): SchedulePerson[] {
  if (!date) return [];
  return people.filter((person) => {
    const code = person.assignments[date]?.trim();
    return !!code && scheduleCodeKind(code) === "work";
  });
}

export function schedulePeopleOnDutyInMonth(
  people: SchedulePerson[],
  month: string,
): SchedulePerson[] {
  if (!scheduleDutyDate(month, "", "")) return [];
  const dates = scheduleMonthDates(month);
  return people.filter((person) =>
    dates.some((date) => {
      const code = person.assignments[date]?.trim();
      return !!code && scheduleCodeKind(code) === "work";
    }),
  );
}

// Keep selections that also exist in the next city/sector/month.
export function reconcileScheduleSelection(names: string[], people: SchedulePerson[]): string[] {
  const available = new Set(people.map((person) => person.name));
  const retained = names.filter((name) => available.has(name));
  return retained.length ? retained : people[0] ? [people[0].name] : [];
}

export function scheduleDayTotals(people: SchedulePerson[], dates: string[]) {
  return dates.map((date) => {
    let work = 0;
    let off = 0;
    for (const person of people) {
      const code = person.assignments[date]?.trim();
      if (!code) continue;
      const kind = scheduleCodeKind(code);
      if (kind === "work") work += 1;
      if (kind === "off") off += 1;
    }
    return { date, work, off };
  });
}

export function compactScheduleCode(code: string): string {
  if (!code.trim()) return "—";
  const kind = scheduleCodeKind(code);
  if (kind === "off") return "F";
  if (kind === "vacation") return "Fé";
  if (kind === "leave") return "L";
  if (kind === "absence") return "FALTA";
  if (kind === "certificate") return "AT";
  return code.trim().replace(/^t\.?\s*(\d+)$/i, "T$1");
}

export const SCHEDULE_FIRST_SHIFT_CODES = "T1 = M. 1";

export const SCHEDULE_KIND_STYLE = {
  work: "border-primary/30 bg-primary/10 text-primary",
  off: "border-slate-700 bg-slate-700 text-white shadow-sm dark:border-slate-200 dark:bg-slate-200 dark:text-slate-950",
  vacation: "border-warning/40 bg-warning-soft text-warning-foreground",
  leave:
    "border-navy/20 bg-navy/10 text-navy dark:border-sky-400/30 dark:bg-sky-400/15 dark:text-sky-200",
  absence:
    "border-red-600/50 bg-red-600/15 text-red-600 dark:border-red-400/50 dark:bg-red-500/20 dark:text-red-300",
  certificate:
    "border-teal-600/45 bg-teal-500/15 text-teal-700 dark:border-teal-400/45 dark:bg-teal-400/15 dark:text-teal-300",
} as const;

export const SCHEDULE_T2_STYLE =
  "border-navy/20 bg-navy text-white dark:border-blue-400/40 dark:bg-blue-600";
