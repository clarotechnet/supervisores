import { qualityCityKey, qualityCityLabel } from "./quality-city";
import { nameKey, type QualityLogin } from "./quality-directory";
import { vistoriaMonthLabel } from "./vistoria-period";

export const VISTORIA_CODES = [108, 110, 205, 206, 303, 305] as const;
export const VISTORIA_CITIES = ["FORTALEZA", "NATAL/PARNAMIRIM", "MOSSORO", "RECIFE"] as const;
export const NO_VISTORIA_SUPERVISOR = "sem-vinculo";
export const VISTORIA_SUPERVISOR_BATCH_LIMIT = 1000;
export type VistoriaCode = (typeof VISTORIA_CODES)[number];
export type VistoriaCity = (typeof VISTORIA_CITIES)[number];

export interface VistoriaInput {
  work_day: string;
  contract: string;
  installer: string;
  service: string;
  close_code: VistoriaCode;
  close_reason: string;
  neighborhood: string;
  observation: string;
  supervisor: string;
}

export interface VistoriaRecord extends VistoriaInput {
  city: VistoriaCity;
  supervisor_manual?: string | null;
}

export const vistoriaCityLabel = qualityCityLabel;
export function isVistoriaCity(value: string): value is VistoriaCity {
  return (VISTORIA_CITIES as readonly string[]).includes(value);
}

export function isVistoriaCode(value: number): value is VistoriaCode {
  return (VISTORIA_CODES as readonly number[]).includes(value);
}

export function vistoriaKey(row: Pick<VistoriaInput, "work_day" | "contract">) {
  return JSON.stringify([row.work_day, row.contract]);
}

export function vistoriaRecordKey(row: Pick<VistoriaRecord, "city" | "work_day" | "contract">) {
  return JSON.stringify([row.city, row.work_day, row.contract]);
}

// Relatórios já trazem nomes curtos. Somente aceite uma abreviação em ordem,
// com o mesmo primeiro nome, quando há exatamente um cadastro possível na cidade.
const nameTokens = (value: string) =>
  nameKey(value)
    .split(/[^A-Z0-9]+/)
    .filter((token) => token && !["DE", "DA", "DO", "DAS", "DOS", "E"].includes(token));
const tokensMatch = (short: string[], full: string[]) => {
  if (short.length < 2 || short[0] !== full[0]) return false;
  let found = 0;
  for (const part of full) if (part === short[found]) found++;
  return found === short.length;
};

export function identifyVistoriaRows(rows: readonly VistoriaRecord[], directory: QualityLogin[]) {
  const byFirstName = new Map<string, Array<{ entry: QualityLogin; tokens: string[] }>>();
  for (const entry of directory) {
    const tokens = nameTokens(entry.full_name);
    if (tokens.length < 2 || !entry.city) continue;
    const key = JSON.stringify([qualityCityKey(entry.city), tokens[0]]);
    const list = byFirstName.get(key) ?? [];
    list.push({ entry, tokens });
    byFirstName.set(key, list);
  }
  const matches = new Map<string, QualityLogin | undefined>();
  return rows.map((row) => {
    const name = nameKey(row.installer);
    const cacheKey = JSON.stringify([row.city, name]);
    if (!matches.has(cacheKey)) {
      const tokens = nameTokens(row.installer);
      const pool = byFirstName.get(JSON.stringify([row.city, tokens[0]])) ?? [];
      const exact = pool.filter((candidate) => nameKey(candidate.entry.full_name) === name);
      const candidates = exact.length
        ? exact
        : pool.filter((candidate) => tokensMatch(tokens, candidate.tokens));
      matches.set(cacheKey, candidates.length === 1 ? candidates[0]!.entry : undefined);
    }
    const match = matches.get(cacheKey);
    const manual = row.supervisor_manual?.trim();
    const supervisorName = manual || row.supervisor || match?.supervisor || "";
    return {
      ...row,
      technicianKey: JSON.stringify([row.city, match?.login || name]),
      technicianName: match?.full_name || row.installer,
      supervisorKey: supervisorName ? nameKey(supervisorName) : NO_VISTORIA_SUPERVISOR,
      supervisorName: supervisorName || "Sem supervisor",
      supervisorSource: manual
        ? "Manual"
        : row.supervisor
          ? "Arquivo"
          : supervisorName
            ? "Cadastro atual"
            : "Sem vínculo",
      reasonKey: JSON.stringify([row.close_code, nameKey(row.close_reason)]),
      reasonLabel: `${row.close_code} · ${row.close_reason || "Motivo não informado"}`,
    };
  });
}

