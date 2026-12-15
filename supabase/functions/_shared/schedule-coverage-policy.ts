/** Operational coverage policies confirmed by management, scoped by city, front and month. */
export const NATAL_ADESAO_COVERAGE = {
  sundayDutyCount: 3,
  holidayDutyCount: 3,
  lastSundayDutyCount: 10,
  exactCoverage: true,
} as const;

const FORTALEZA_INSTALACAO_COVERAGE = {
  sundayDutyCount: 2,
  lastSundayDutyCount: 6,
  sundayDutyRequiresLogin: true,
  exactCoverage: true,
} as const;

export const usesFortalezaInstallationDutyCoverage = (city: string, sector: string, month: string) =>
  city === "fortaleza" && sector === "instalacao" && month.slice(0, 7) >= "2027-01";

const nonLoginLabels = new Set(["SEMLOGIN", "FORATOA", "SUP", "SUPVT", "SUPERVISOR"]);
export function hasScheduleDutyLogin(login: string | undefined): boolean {
  const key = (login || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return key !== "" && !nonLoginLabels.has(key);
}

export const usesMossoroSaturdayCompensation = (city: string, sector: string) =>
  city === "mossoro" && sector === "mossoro";
export const fixedRestRequiresSaturday = (day: number | null | undefined) => day === 1 || day === 2;

export function scheduleCoveragePolicy<
  T extends {
    sundayDutyCount?: number | null;
    holidayDutyCount?: number | null;
    dateDutyOverrides?: Readonly<Record<string, number>>;
    mossoroSaturdayCompensation?: boolean;
  },
>(rule: T, city: string, sector: string, month: string): T {
  if (usesMossoroSaturdayCompensation(city, sector))
    return { ...rule, mossoroSaturdayCompensation: true };
  const period = month.slice(0, 7);
  const isFortalezaInstallation = usesFortalezaInstallationDutyCoverage(city, sector, period);
  const isNatalAdesao = city === "natal" && sector === "adesao-servico" && period >= "2026-12";
  if ((!isFortalezaInstallation && !isNatalAdesao) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(period))
    return rule;
  const [year, number] = period.split("-").map(Number);
  const last = new Date(Date.UTC(year!, number!, 0, 12));
  last.setUTCDate(last.getUTCDate() - last.getUTCDay());
  const coverage = isFortalezaInstallation ? FORTALEZA_INSTALACAO_COVERAGE : NATAL_ADESAO_COVERAGE;
  const overrides = {
    ...rule.dateDutyOverrides,
    [last.toISOString().slice(0, 10)]: coverage.lastSundayDutyCount,
  };
  if (isFortalezaInstallation) {
    // Refaz só as metas de domingo; não mexe na cobertura aprendida dos feriados.
    for (let day = last.getUTCDate() - 7; day > 0; day -= 7) {
      overrides[`${period}-${String(day).padStart(2, "0")}`] = coverage.sundayDutyCount;
    }
  }
  return {
    ...rule,
    ...coverage,
    dateDutyOverrides: overrides,
  };
}
