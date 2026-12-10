export interface VistoriaPeriod {
  from: string;
  through: string;
}

export function isVistoriaMonth(value: string) {
  return /^20\d{2}-(0[1-9]|1[0-2])$/.test(value);
}

function shiftMonth(month: string, delta: number) {
  const [year, number] = month.split("-").map(Number);
  return new Date(Date.UTC(year!, number! - 1 + delta, 1)).toISOString().slice(0, 7);
}

export function recentVistoriaPeriod(through: string): VistoriaPeriod {
  const from = shiftMonth(through, -2);
  return { from: from < "2000-01" ? "2000-01" : from, through };
}

export function vistoriaPeriodBounds({ from, through }: VistoriaPeriod) {
  if (!isVistoriaMonth(from) || !isVistoriaMonth(through) || from > through)
    throw Error("Selecione um intervalo de meses válido.");
  return { start: `${from}-01`, end: `${shiftMonth(through, 1)}-01` };
}

export function vistoriaMonthLabel(month: string) {
  return `${month.slice(5)}/${month.slice(0, 4)}`;
}

export function vistoriaPeriodLabel(period: VistoriaPeriod | null) {
  if (!period) return "Todo o histórico";
  const start = vistoriaMonthLabel(period.from);
  return period.from === period.through
    ? start
    : `${start} a ${vistoriaMonthLabel(period.through)}`;
}
