// Used by the Escalas form and the Edge Function. Never accepts an arbitrary
// HTTP endpoint: only an exact tab ID from a native Google spreadsheet URL.
export const CUSTOM_SCHEDULE_SOURCE = "Google Sheets · Frente cadastrada";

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
    .filter((front) => front.links.some((link) => link.city === city))
    .map(({ sector, label }) => ({ value: sector, label }));
}
