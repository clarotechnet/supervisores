import {
  parseSlaTarget,
  slaLogBreakdown,
  slaLogCodeOptions,
  slaMonthlyBreakdowns,
  slaMonthlyOutsideTarget,
  SLA_TARGET_DIMENSIONS,
  type SlaChartGroup,
  type SlaChartMode,
} from "@/lib/sla-breakdowns";
import type { SlaRecord } from "@/lib/sla-warranty";
import styleText from "./sla-breakdowns.css?inline";

type ServiceValue = { name: string; sla: number; total: number; rows: SlaChartGroup[] };
type Drill = (rows: SlaChartGroup[], title: string, note?: string) => void;
type ChartPoint = {
  label: string;
  value: number | null;
  context: string;
  open?: () => void;
};
const integer = new Intl.NumberFormat("pt-BR");
const decimal = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });
const percent = (value: number) => `${decimal.format(value)}%`;
const quantity = (count: number, label: string) =>
  `${integer.format(count)} ${label}${count === 1 ? "" : "s"}`;
const volume = (count: number, mode: SlaChartMode) =>
  quantity(count, mode === "tasks" ? "tarefa" : "atendimento");
const width = (value: number) => `${Math.min(100, Math.max(0, value))}%`;

export function mountSlaBreakdowns(doc: Document, drill: Drill) {
  function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  const hint = (text: string) => el("p", "sla-extra-note", text);
  const empty = (text: string) => el("p", "sla-extra-empty", text);
  const root = el("section", "sla-extra");
  root.id = "slaBreakdowns";
  const style = el("style", undefined, styleText);
  root.setAttribute("aria-label", "Detalhamentos do SLA");
  doc.querySelector(".daily-card")!.before(root);
  root.append(style);
  function card(title: string, chartId: string) {
    const surface = el("article", "card sla-extra-card");
    const header = el("header", "card-header sla-extra-card-header");
    const heading = el("h2", undefined, title);
    heading.id = `${chartId}Title`;
    header.append(heading);
    const body = el("div", "sla-extra-body");
    const chart = el("div", "sla-extra-chart");
    chart.id = chartId;
    chart.setAttribute("role", "group");
    chart.setAttribute("aria-labelledby", heading.id);
    surface.append(header, body);
    body.append(chart);
    return { surface, body, chart };
  }
  const main = el("div", "sla-extra-grid sla-extra-grid-pair");
  const services = card("SLA por ordem de serviço", "slaOrderTypeChart");
  services.body.prepend(hint("SLA e volume por tipo de O.S. da base, ordenados por volume."));
  const code = card("Logs e representatividade por código de baixa", "slaLogsByCodeChart");
  const codeLabel = el("label", "sla-extra-field", "Código de baixa do ofensor");
  const codeSelect = el("select", "sla-extra-input");
  codeSelect.id = "slaLogCodeFilter";
  codeLabel.htmlFor = codeSelect.id;
  codeLabel.append(codeSelect);
  const codeNote = hint("");
  code.body.prepend(codeLabel, codeNote);
  main.append(services.surface, code.surface);

  const indicators = el("div", "sla-extra-grid sla-extra-grid-pair");
  const product = card("SLA mensal por produto", "slaProductMonthlyChart");
  const migration = card("SLA mensal por migração", "slaMigrationMonthlyChart");
  const technology = card("SLA mensal por tecnologia", "slaTechnologyMonthlyChart");
  indicators.append(product.surface, migration.surface);

  const target = card("Fora da meta de SLA", "slaOutsideTargetChart");
  const targetInput = el("input", "sla-extra-input sla-extra-target");
  targetInput.id = "slaTargetInput";
  targetInput.inputMode = "decimal";
  targetInput.placeholder = "Ex.: 95";
  targetInput.setAttribute("aria-describedby", "slaTargetHint");
  const targetLabel = el("label", "sla-extra-field", "Meta de SLA (%)");
  targetLabel.htmlFor = targetInput.id;
  targetLabel.append(targetInput);
  const goalNote = hint("");
  goalNote.id = "slaTargetHint";
  goalNote.setAttribute("aria-live", "polite");
  target.body.prepend(targetLabel, goalNote);
  root.append(main, indicators, technology.surface, target.surface);

  const logDist = doc.getElementById("logDistChart")!;
  const logCard = logDist.closest("article")!;
  logCard.querySelector("h2")!.textContent = "Logs e representatividade";
  logCard.querySelector(".small-note")!.textContent =
    "Volume de logs por faixa e participação no total de logs do recorte.";

  let groups: SlaChartGroup[] = [];
  let raw: SlaRecord[] = [];
  let mode: SlaChartMode = "attendance";
  let months: string[] = [];

  function columns(points: ChartPoint[], color?: string) {
    const chart = el("div", "sla-extra-columns");
    if (color) chart.style.setProperty("--sla-extra-fill", color);
    for (const point of points) {
      const item = point.open ? el("button", "sla-extra-column") : el("div", "sla-extra-column");
      if (point.open && item instanceof HTMLButtonElement) {
        item.type = "button";
        item.addEventListener("click", point.open);
      }
      const number = point.value === null ? "—" : percent(point.value);
      const title = [point.label, number, point.context].join(" · ");
      item.title = title;
      if (item.tagName === "BUTTON") item.setAttribute("aria-label", title);
      const track = el("span", "sla-extra-column-track");
      track.setAttribute("aria-hidden", "true");
      if (point.value !== null) {
        const bar = el("span", "sla-extra-column-bar");
        bar.style.height = width(point.value);
        track.append(bar);
      }
      item.append(
        el("strong", "sla-extra-percent", number),
        track,
        el("span", "sla-extra-axis-label", point.label),
        el("small", "sla-extra-context", point.context),
      );
      chart.append(item);
    }
    return chart;
  }
  function renderServices(data: ServiceValue[]) {
    const rows = data.filter((d) => Number.isFinite(d.sla)).sort((a, b) => b.total - a.total);
    if (!rows.length) {
      services.chart.replaceChildren(empty("Sem serviços neste recorte."));
      return;
    }
    const list = el("div", "sla-extra-ranks");
    for (const entry of rows) {
      const button = el("button", "sla-extra-rank");
      button.type = "button";
      button.title = `${entry.name} · SLA ${percent(entry.sla)} · ${volume(entry.total, mode)}`;
      button.addEventListener("click", () => drill(entry.rows, `SLA por O.S. · ${entry.name}`));
      const label = el("span", "sla-extra-rank-label");
      label.append(
        el("strong", undefined, entry.name),
        el("small", undefined, volume(entry.total, mode)),
      );
      const track = el("span", "sla-extra-rank-track");
      track.setAttribute("aria-hidden", "true");
      const bar = el("span");
      bar.style.width = width(entry.sla);
      track.append(bar);
      button.append(label, track, el("strong", "sla-extra-percent", percent(entry.sla)));
      list.append(button);
    }
    services.chart.replaceChildren(list);
  }
  function renderLogs(destination: HTMLElement, selected?: string) {
    const buckets = slaLogBreakdown(groups, selected);
    if (!buckets.length) {
      destination.replaceChildren(empty("Nenhum atendimento com log neste recorte."));
      return;
    }
    const points = buckets.map((bucket) => ({
      label: `${quantity(bucket.quantity, "log")} por atendimento`,
      value: bucket.share,
      context: `${quantity(bucket.total, "log")} · ${volume(bucket.rows.length, "attendance")}`,
      open: () =>
        drill(
          bucket.rows,
          `${quantity(bucket.quantity, "log")} por atendimento${selected ? ` · baixa ${selected}` : ""}`,
          `A faixa concentra ${percent(bucket.share)} dos logs exibidos neste gráfico.`,
        ),
    }));
    destination.replaceChildren(columns(points));
  }
  function renderCodeSelection() {
    renderLogs(code.chart, codeSelect.value);
  }
  function updateCodes() {
    const codes = slaLogCodeOptions(groups);
    const previous = codeSelect.value;
    codeSelect.replaceChildren(el("option", undefined, "Todos os códigos"));
    codeSelect.options[0]!.value = "";
    for (const item of codes) {
      const option = el("option", undefined, item);
      option.value = item;
      codeSelect.append(option);
    }
    codeSelect.value = codes.includes(previous) ? previous : "";
    codeSelect.disabled = !codes.length;
    codeNote.textContent = !codes.length
      ? "Os logs continuam disponíveis no gráfico geral."
      : "O código seleciona atendimentos. O gráfico soma todos os logs deles, sem atribuir cada log ao código selecionado.";
    if (codes.length) renderCodeSelection();
    else
      code.chart.replaceChildren(empty("Sem código de baixa do ofensor disponível neste recorte."));
  }
  codeSelect.addEventListener("change", renderCodeSelection);
  function panel(title: string, content: HTMLElement) {
    const cell = el("section", "sla-extra-slice");
    cell.append(el("h3", undefined, title), content);
    return cell;
  }
  function renderMonthly() {
    const data = slaMonthlyBreakdowns(groups, mode);
    months = data.months;
    for (const { field, node, labels, colors } of [
      {
        field: "product",
        node: product.chart,
        labels: "produto TV ou Virtua",
        colors: ["#765387", "#ab540e"],
      },
      {
        field: "migration",
        node: migration.chart,
        labels: "migração",
        colors: ["#667085", "#28738b"],
      },
      {
        field: "technology",
        node: technology.chart,
        labels: "tecnologia",
        colors: ["#28738b", "#765387", "#667085", "#ab540e"],
      },
    ] as const) {
      if (!groups.length) {
        node.replaceChildren(empty("Sem registros neste recorte."));
        continue;
      }
      const excluded = data.unclassified[field];
      if (excluded === groups.length) {
        node.replaceChildren(empty(`A fonte não identifica ${labels} neste recorte.`));
        continue;
      }
      const grid = el(
        "div",
        `sla-extra-grid sla-extra-grid-${field === "technology" ? "four" : "pair"}`,
      );
      data[field].forEach((series, index) => {
        const points = series.points.map<ChartPoint>(({ month, metric, rows }) => ({
          label: month,
          value: metric?.sla ?? null,
          context: metric ? volume(metric.total, mode) : "Sem dados",
          ...(metric && { open: () => drill(rows, `SLA · ${series.label} · ${month}`) }),
        }));
        grid.append(
          panel(
            series.label,
            points.some((point) => point.value !== null)
              ? columns(points, colors[index])
              : empty("Sem dados no recorte."),
          ),
        );
      });
      node.replaceChildren(grid);
      if (excluded)
        node.append(
          hint(
            `Fora deste detalhamento: ${volume(excluded, "attendance")} sem classificação de ${labels}.`,
          ),
        );
    }
  }
  function renderTarget() {
    const goal = parseSlaTarget(targetInput.value);
    targetInput.setAttribute("aria-invalid", String(goal === null && !!targetInput.value.trim()));
    goalNote.textContent =
      goal === null
        ? "Informe a meta (de 0,01% a 100%) para comparar cidades, parceiras e técnicos."
        : `Meta de ${percent(goal)}. Participação mensal entre as entidades identificadas com base de SLA.`;
    if (goal === null || !months.length) {
      target.chart.replaceChildren(
        empty(goal === null ? "Meta ainda não informada." : "Sem dados no recorte."),
      );
      return;
    }
    const grid = el("div", "sla-extra-grid sla-extra-grid-three");
    for (const series of slaMonthlyOutsideTarget(raw, months, mode, goal)) {
      const definition = SLA_TARGET_DIMENSIONS[series.dimension];
      grid.append(
        panel(
          definition.title,
          series.points.some((point) => point.total)
            ? columns(
                series.points.map((point) => ({
                  label: point.month,
                  value: point.percent,
                  context: point.total
                    ? `${integer.format(point.outside)} de ${integer.format(point.total)}`
                    : "Sem dados",
                })),
                "#aa323e",
              )
            : empty(`A fonte não identifica ${definition.singular} neste recorte.`),
        ),
      );
    }
    target.chart.replaceChildren(grid);
  }
  targetInput.addEventListener("change", renderTarget);
  targetInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") targetInput.blur();
  });

  return {
    clearCode() {
      codeSelect.value = "";
    },
    render(
      nextGroups: SlaChartGroup[],
      nextRaw: SlaRecord[],
      byService: ServiceValue[],
      nextMode: SlaChartMode,
    ) {
      groups = nextGroups;
      raw = nextRaw;
      mode = nextMode;
      renderServices(byService);
      renderLogs(logDist);
      updateCodes();
      renderMonthly();
      renderTarget();
    },
  };
}
