import type { Tables } from "@/integrations/supabase/types";
import { normalizeQuarkPersonName } from "@/lib/quark-directory-import";

export type QuarkToaWindowInput = Omit<Tables<"quark_toa_windows">, "bucket" | "updated_at">;

export interface QuarkToaImport {
  windows: QuarkToaWindowInput[];
  activityCount: number;
  completedCount: number;
  ignoredStatuses: number;
  invalidRows: number;
  ambiguousGroups: number;
}

type CellRow = readonly unknown[];
type FileRows = readonly CellRow[];

function cellValue(value: unknown): unknown {
  if (value && typeof value === "object") {
    if ("result" in value) return cellValue(value.result);
    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => cellText(part)).join("");
    }
    if ("text" in value) return value.text;
  }
  return value;
}

function cellText(value: unknown): string {
  return String(cellValue(value) ?? "")
    .trim()
    .replace(/\s+/g, " ");
}

function dayKey(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2099) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date.toISOString().slice(0, 10)
    : null;
}

function workDate(cell: unknown, date1904: boolean): string | null {
  const value = cellValue(cell);
  const date =
    value instanceof Date
      ? value
      : typeof value === "number" && value > 0 && value < 100_000
        ? new Date(
            Date.UTC(date1904 ? 1904 : 1899, date1904 ? 0 : 11, date1904 ? 1 : 30) +
              Math.floor(value) * 86_400_000,
          )
        : null;
  if (date && !Number.isNaN(date.getTime())) {
    return dayKey(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
  }
  const text = cellText(cell);
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(text);
  if (br)
    return dayKey(Number(br[3]) + (br[3]?.length === 2 ? 2000 : 0), Number(br[2]), Number(br[1]));
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  return iso ? dayKey(Number(iso[1]), Number(iso[2]), Number(iso[3])) : null;
}

function minuteOfDay(cell: unknown): number | null {
  const value = cellValue(cell);
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.getUTCHours() * 60 + value.getUTCMinutes();
  }
  if (typeof value === "number") {
    return value >= 0 && value < 1 ? Math.min(1439, Math.floor(value * 1440 + 1e-7)) : null;
  }
  const match = /^(\d{1,2}):([0-5]\d)(?::[0-5]\d(?:[.,]\d+)?)?$/.exec(cellText(cell));
  return match && Number(match[1]) < 24 ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function activityColumns(row: CellRow) {
  const fields = row.map((cell) => normalizeQuarkPersonName(cellText(cell)));
  const find = (...aliases: string[]) => fields.findIndex((value) => aliases.includes(value));
  const name = find("RECURSO", "NOME DO RECURSO");
  const login = find("LOGIN DO TECNICO", "LOGIN TECNICO");
  const date = find("DATA", "DATA DA ATIVIDADE");
  const status = find("STATUS DA ATIVIDADE", "STATUS ATIVIDADE");
  const end = find("FIM");
  if (name < 0 || login < 0 || date < 0 || status < 0 || end < 0) return null;
  return { name, login, date, status, end, start: find("INICIO"), id: find("ID DO RECURSO") };
}

function findHeader(rows: FileRows) {
  for (let index = 0; index < Math.min(rows.length, 30); index++) {
    const columns = activityColumns(rows[index] ?? []);
    if (columns) return { index, columns };
  }
  return null;
}

interface Activity {
  name: string;
  nameKey: string;
  date: string;
  login: string;
  resourceId: string;
  completion: number | null;
}

function remember(map: Map<string, Set<string>>, key: string, value: string) {
  const choices = map.get(key) ?? new Set<string>();
  map.set(key, choices);
  choices.add(value);
}

export function parseQuarkToaRows(sheets: readonly FileRows[], date1904 = false): QuarkToaImport {
  const result: QuarkToaImport = {
    windows: [],
    activityCount: 0,
    completedCount: 0,
    ignoredStatuses: 0,
    invalidRows: 0,
    ambiguousGroups: 0,
  };
  const rows: Activity[] = [];
  let found = false;
  for (const sheet of sheets) {
    const header = findHeader(sheet);
    if (!header) continue;
    found = true;
    const { columns: c, index } = header;
    for (const row of sheet.slice(index + 1)) {
      if (!row.some((cell) => cellText(cell))) continue;
      if (normalizeQuarkPersonName(cellText(row[c.name])) === "RECURSO" && activityColumns(row))
        continue; // Repeated export header.
      result.activityCount++;
      const name = cellText(row[c.name]);
      const nameKey = normalizeQuarkPersonName(name);
      const rawLogin = cellText(row[c.login]).toUpperCase();
      const login =
        /^[A-Z0-9][A-Z0-9._@-]{0,79}$/.test(rawLogin) &&
        !["NULL", "N/A", "NA", "0"].includes(rawLogin)
          ? rawLogin
          : "";
      const rawId = cellText(row[c.id]).toUpperCase();
      const resourceId =
        /^[A-Z0-9][A-Z0-9._-]{0,119}$/.test(rawId) && !["NULL", "NA", "0"].includes(rawId)
          ? rawId
          : "";
      const date = workDate(row[c.date], date1904);
      const status = normalizeQuarkPersonName(cellText(row[c.status]));
      if (!date || !nameKey || name.length > 180 || !status) {
        result.invalidRows++;
        continue;
      }
      let completion: number | null = null;
      if (status !== "CONCLUIDO") {
        result.ignoredStatuses++;
      } else {
        const start = minuteOfDay(row[c.start]);
        const end = minuteOfDay(row[c.end]);
        if (end === null || (start !== null && end < start)) {
          // The current rule only compares same-day windows; never guess an overnight time.
          result.invalidRows++;
          continue;
        }
        completion = end;
        result.completedCount++;
      }
      rows.push({ name, nameKey, date, login, resourceId, completion });
    }
  }
  if (!found) {
    throw new Error(
      "Não encontrei as colunas Recurso, Login do Técnico, Data, Status da Atividade e Fim do TOA.",
    );
  }

  // "Concluiu Atividade" can belong to someone else. Recover a missing login only
  // from the same resource/day (name used only if it has a unique identity).
  const idsByName = new Map<string, Set<string>>();
  const idsByNameLogin = new Map<string, Set<string>>();
  const loginsByName = new Map<string, Set<string>>();
  for (const row of rows) {
    const key = `${row.date}|${row.nameKey}`;
    if (row.resourceId) remember(idsByName, key, row.resourceId);
    if (row.login) {
      remember(loginsByName, key, row.login);
      if (row.resourceId) remember(idsByNameLogin, `${key}|${row.login}`, row.resourceId);
    }
  }
  const groups = new Map<string, { key: string; rows: Activity[] }>();
  const unmapped = new Set<string>();
  for (const row of rows) {
    const nameDay = `${row.date}|${row.nameKey}`;
    const logins = loginsByName.get(nameDay);
    const ids = idsByName.get(nameDay);
    const loginIds = row.login ? idsByNameLogin.get(`${nameDay}|${row.login}`) : undefined;
    const resourceId =
      row.resourceId ||
      (loginIds?.size === 1 ? [...loginIds][0] : "") ||
      (ids?.size === 1 && (!row.login || (logins?.size ?? 0) <= 1) ? [...ids][0] : "");
    if (!resourceId && ((ids?.size ?? 0) > 0 || (!row.login && (logins?.size ?? 0) > 1))) {
      unmapped.add(nameDay);
      continue;
    }
    const login = row.login || (logins?.size === 1 ? [...logins][0] : "");
    const key = resourceId ? `R:${resourceId}` : login ? `L:${login}` : `N:${row.nameKey}`;
    const groupKey = `${row.date}|${key}`;
    const group = groups.get(groupKey) ?? { key, rows: [] };
    group.rows.push(row);
    groups.set(groupKey, group);
  }
  result.ambiguousGroups = unmapped.size;
  for (const group of groups.values()) {
    const first = group.rows[0];
    if (!first) continue;
    const logins = new Set(group.rows.map((row) => row.login).filter(Boolean));
    const names = new Set(group.rows.map((row) => row.nameKey));
    if (logins.size > 1 || names.size > 1) {
      result.ambiguousGroups++;
      continue;
    }
    let login = [...logins][0] ?? null;
    if (!login) {
      const nameDay = `${first.date}|${first.nameKey}`;
      const candidates = loginsByName.get(nameDay);
      if (candidates?.size === 1 && (idsByName.get(nameDay)?.size ?? 0) <= 1) {
        login = [...candidates][0] ?? null;
      }
    }
    let min: number | null = null;
    let max: number | null = null;
    for (const { completion } of group.rows) {
      if (completion === null) continue;
      min = min === null ? completion : Math.min(min, completion);
      max = max === null ? completion : Math.max(max, completion);
    }
    result.windows.push({
      work_date: first.date,
      resource_key: group.key,
      technician_name: first.name,
      login,
      first_minute: min,
      last_minute: max,
    });
  }
  result.windows.sort(
    (a, b) =>
      a.work_date.localeCompare(b.work_date) || a.resource_key.localeCompare(b.resource_key),
  );
  return result;
}

function readDelimited(source: string, delimiter: string, limit = Infinity): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        field += '"';
        index++;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && !field) {
      quoted = true;
    } else if (char === delimiter) {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[index + 1] === "\n") index++;
      row.push(field);
      rows.push(row);
      if (rows.length >= limit) return rows;
      row = [];
      field = "";
    } else field += char;
  }
  if (quoted) throw new Error("O CSV do TOA está incompleto: há um campo com aspas não fechadas.");
  if (field || row.length) rows.push([...row, field]);
  return rows;
}

