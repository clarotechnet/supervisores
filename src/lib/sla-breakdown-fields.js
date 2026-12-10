// These fields are optional in both SLA import formats. Never infer a segment
// from the unit, the service description, or a missing flag.
const fields = {
  product: ["PRODUCT", "PRODUTO", "NM_PRODUTO", "DSC_PRODUTO", "DSC_PRODUTO_BI"],
  migration: [
    "MIGRATION",
    "MIGRACAO",
    "FLAG_MIGRACAO",
    "FL_MIGRACAO",
    "IND_MIGRACAO",
    "DSC_MIGRACAO",
    "NM_MIGRACAO",
    "FL_MIGRACAO_BI",
  ],
  technology: [
    "TECHNOLOGY",
    "TECNOLOGIA",
    "NM_TECNOLOGIA",
    "DSC_TECNOLOGIA",
    "DSC_TECNOLOGIA_BI",
    "NM_TECNOLOGIA_BI",
    "DSC_TECNOLOGIA_ACESSO",
  ],
  company: [
    "COMPANY",
    "NM_EMPRESA_EXECUCAO",
    "NM_EMPRESA_EXECUCAO_BI",
    "EMPRESA_EXECUCAO",
    "NM_PARCEIRA",
    "PARCEIRA",
  ],
};

const keys = new Map(
  Object.entries(fields).flatMap(([field, aliases]) =>
    aliases.map((alias, rank) => [alias, { field, rank }]),
  ),
);
const key = (value) =>
  String(value)
    .trim()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toUpperCase();
const missing = new Set(["", "NULL", "N/A", "NA", "NAO INFORMADO", "SEM INFORMACAO", "-", "-3"]);
const headerMatches = new Map();

export function addSlaBreakdownFields(row, source) {
  const ranks = {};
  for (const [header, raw] of Object.entries(source)) {
    if (raw == null || !["string", "number", "boolean"].includes(typeof raw)) continue;
    let match = headerMatches.get(header);
    if (match === undefined) {
      match = keys.get(key(header).replace(/[\s-]+/g, "_")) ?? null;
      if (headerMatches.size < 512) headerMatches.set(header, match);
    }
    if (!match || (ranks[match.field] ?? Infinity) <= match.rank) continue;
    if (match.field === "company" && row.company && ranks.company === undefined) continue;
    const value = String(raw).trim();
    if (missing.has(key(value))) continue;
    row[match.field] = value;
    ranks[match.field] = match.rank;
  }
}
