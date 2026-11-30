import {
  VT_CITIES,
  vtHasPaymentBonus,
  vtNonPaymentReason,
  vtTime,
  type VtPayment,
  type VtPeriod,
} from "./vt-revisitas";

type VtPaymentClosureRow = Pick<
  VtPayment,
  "technician" | "productive" | "revisits" | "days" | "entry" | "base" | "discount"
> & { login: string; bonus?: VtPayment["bonus"]; total: number; nonPaymentReason?: string };

type VtClosureColumnKey = Exclude<keyof VtPaymentClosureRow, "nonPaymentReason">;

export type VtPaymentClosureSource = Pick<VtPeriod, "city" | "period" | "closed_at" | "snapshot">;

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const decimal = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });
const closedTime = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Fortaleza",
});

export const VT_PAYMENT_CLOSURE_TITLE = "Fechamento Pagamento Revisitas VT";
const filePrefix = `technet-${VT_PAYMENT_CLOSURE_TITLE.toLowerCase().replaceAll(" ", "-")}`;
export const vtClosureMoney = (cents: number | null) =>
  cents === null ? "-" : money.format(cents / 100);
const VT_CLOSURE_COLUMNS = [
  { key: "technician", label: "Técnico", width: 218, excelWidth: 46 },
  { key: "login", label: "Login", width: 68, excelWidth: 15 },
  { key: "productive", label: "O.S. produtivas", width: 78, excelWidth: 17 },
  { key: "revisits", label: "Revisitas", width: 54, excelWidth: 11 },
  { key: "days", label: "Dias", width: 40, excelWidth: 10 },
  { key: "entry", label: "Média de entrada", width: 86, excelWidth: 19 },
  { key: "base", label: "Base", width: 72, excelWidth: 14 },
  { key: "discount", label: "Desconto", width: 72, excelWidth: 14 },
  { key: "bonus", label: "Bônus", width: 68, excelWidth: 14 },
  { key: "total", label: "Pagamento final", width: 94, excelWidth: 19 },
] as const satisfies ReadonlyArray<{
  key: VtClosureColumnKey;
  label: string;
  width: number;
  excelWidth: number;
}>;

export type VtPaymentClosure = {
  city: string;
  month: string;
  competence: string;
  closedAt: string;
  file: string;
  columns: ReadonlyArray<(typeof VT_CLOSURE_COLUMNS)[number]>;
  rows: VtPaymentClosureRow[];
  total: number;
};

export function vtPaymentClosure(source: VtPaymentClosureSource): VtPaymentClosure | null {
  // The exports must use the saved snapshot, never the current preview or technician filter.
  if (!source.closed_at || !source.snapshot?.payments.length) return null;
  const showBonus = vtHasPaymentBonus(source.city);
  const rows: VtPaymentClosureRow[] = [];
  for (const row of source.snapshot.payments) {
    if (row.total === null || !Number.isSafeInteger(row.total)) return null;
    const nonPaymentReason = row.total === 0 ? vtNonPaymentReason(row.nonPaymentReason) : undefined;
    rows.push({
      technician: row.technician,
      login: row.login || row.attendance?.login || "",
      productive: row.productive,
      revisits: row.revisits,
      days: row.days,
      entry: row.entry,
      base: row.base,
      discount: row.discount,
      ...(showBonus ? { bonus: row.bonus ?? null } : {}),
      total: row.total,
      ...(nonPaymentReason && { nonPaymentReason }),
    });
  }
  const month = source.period.slice(0, 7);
  const citySlug = source.city === "natal" ? "natal-parnamirim" : source.city;
  return {
    city: VT_CITIES[source.city],
    month,
    competence: `${month.slice(5)}/${month.slice(0, 4)}`,
    closedAt: closedTime.format(new Date(source.closed_at)),
    file: `${filePrefix}-${citySlug}-${month}`,
    columns: showBonus
      ? VT_CLOSURE_COLUMNS
      : VT_CLOSURE_COLUMNS.filter(({ key }) => key !== "bonus"),
    rows: rows.sort(
      (a, b) => a.technician.localeCompare(b.technician, "pt-BR") || a.login.localeCompare(b.login),
    ),
    total: rows.reduce((sum, row) => sum + row.total, 0),
  };
}

export function vtClosureIsMoneyColumn(
  key: VtClosureColumnKey,
): key is "base" | "discount" | "bonus" | "total" {
  return key === "base" || key === "discount" || key === "bonus" || key === "total";
}

export function vtClosureDisplay(row: VtPaymentClosureRow, key: VtClosureColumnKey): string {
  if (vtClosureIsMoneyColumn(key)) return vtClosureMoney(row[key] ?? null);
  if (key === "entry") return row.entry === null ? "-" : vtTime(row.entry);
  if (key === "technician" || key === "login") return row[key] || "-";
  const value = row[key];
  return value === null ? "-" : decimal.format(value);
}

export function vtClosureExcelValue(row: VtPaymentClosureRow, key: VtClosureColumnKey) {
  if (key === "entry") return row.entry === null ? null : row.entry / 86400;
  if (vtClosureIsMoneyColumn(key)) {
    const cents = row[key];
    return cents == null ? null : cents / 100;
  }
  return row[key];
}