function decodeCsv(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(buffer);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(buffer);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder("windows-1252").decode(buffer);
  }
}

export function suggestQuarkToaBucket(fileName: string): string {
  return (
    /^Atividades[-_ ]+(.+?)[_\s-]+\d{1,2}[_\s.-]+\d{1,2}[_\s.-]+\d{2,4}(?:[\s(._-]|$)/i
      .exec(fileName.replace(/\.(xlsx|csv)$/i, ""))?.[1]
      ?.trim()
      .toUpperCase() ?? ""
  );
}

const flatWorksheetPart = /^sheet\d+\.xml$/;
const flatWorkbookMetadata =
  /^(?:workbook|styles|sharedStrings)\.xml$|^_rels\/workbook\.xml\.rels$/;
const packageMetadata = new Set(["[Content_Types].xml", "_rels/.rels"]);

async function normalizeFlatToaXlsx(buffer: ArrayBuffer) {
  const { strFromU8, strToU8, unzipSync, zipSync } = await import("fflate");
  let remaining = 128 * 1024 * 1024;
  const parts = unzipSync(new Uint8Array(buffer), {
    filter: ({ name, originalSize }) => {
      if (
        !flatWorksheetPart.test(name) &&
        !flatWorkbookMetadata.test(name) &&
        !packageMetadata.has(name)
      )
        return false;
      remaining -= originalSize;
      if (remaining < 0) throw new Error("O XLSX do TOA excede o limite de descompactação.");
      return true;
    },
  });
  if (
    !parts["workbook.xml"] ||
    !parts["_rels/workbook.xml.rels"] ||
    !Object.keys(parts).some((path) => flatWorksheetPart.test(path))
  )
    return undefined;

  // The TOA places these XML parts at the ZIP root. ExcelJS looks for them under xl/.
  const mappedPath = (path: string) =>
    flatWorksheetPart.test(path)
      ? `xl/worksheets/${path}`
      : flatWorkbookMetadata.test(path)
        ? `xl/${path}`
        : path;
  const compatible: Record<string, Uint8Array> = {};
  for (const [path, part] of Object.entries(parts)) {
    const workbookRels = path === "_rels/workbook.xml.rels";
    compatible[mappedPath(path)] =
      workbookRels || packageMetadata.has(path)
        ? strToU8(
            strFromU8(part).replace(
              /(\b(?:Target|PartName)\s*=\s*)(["'])(\/?)([^"'<>]*)\2/g,
              (tag, attribute: string, quote: string, root: string, target: string) => {
                const relocated = mappedPath(target);
                if (!Object.hasOwn(parts, target) || relocated === target) return tag;
                const relative = workbookRels && !root ? relocated.slice("xl/".length) : relocated;
                return `${attribute}${quote}${root}${relative}${quote}`;
              },
            ),
          )
        : part;
  }
  return zipSync(compatible, { level: 1 }).buffer;
}

export async function parseQuarkToaFile(
  file: Pick<File, "name" | "size" | "arrayBuffer">,
): Promise<QuarkToaImport> {
  if (!/\.(xlsx|csv)$/i.test(file.name)) throw new Error("Escolha um arquivo TOA .xlsx ou .csv.");
  if (file.size > 20 * 1024 * 1024) {
    throw new Error("O arquivo excede 20 MB. Exporte um intervalo menor por bucket.");
  }
  const buffer = await file.arrayBuffer();
  if (/\.csv$/i.test(file.name)) {
    const csv = decodeCsv(buffer);
    const delimiter = [",", ";", "\t"].find((candidate) => {
      try {
        return Boolean(findHeader(readDelimited(csv, candidate, 30)));
      } catch {
        return false;
      }
    });
    if (!delimiter) throw new Error("Não encontrei o cabeçalho de atividades do TOA no CSV.");
    return parseQuarkToaRows([readDelimited(csv, delimiter)]);
  }
  const { default: ExcelJS } = await import("exceljs");
  let workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  if (!workbook.worksheets.length) {
    const compatible = await normalizeFlatToaXlsx(buffer);
    if (!compatible) throw new Error("Não encontrei uma aba de atividades no XLSX do TOA.");
    workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(compatible);
  }
  const sheets = workbook.worksheets.map((sheet) => {
    const rows: unknown[][] = [];
    sheet.eachRow((row) => {
      if (Array.isArray(row.values)) rows.push(row.values.slice(1));
    });
    return rows;
  });
  return parseQuarkToaRows(sheets, workbook.properties?.date1904 ?? false);
}
