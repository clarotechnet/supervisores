import { isSlaOffenderChartCode } from "./sla-code-chart";
import { calc, groupRows, parseDate } from "./sla-math";
import type { SlaRecord } from "./sla-warranty";

export type SlaChartMode = "attendance" | "tasks";
export type SlaChartGroup = SlaRecord & {
  rows?: SlaRecord[];
  offenders?: { codes: string }[];
};

export const SLA_BREAKDOWN_LABELS = {
  product: ["TV", "Virtua"],
  migration: ["Não", "Sim"],
  technology: ["GPON", "HFC", "Híbrido", "Outros"],
} as const;
type Breakdown = keyof typeof SLA_BREAKDOWN_LABELS;
const BREAKDOWNS = Object.keys(SLA_BREAKDOWN_LABELS) as Breakdown[];
const missing = new Set(["", "-", "NULL", "N/A", "NA", "NAO INFORMADO", "SEM INFORMACAO", "-3"]);
const fold = (value: unknown) =>
  String(value ?? "")
    .trim()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/\s+/g, " ")
    .toUpperCase();
const known = (value: unknown) => {
  const text = fold(value);
  return missing.has(text) ? "" : text;
};
const productLabel = (value: unknown) => {
  const name = known(value);
  if (["TV", "TV DIGITAL", "TV POR ASSINATURA"].includes(name)) return "TV";
  if (["VIRTUA", "VIRTUA DIGITAL"].includes(name)) return "Virtua";
  return "";
};
const sliceLabel = (row: SlaRecord, field: Breakdown): string => {
  switch (field) {
    case "product":
      return productLabel(known(row.product) || row["segment"]);
    case "migration": {
      const flag = fold(row.migration);
      if (["S", "SIM", "TRUE", "1"].includes(flag)) return "Sim";
      if (["N", "NAO", "FALSE", "0"].includes(flag)) return "Não";
      return "";
    }
    case "technology": {
      const name = known(row.technology);
      if (!name) return "";
      if (name === "GPON" || name === "HFC") return name;
      if (["HIBRIDO", "HIBRIDA"].includes(name)) return "Híbrido";
      return "Outros";
    }
  }
};

function breakdownLabel(group: SlaChartGroup, field: Breakdown) {
  const rows = group.rows?.length ? group.rows : [group];
  const labels = new Set(rows.map((row) => sliceLabel(row, field)).filter(Boolean));
  // A contract/day contributes to a single segment only when its rows agree.
  return labels.size === 1 ? [...labels][0]! : "";
}