export type VistoriaViewRow = ReturnType<typeof identifyVistoriaRows>[number];

export function groupVistoriaSupervisorEdits(rows: readonly VistoriaViewRow[]) {
  const groups = new Map<string, VistoriaViewRow[]>();
  for (const row of rows) {
    const group = groups.get(row.technicianKey) ?? [];
    group.push(row);
    groups.set(row.technicianKey, group);
  }
  return [...groups]
    .map(([key, records]) => ({
      key,
      city: records[0]!.city,
      name: records[0]!.technicianName,
      records,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR") || a.city.localeCompare(b.city));
}

export interface VistoriaFilters {
  city: string;
  day: string;
  supervisor: string;
  technician: string;
  reason: string;
}
export const emptyVistoriaFilters: VistoriaFilters = {
  city: "",
  day: "",
  supervisor: "",
  technician: "",
  reason: "",
};

export function filterVistorias(rows: VistoriaViewRow[], filters: VistoriaFilters) {
  return rows.filter(
    (row) =>
      (!filters.city || row.city === filters.city) &&
      (!filters.day || row.work_day === filters.day) &&
      (!filters.supervisor || row.supervisorKey === filters.supervisor) &&
      (!filters.technician || row.technicianKey === filters.technician) &&
      (!filters.reason || row.reasonKey === filters.reason),
  );
}

export interface VistoriaCount {
  key: string;
  label: string;
  count: number;
  detail?: string;
}

function countRows(
  rows: VistoriaViewRow[],
  fields: (row: VistoriaViewRow) => Omit<VistoriaCount, "count">,
) {
  const mapped = new Map<string, VistoriaCount>();
  for (const row of rows) {
    const entry = fields(row);
    const previous = mapped.get(entry.key);
    if (previous) previous.count++;
    else mapped.set(entry.key, { ...entry, count: 1 });
  }
  return [...mapped.values()].sort(
    (a, b) => b.count - a.count || a.label.localeCompare(b.label, "pt-BR"),
  );
}

export function summarizeVistorias(rows: VistoriaViewRow[]) {
  const technicians = countRows(rows, (row) => ({
    key: row.technicianKey,
    label: row.technicianName,
    detail: vistoriaCityLabel(row.city),
  }));
  const reasons = countRows(rows, (row) => ({ key: row.reasonKey, label: row.reasonLabel }));
  const supervisors = countRows(rows, (row) => ({
    key: row.supervisorKey,
    label: row.supervisorName,
  }));
  const days = countRows(rows, (row) => ({ key: row.work_day, label: row.work_day })).sort((a, b) =>
    a.key.localeCompare(b.key),
  );
  const peakCount = days.reduce((max, day) => Math.max(max, day.count), 0);
  const byMonth = new Map<string, VistoriaCount>();
  for (const day of days) {
    const key = day.key.slice(0, 7);
    const month = byMonth.get(key);
    if (month) month.count += day.count;
    else byMonth.set(key, { key, label: vistoriaMonthLabel(key), count: day.count });
  }
  return {
    total: rows.length,
    technicians,
    reasons,
    supervisors,
    days,
    peakDays: days.filter((day) => day.count === peakCount),
    months: [...byMonth.values()],
    unlinked: supervisors.find((entry) => entry.key === NO_VISTORIA_SUPERVISOR)?.count ?? 0,
  };
}
