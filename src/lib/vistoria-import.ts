import { qualityCityKey } from "./quality-city";
import { nameKey } from "./quality-directory";
import {
  isVistoriaCity,
  isVistoriaCode,
  vistoriaCityLabel,
  vistoriaKey,
  type VistoriaCity,
  type VistoriaInput,
} from "./vistoria-supervisores";

const MAX_ROWS = 50_000;
export const MAX_VISTORIA_IMPORT = 10_000;
const MAX_COLUMNS = 100;
const EMPTY_CITY = new Set(["", "-", "N/A", "NULL", "NAO INFORMADO", "SEM INFORMACAO"]);

const headerKey = (value: unknown) => nameKey(value).replace(/[^A-Z0-9]/g, "");
const content = (value: unknown): unknown => {
  if (!value || typeof value !== "object" || value instanceof Date) return value;
  if ("result" in value) return content(value.result);
  if ("richText" in value && Array.isArray(value.richText))
    return value.richText.map((part: { text?: string }) => part.text ?? "").join("");
  if ("text" in value) return value.text;
  return "";
};
const text = (value: unknown) => String(content(value) ?? "").trim();
const codeNumber = (value: unknown) => {
  const label = text(value);
  return /^\d+(?:[.,]0+)?$/.test(label) ? Number(label.replace(",", ".")) : NaN;
};

function workDay(value: unknown, date1904: boolean) {
  const cell = content(value);
  let date: Date | undefined;
  if (cell instanceof Date) date = cell;
  else if (typeof cell === "number" && Number.isFinite(cell) && cell > 0) {
    const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
    date = new Date(epoch + Math.floor(cell) * 86_400_000);
  } else {
    const label = text(cell);
    const iso = label.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|[ T])/);
    const br = label.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:$|\s)/);
    if (!iso && !br) return "";
    const [, year, month, day] = iso ?? [undefined, br?.[3], br?.[2], br?.[1]];
    if (!year || !month || !day) return "";
    date = new Date(Date.UTC(+year, +month - 1, +day));
    if (
      date.getUTCFullYear() !== +year ||
      date.getUTCMonth() !== +month - 1 ||
      date.getUTCDate() !== +day
    )
      return "";
  }
  return date &&
    Number.isFinite(date.getTime()) &&
    date.getUTCFullYear() >= 2000 &&
    date.getUTCFullYear() <= 2099
    ? date.toISOString().slice(0, 10)
    : "";
}

function vistoriaHeader(row: readonly unknown[]) {
  const headers = row.map((value) => headerKey(text(value)));
  const col = (...names: string[]) => headers.findIndex((label) => names.includes(label));
  const cols = {
    day: col("DATA"),
    contract: col("NUMCONTRATO", "NUMEROCONTRATO", "NCONTRATO", "CONTRATO"),
    service: col("SERVICO", "TIPOSERVICO"),
    installer: col("INSTALADOR", "TECNICO"),
    code: col("CODBAIXA", "CODIGOBAIXA", "COD", "CODIGO"),
    reason: col("DESCCODBAIXA", "DESCBAIXA", "DESCRICAOBAIXA", "MOTIVO"),
    supervisor: col("SUPERVISOR"),
    neighborhood: col("BAIRRO"),
    observation: col("OBSERVACAOBAIXA"),
    city: col("CIDADE", "MUNICIPIO"),
  };
  if ([cols.day, cols.contract, cols.service, cols.installer, cols.code].some((i) => i < 0))
    return null;
  const raw = col("DATADABAIXA", "DATABAIXA", "NUMOS", "NUMEROOS", "NUMEROWO") >= 0;
  return { cols, raw };
}

export interface VistoriaImport {
  records: VistoriaInput[];
  profile: "bruto" | "tratado";
  fileCity: VistoriaCity | null;
  missingCity: number;
  total: number;
  duplicates: number;
  outsideCodes: number;
  invalid: number;
  days: string[];
}

