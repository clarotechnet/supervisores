// Used by the Escalas form and the Edge Function. Never accepts an arbitrary
// HTTP endpoint: only an exact tab ID from a native Google spreadsheet URL.
export const CUSTOM_SCHEDULE_SOURCE = "Google Sheets · Frente cadastrada";

// Estoque continua como frente cadastrada, mesmo quando a aba é criada pelo gerador.
export const ESTOQUE_FIRST_GENERATION_MONTH = "2027-01";
export const ESTOQUE_CITY_LABELS = {
  natal: "Natal",
  mossoro: "Mossoró",
  fortaleza: "Fortaleza",
  recife: "Recife",
} as const;

export function isEstoqueSchedule(
  city: string,
  sector: string,
): city is keyof typeof ESTOQUE_CITY_LABELS {
  return sector === "estoque" && Object.hasOwn(ESTOQUE_CITY_LABELS, city);
}

const tabWords = (title: string) =>
  title.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^a-z0-9]+/);

export const isEstoqueTabTitle = (title: string) => tabWords(title).includes("estoque");

export function estoqueTabMatchesCity(title: string, city: string) {
  const words = tabWords(title);
  const named = Object.keys(ESTOQUE_CITY_LABELS).filter((key) => words.includes(key));
  // Natal e Mossoró compartilham o arquivo RN. Uma aba sem cidade no título
  // ainda pode ser vinculada pelo gid, mas uma de outra cidade não é um modelo.
  return named.length === 0 || (named.length === 1 && named[0] === city);
}

export const RESERVED_SCHEDULE_FRONTS = new Set([
  "adesao-servico",
  "mdu",
  "vt",
  "construcao",
  "mossoro",
  "desconexao",
  "controle-operacional",
  "controle",
  "instalacao",
  "manutencao",
  "supervisao",
  "adesao",
  "servico",
]);

export type ScheduleCustomTab = { spreadsheet_id: string; sheet_id: number };
export type ScheduleCustomFrontLink = ScheduleCustomTab & {
  city: string;
  schedule_month: string;
  updated_at: string;
};
export type ScheduleCustomFront = {
  sector: string;
  label: string;
  links: ScheduleCustomFrontLink[];
};

export function scheduleCustomFrontIdentity(value: unknown) {
  if (typeof value !== "string" || /\p{Cc}/u.test(value)) return null;
  const label = value.trim().replace(/\s+/g, " ");
  const sector = label
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return label.length <= 80 && /^[a-z0-9][a-z0-9-]{1,79}$/.test(sector) ? { label, sector } : null;
}

export function scheduleTabFromUrl(value: unknown): ScheduleCustomTab | null {
  if (typeof value !== "string" || value.length > 1000) return null;
  try {
    const url = new URL(value.trim());
    if (url.origin !== "https://docs.google.com" || url.username || url.password) return null;
    const spreadsheet = /^\/spreadsheets\/d\/([A-Za-z0-9_-]{20,128})(?:\/edit)?\/?$/.exec(
      url.pathname,
    );
    if (!spreadsheet) return null;
    const gids = [
      ...url.searchParams.getAll("gid"),
      ...new URLSearchParams(url.hash.slice(1)).getAll("gid"),
    ];
    if (!gids.length || gids.some((id) => id !== gids[0] || !/^\d{1,10}$/.test(id))) return null;
    const sheetId = Number(gids[0]);
    if (sheetId > 2147483647) return null;
    return { spreadsheet_id: spreadsheet[1]!, sheet_id: sheetId };
  } catch {
    return null;
  }
}

export function scheduleCustomTabUrl(tab: ScheduleCustomTab) {
  return (
    "https://docs.google.com/spreadsheets/d/" + tab.spreadsheet_id + "/edit#gid=" + tab.sheet_id
  );
}

export function scheduleCustomLink(
  front: ScheduleCustomFront | undefined,
  city: string,
  month: string,
) {
  return front?.links.find((link) => link.city === city && link.schedule_month === month);
}

export function scheduleCustomOptions(fronts: readonly ScheduleCustomFront[], city: string) {
  return fronts
    .filter(
      (front) => isEstoqueSchedule(city, front.sector) || front.links.some((link) => link.city === city),
    )
    .map(({ sector, label }) => ({ value: sector, label }));
}