export function slaChartMonth(day: string) {
  const date = parseDate(day);
  return date ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}` : "";
}

export function slaMonthlyBreakdowns(groups: SlaChartGroup[], mode: SlaChartMode) {
  const dates = new Set<string>();
  const buckets = new Map<Breakdown, Map<string, Map<string, SlaChartGroup[]>>>();
  const unclassified = { product: 0, migration: 0, technology: 0 };
  for (const group of groups) {
    const month = slaChartMonth(group.reportDate);
    if (!month) continue;
    dates.add(month);
    for (const field of BREAKDOWNS) {
      const label = breakdownLabel(group, field);
      if (!label) {
        unclassified[field]++;
        continue;
      }
      const labels = buckets.get(field) ?? new Map<string, Map<string, SlaChartGroup[]>>();
      if (!buckets.has(field)) buckets.set(field, labels);
      const byMonth = labels.get(label) ?? new Map<string, SlaChartGroup[]>();
      if (!labels.has(label)) labels.set(label, byMonth);
      const rows = byMonth.get(month);
      if (rows) rows.push(group);
      else byMonth.set(month, [group]);
    }
  }
  const months = [...dates].sort();
  const series = (field: Breakdown) =>
    SLA_BREAKDOWN_LABELS[field].map((label) => ({
      label,
      points: months.map((month) => {
        const rows = buckets.get(field)?.get(label)?.get(month);
        return { month, rows: rows ?? [], metric: rows ? calc(rows, mode) : null };
      }),
    }));
  return {
    months,
    unclassified,
    product: series("product"),
    migration: series("migration"),
    technology: series("technology"),
  };
}

function logCodes(group: SlaChartGroup): string[] {
  if (group.sourceFormat !== "consolidated")
    return (group.offenders ?? []).map((row) => row.codes).filter(isSlaOffenderChartCode);
  const code = String(group["selectedCode"] ?? "").trim();
  // The consolidated format exposes only the selected offender. Do not
  // interpret the Excel code list or attribute all logs to this code.
  return /^\d+$/.test(code) ? [code] : [];
}

export function slaLogCodeOptions(groups: SlaChartGroup[]) {
  const codes = new Set<string>();
  for (const group of groups)
    if (group.logs > 0) for (const code of logCodes(group)) codes.add(code);
  return [...codes].sort((a, b) => Number(a) - Number(b));
}

export function slaLogBreakdown(groups: SlaChartGroup[], code = "") {
  const byQuantity = new Map<number, SlaChartGroup[]>();
  let denominator = 0;
  for (const group of groups) {
    if (group.logs <= 0 || (code && !logCodes(group).includes(code))) continue;
    denominator += group.logs;
    const rows = byQuantity.get(group.logs);
    if (rows) rows.push(group);
    else byQuantity.set(group.logs, [group]);
  }
  return [...byQuantity]
    .sort(([a], [b]) => a - b)
    .map(([quantity, rows]) => ({
      quantity,
      rows,
      total: quantity * rows.length,
      share: (quantity * rows.length * 100) / denominator,
    }));
}

export const SLA_TARGET_DIMENSIONS = {
  city: { title: "Cidades fora da meta", singular: "cidade" },
  company: { title: "Parceiras fora da meta", singular: "parceira" },
  tech: { title: "Técnicos fora da meta", singular: "técnico" },
} as const;
type TargetDimension = keyof typeof SLA_TARGET_DIMENSIONS;
const TARGET_DIMENSIONS = Object.keys(SLA_TARGET_DIMENSIONS) as TargetDimension[];

function entities(row: SlaRecord, dimension: TargetDimension) {
  if (dimension === "tech")
    return [
      ...new Set(
        String(row["tech"] ?? "")
          .split(",")
          .map(known)
          .filter(Boolean),
      ),
    ];
  const name = known(row[dimension]);
  return name ? [dimension === "city" ? JSON.stringify([name, known(row["uf"])]) : name] : [];
}

export function parseSlaTarget(value: string) {
  const text = value.trim();
  if (!/^\d{1,3}(?:[.,]\d{1,2})?$/.test(text)) return null;
  const target = Number(text.replace(",", "."));
  return target > 0 && target <= 100 ? target : null;
}

export function slaMonthlyOutsideTarget(
  rows: SlaRecord[],
  months: string[],
  mode: SlaChartMode,
  target: number,
) {
  const measurements = new Map<TargetDimension, Map<string, Map<string, SlaRecord[]>>>();
  for (const row of rows) {
    const month = slaChartMonth(row.reportDate);
    for (const dimension of TARGET_DIMENSIONS) {
      const keys = entities(row, dimension);
      if (!keys.length) continue;
      const byMonth = measurements.get(dimension) ?? new Map<string, Map<string, SlaRecord[]>>();
      if (!measurements.has(dimension)) measurements.set(dimension, byMonth);
      const byEntity = byMonth.get(month) ?? new Map<string, SlaRecord[]>();
      if (!byMonth.has(month)) byMonth.set(month, byEntity);
      for (const id of keys) {
        const records = byEntity.get(id);
        if (records) records.push(row);
        else byEntity.set(id, [row]);
      }
    }
  }
  return TARGET_DIMENSIONS.map((dimension) => ({
    dimension,
    points: months.map((month) => {
      let total = 0;
      let outside = 0;
      for (const records of measurements.get(dimension)?.get(month)?.values() ?? []) {
        const { sla } = calc(groupRows(records), mode);
        if (!Number.isFinite(sla)) continue;
        total++;
        if (sla < target) outside++;
      }
      return { month, total, outside, percent: total ? (outside * 100) / total : null };
    }),
  }));
}