export function parseVistoriaMatrix(
  rows: readonly unknown[][],
  city?: VistoriaCity,
  date1904 = false,
): VistoriaImport {
  const headerIndex = rows.slice(0, 12).findIndex((row) => !!vistoriaHeader(row));
  const header = headerIndex < 0 ? null : vistoriaHeader(rows[headerIndex]!);
  if (!header) throw Error("Não encontrei Data, Contrato, Serviço, Instalador e Cód. Baixa.");
  const { cols, raw } = header;
  const records: VistoriaInput[] = [];
  const seen = new Set<string>();
  const days = new Set<string>();
  let fileCity: VistoriaCity | null = null;
  let total = 0,
    duplicates = 0,
    outsideCodes = 0,
    invalid = 0,
    missingCity = 0;
  for (const [offset, row] of rows.slice(headerIndex + 1).entries()) {
    if (!row.some((value) => text(value))) continue;
    total++;
    const cityKey = qualityCityKey(text(row[cols.city]));
    const rowCity = EMPTY_CITY.has(cityKey) ? "" : cityKey;
    if (rowCity) {
      const line = headerIndex + offset + 2;
      if (!isVistoriaCity(rowCity))
        throw Error(
          `Linha ${line}: cidade ${vistoriaCityLabel(rowCity)} não cadastrada em Vistorias.`,
        );
      if (city && rowCity !== city)
        throw Error(
          `Linha ${line}: cidade ${vistoriaCityLabel(rowCity)} não pertence a ${vistoriaCityLabel(city)}. Confira o arquivo e a cidade escolhida.`,
        );
      if (fileCity && rowCity !== fileCity)
        throw Error(
          `O XLSX mistura áreas diferentes (${vistoriaCityLabel(fileCity)} e ${vistoriaCityLabel(rowCity)}). Envie um arquivo por área.`,
        );
      fileCity = rowCity;
    }
    const contract = text(row[cols.contract]).toUpperCase();
    const day = workDay(row[cols.day], date1904);
    // No bruto, reproduz a macro: guarda o primeiro contrato na ordem do arquivo
    // antes de verificar o código. No tratado ou histórico, não perde outros dias.
    if (raw && contract) {
      if (seen.has(contract)) {
        duplicates++;
        continue;
      }
      seen.add(contract);
    }
    const code = codeNumber(row[cols.code]);
    if (!isVistoriaCode(code)) {
      outsideCodes++;
      continue;
    }
    const installer = text(row[cols.installer]);
    const service = text(row[cols.service]);
    if (!day || !contract || !installer || !service) {
      invalid++;
      continue;
    }
    const key = vistoriaKey({ work_day: day, contract });
    if (!raw && seen.has(key)) {
      duplicates++;
      continue;
    }
    if (!raw) seen.add(key);
    const supervisor = text(row[cols.supervisor]);
    const candidate: VistoriaInput = {
      work_day: day,
      contract,
      installer,
      service,
      close_code: code,
      close_reason: text(row[cols.reason]),
      neighborhood: text(row[cols.neighborhood]),
      observation: text(row[cols.observation]),
      supervisor: ["", "-", "SEM SUPERVISOR", "NAO INFORMADO", "NULL"].includes(nameKey(supervisor))
        ? ""
        : supervisor,
    };
    if (
      Object.entries(candidate).some(
        ([field, value]) =>
          typeof value === "string" && value.length > (field === "observation" ? 2000 : 240),
      )
    )
      throw Error(
        `Linha ${headerIndex + offset + 2}: campo de texto extenso demais para importar.`,
      );
    records.push(candidate);
    if (!rowCity) missingCity++;
    days.add(day);
    if (records.length > MAX_VISTORIA_IMPORT)
      throw Error("Limite de 10 mil vistorias por importação. Divida por período.");
  }
  return {
    records,
    profile: raw ? "bruto" : "tratado",
    fileCity,
    missingCity,
    total,
    duplicates,
    outsideCodes,
    invalid,
    days: [...days].sort(),
  };
}

export async function readVistoriaWorkbook(file: File, city?: VistoriaCity) {
  if (!/\.xlsx$/i.test(file.name) || file.size > 32 * 1024 * 1024)
    throw Error("Selecione um arquivo .xlsx de até 32 MB.");
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await file.arrayBuffer());
  const sheets = [...workbook.worksheets].sort(
    (a, b) =>
      Number(nameKey(b.name) === "ORDENS DE SERVICO") -
      Number(nameKey(a.name) === "ORDENS DE SERVICO"),
  );
  for (const sheet of sheets) {
    const width = Math.min(MAX_COLUMNS, sheet.columnCount);
    const rowAt = (number: number) =>
      Array.from({ length: width }, (_, i) => sheet.getRow(number).getCell(i + 1).value);
    if (
      !Array.from({ length: Math.min(12, sheet.rowCount) }, (_, i) => rowAt(i + 1)).some(
        vistoriaHeader,
      )
    )
      continue;
    if (sheet.rowCount > MAX_ROWS)
      throw Error("A planilha excede 50 mil linhas. Divida o arquivo por período.");
    const rows = Array.from({ length: sheet.rowCount }, (_, i) => rowAt(i + 1));
    return parseVistoriaMatrix(rows, city, !!workbook.properties.date1904);
  }
  throw Error("Nenhuma aba com as colunas de Vistorias foi encontrada.");
}
