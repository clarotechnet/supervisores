import { ESTOQUE_CITY_LABELS, isEstoqueSchedule } from "./schedule-custom-front.ts";

const months = [
  "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
  "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
];

export const FRONT_LABELS: Record<string, string> = {
  "adesao-servico": "Adesão-Serviço",
  mdu: "MDU",
  vt: "VT",
  construcao: "Construção",
  mossoro: "Mossoró",
  desconexao: "Desconexão",
  "controle-operacional": "Controle",
  controle: "Controle",
  instalacao: "Instalação",
  manutencao: "Manutenção",
  supervisao: "Supervisão",
};

export function namedScheduleMonthTitle(city: string, sector: string, month: string) {
  const label = isEstoqueSchedule(city, sector)
    ? "Estoque " + ESTOQUE_CITY_LABELS[city]
    : Object.hasOwn(FRONT_LABELS, sector) ? FRONT_LABELS[sector] : undefined;
  const period = /^(20\d{2})-(0[1-9]|1[0-2])$/.exec(month.slice(0, 7));
  if (!label || !period) return null;
  return months[Number(period[2]) - 1] + " " + period[1]!.slice(2) + " " + label;
}

export function matchesOperationalTitle(
  city: string, sector: string, month: string, title: string, legacy: string,
) {
  return title === legacy || title === namedScheduleMonthTitle(city, sector, month);
}
