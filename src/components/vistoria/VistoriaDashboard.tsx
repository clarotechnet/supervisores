import { useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ClipboardCheck, Download, FileText, FileUp, ImageIcon, RefreshCw } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/hooks/useAuth";
import { qualityKeys } from "@/hooks/useQualityLoading";
import { formatShortDate, todayKey } from "@/lib/date-utils";
import { vistoriaHeatData } from "@/lib/vistoria-geography";
import { isVistoriaMonth, recentVistoriaPeriod, vistoriaPeriodLabel } from "@/lib/vistoria-period";
import { fetchQualityDirectory } from "@/services/quality";
import {
  fetchLatestVistoriaDay,
  fetchVistorias,
  setVistoriaSupervisor,
  vistoriaError,
} from "@/services/vistoria-supervisores";
import {
  NO_VISTORIA_SUPERVISOR,
  VISTORIA_CITIES,
  VISTORIA_CODES,
  emptyVistoriaFilters,
  filterVistorias,
  identifyVistoriaRows,
  summarizeVistorias,
  vistoriaCityLabel,
  vistoriaRecordKey,
  type VistoriaCount,
  type VistoriaFilters,
  type VistoriaViewRow,
} from "@/lib/vistoria-supervisores";
import { VistoriaImportDialog } from "./VistoriaImportDialog";
import { VistoriaHeatMap } from "./VistoriaHeatMap";
import { VistoriaSupervisorDialog } from "./VistoriaSupervisorDialog";

const count = new Intl.NumberFormat("pt-BR");
const quantity = (n: number, singular: string) =>
  `${count.format(n)} ${singular}${n === 1 ? "" : "s"}`;
const percent = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 1 });
const card = "min-w-0 rounded-xl border border-border bg-card";
const control = "h-9 w-full min-w-0 rounded-lg border border-border bg-background px-2 text-sm";
const PAGE_SIZE = 20;

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid min-w-0 content-start gap-1 text-xs font-medium">
      {label}
      {children}
    </label>
  );
}

function Ranking({
  title,
  rows,
  selected,
  onSelect,
  total,
}: {
  title: string;
  rows: VistoriaCount[];
  selected: string;
  onSelect: (key: string) => void;
  total: number;
}) {
  const max = rows[0]?.count || 1;
  return (
    <section className={`${card} p-4`}>
      <h2 className="font-semibold">{title}</h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Clique em uma linha para filtrar o painel.
      </p>
      <div className="mt-3 grid max-h-80 gap-1 overflow-y-auto">
        {rows.map((row) => (
          <button
            key={row.key}
            type="button"
            aria-pressed={selected === row.key}
            onClick={() => onSelect(row.key)}
            className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(32px,0.5fr)_3ch] items-center gap-3 rounded-md px-2 py-1.5 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring aria-pressed:bg-primary/10"
            title={`${row.label}: ${count.format(row.count)} (${percent.format(row.count / total)} do recorte)`}
          >
            <span className="min-w-0 text-sm [overflow-wrap:anywhere]">
              {row.label}
              {row.detail && (
                <small className="block text-xs text-muted-foreground">{row.detail}</small>
              )}
            </span>
            <span aria-hidden="true" className="h-2 rounded-full bg-muted">
              <span
                className="block h-full rounded-full bg-primary"
                style={{ width: `${(row.count / max) * 100}%` }}
              />
            </span>
            <strong className="text-right text-sm tabular-nums">{count.format(row.count)}</strong>
          </button>
        ))}
      </div>
    </section>
  );
}

function VolumeBars({
  rows,
  onSelect,
  monthly = false,
}: {
  rows: VistoriaCount[];
  onSelect?: (key: string) => void;
  monthly?: boolean;
}) {
  const max = rows.reduce((highest, row) => Math.max(highest, row.count), 1);
  return (
    <section className={`${card} p-4`}>
      <h2 className="font-semibold">{monthly ? "Vistorias por mês" : "Vistorias por dia"}</h2>
      <p className="mt-1 text-xs text-muted-foreground">
        {monthly
          ? "Somente meses com registros no recorte. O ranking abaixo soma o período selecionado."
          : "Somente dias com registros no recorte. Clique para detalhar um dia."}
      </p>
      <div className="mt-3 flex items-end gap-2 overflow-x-auto pb-2">
        {rows.map((row) => {
          const label = monthly ? row.label : formatShortDate(row.key);
          const value = `${label}: ${quantity(row.count, "vistoria")}`;
          const Bar = onSelect ? "button" : "div";
          return (
            <Bar
              key={row.key}
              {...(onSelect ? { type: "button" as const, onClick: () => onSelect(row.key) } : {})}
              title={value}
              aria-label={onSelect ? value : undefined}
              className={`grid min-w-16 max-w-28 flex-1 grid-rows-[112px_auto] gap-1 rounded px-1 py-1 text-center ${onSelect ? "hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring" : ""}`}
            >
              <span className="flex flex-col items-center justify-end border-b border-border">
                <strong className="text-xs tabular-nums">{count.format(row.count)}</strong>
                <span
                  aria-hidden="true"
                  className="block w-5 rounded-t bg-primary/85"
                  style={{ height: `${(row.count / max) * 85}px` }}
                />
              </span>
              <span className="text-xs text-muted-foreground">
                {monthly ? label : label.slice(0, 5)}
              </span>
            </Bar>
          );
        })}
      </div>
    </section>
  );
}

function Details({
  rows,
  onEditSupervisor,
}: {
  rows: VistoriaViewRow[];
  onEditSupervisor: ((row: VistoriaViewRow) => void) | undefined;
}) {
  const [requestedPage, setPage] = useState(0);
  const pages = Math.ceil(rows.length / PAGE_SIZE);
  const page = Math.min(requestedPage, Math.max(0, pages - 1));
  const visible = rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  return (
    <section className={`${card} overflow-hidden`}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <h2 className="font-semibold">Detalhamento das vistorias</h2>
        <span className="text-xs text-muted-foreground">{quantity(rows.length, "registro")}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[850px] text-left text-sm">
          <thead className="bg-muted/70 text-xs">
            <tr>
              {[
                "Data",
                "Técnico / supervisor",
                "Contrato",
                "Serviço / bairro",
                "Cód. e motivo da baixa",
              ].map((title) => (
                <th key={title} scope="col" className="px-4 py-2.5 font-semibold">
                  {title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr key={vistoriaRecordKey(row)} className="border-t border-border align-top">
                <td className="whitespace-nowrap px-4 py-2.5">
                  {formatShortDate(row.work_day)}
                  <small className="block text-muted-foreground">
                    {vistoriaCityLabel(row.city)}
                  </small>
                </td>
                <td className="px-4 py-2.5">
                  {row.technicianName}
                  <small className="block text-muted-foreground" title={row.supervisorSource}>
                    {row.supervisorName}
                    {row.supervisor_manual && " · Vínculo manual"}
                  </small>
                  {onEditSupervisor &&
                    (row.supervisorKey === NO_VISTORIA_SUPERVISOR || row.supervisor_manual) && (
                      <Button
                        type="button"
                        variant="link"
                        size="sm"
                        className="h-auto p-0 text-xs"
                        onClick={() => onEditSupervisor(row)}
                      >
                        {row.supervisor_manual ? "Editar supervisor" : "Atribuir supervisor"}
                      </Button>
                    )}
                </td>
                <td className="px-4 py-2.5 tabular-nums">{row.contract}</td>
                <td className="px-4 py-2.5">
                  {row.service}
                  {row.neighborhood && (
                    <small className="block text-muted-foreground">{row.neighborhood}</small>
                  )}
                </td>
                <td className="max-w-xs px-4 py-2.5 [overflow-wrap:anywhere]">
                  {row.reasonLabel}
                  {row.observation && (
                    <small className="block text-muted-foreground">{row.observation}</small>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border p-3 text-xs">
          <span>
            Página {page + 1} de {pages}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={page === 0}
            onClick={() => setPage(page - 1)}
          >
            Anterior
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={page + 1 >= pages}
            onClick={() => setPage(page + 1)}
          >
            Próxima
          </Button>
        </div>
      )}
    </section>
  );
}

export function VistoriaDashboard() {
  const { profile } = useAuth();
  return <AppShell fullWidth>{profile && <VistoriaContents key={profile.id} />}</AppShell>;
}

function VistoriaContents() {
  const { profile, isAdmin } = useAuth();
  const user = profile?.id;
  const client = useQueryClient();
  const queryKey = ["vistoria-supervisores", user] as const;
  const latest = useQuery({
    queryKey: [...queryKey, "latest"],
    queryFn: ({ signal }) => fetchLatestVistoriaDay(signal),
    staleTime: 60_000,
  });
  const [view, setView] = useState<"month" | "history">("month");
  const [choice, setChoice] = useState("");
  const [historyWindow, setHistoryWindow] = useState<"recent" | "custom" | "all">("recent");
  const [historyStart, setHistoryStart] = useState("");
  const [historyEnd, setHistoryEnd] = useState("");
  const latestMonth = latest.data?.slice(0, 7) || todayKey().slice(0, 7);
  const month = choice || latestMonth;
  const recent = recentVistoriaPeriod(latestMonth);
  const period =
    view === "month"
      ? { from: month, through: month }
      : historyWindow === "recent"
        ? recent
        : historyWindow === "all"
          ? null
          : { from: historyStart || recent.from, through: historyEnd || recent.through };
  const invalidPeriod = !!period && period.from > period.through;
  const waitsForLatest =
    view === "month"
      ? !choice
      : historyWindow === "recent" ||
        (historyWindow === "custom" && (!historyStart || !historyEnd));
  const data = useQuery({
    queryKey: [...queryKey, "period-with-supervisors", period],
    enabled: !invalidPeriod && (!waitsForLatest || latest.isSuccess),
    queryFn: ({ signal }) => fetchVistorias(period, signal),
    staleTime: 60_000,
  });
  const directory = useQuery({
    queryKey: qualityKeys.directory(user),
    enabled: !!data.data?.records.length,
    queryFn: ({ signal }) => fetchQualityDirectory(signal),
    staleTime: 60_000,
  });
  const [filters, setFilters] = useState<VistoriaFilters>(emptyVistoriaFilters);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [supervisorEdit, setSupervisorEdit] = useState<VistoriaViewRow[] | null>(null);
  const [exporting, setExporting] = useState<"xlsx" | "pdf" | "png" | null>(null);
  const [notice, setNotice] = useState("");
  const [exportError, setExportError] = useState("");
  const identified = useMemo(
    () => identifyVistoriaRows(data.data?.records ?? [], directory.data ?? []),
    [data.data, directory.data],
  );
  const cityRows = useMemo(
    () => identified.filter((row) => !filters.city || row.city === filters.city),
    [identified, filters.city],
  );
  const choices = useMemo(() => summarizeVistorias(cityRows), [cityRows]);
  const cityLatestDay = choices.days.at(-1)?.key;
  const technicianChoices = useMemo(
    () =>
      filters.supervisor
        ? summarizeVistorias(cityRows.filter((row) => row.supervisorKey === filters.supervisor))
            .technicians
        : choices.technicians,
    [cityRows, filters.supervisor, choices.technicians],
  );
  const scoped = useMemo(() => filterVistorias(identified, filters), [identified, filters]);
  const summary = useMemo(() => summarizeVistorias(scoped), [scoped]);
  const heat = useMemo(() => vistoriaHeatData(scoped), [scoped]);
  const select = (field: keyof VistoriaFilters, value: string) =>
    setFilters((current) => {
      const next = field === "city" ? emptyVistoriaFilters : current;
      return { ...next, ...(field === "supervisor" && { technician: "" }), [field]: value };
    });
  const toggle = (field: keyof VistoriaFilters, value: string) =>
    select(field, filters[field] === value ? "" : value);
  const errors = data.error ?? (waitsForLatest ? latest.error : null);
  const firstLoad = (waitsForLatest && latest.isPending) || (data.isPending && data.isFetching);
  const linking = identified.length > 0 && directory.isPending;
  const canEditSupervisors =
    isAdmin && !!data.data?.manualSupervisorAvailable && directory.isSuccess;
  const reason = summary.reasons[0];
  const tiedReasons = reason
    ? summary.reasons.filter((row) => row.count === reason.count).length
    : 0;

  const busy = !scoped.length || !!exporting || linking || !!errors;
  const periodLabel = filters.day ? formatShortDate(filters.day) : vistoriaPeriodLabel(period);
  const selectedSupervisor = choices.supervisors.find((item) => item.key === filters.supervisor);
  const selectedTechnician = technicianChoices.find((item) => item.key === filters.technician);
  const selectedReason = choices.reasons.find((item) => item.key === filters.reason);

  async function exportReport(format: "xlsx" | "pdf" | "png") {
    if (busy) return;
    setExportError("");
    setNotice("");
    setExporting(format);
    try {
      const scope = [
        filters.city ? vistoriaCityLabel(filters.city) : "Todas as cidades",
        selectedSupervisor ? `Supervisor: ${selectedSupervisor.label}` : "Todos os supervisores",
        ...(selectedTechnician ? [`Técnico: ${selectedTechnician.label}`] : []),
        ...(selectedReason ? [`Motivo: ${selectedReason.label}`] : []),
      ].join(" · ");
      const key =
        filters.day ||
        (period
          ? period.from === period.through
            ? period.from
            : `${period.from}_a_${period.through}`
          : "historico");
      if (format === "xlsx") {
        const { downloadVistoriaReport } = await import("@/lib/vistoria-export");
        await downloadVistoriaReport(scoped, key, periodLabel, scope);
      } else {
        const { downloadVistoriaSummary } = await import("./vistoria-summary-export");
        const archived = await downloadVistoriaSummary(
          { summary, heat, periodLabel, scope, directoryUnavailable: directory.isError },
          key,
          format,
        );
        if (archived) setNotice("Relatório longo: as páginas PNG foram agrupadas em um ZIP.");
      }
    } catch (error) {
      setExportError(vistoriaError(error));
    } finally {
      setExporting(null);
    }
  }

  return (
    <div className="min-w-0 space-y-4">
      <header className={`${card} flex flex-wrap items-start justify-between gap-3 p-4`}>
        <div className="flex min-w-0 gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
            <ClipboardCheck className="size-5" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-xl font-bold">Vistoria Supervisores</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Ocorrências de instalação por técnico, supervisor e motivo da baixa.
            </p>
            {latest.isSuccess && (
              <p
                className="mt-2 text-xs font-medium text-muted-foreground"
                title="Data da vistoria mais recente registrada na base, não a data de importação."
              >
                {latest.data ? (
                  <>
                    Dados da base geral até{" "}
                    <time className="font-semibold text-foreground" dateTime={latest.data}>
                      {formatShortDate(latest.data)}
                    </time>
                  </>
                ) : (
                  "Nenhuma vistoria importada na base."
                )}
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={latest.isFetching || data.isFetching}
            onClick={() => void client.invalidateQueries({ queryKey })}
          >
            <RefreshCw className="size-4" /> Atualizar
          </Button>
          {(
            [
              ["pdf", FileText, "PDF"],
              ["png", ImageIcon, "PNG"],
              ["xlsx", Download, "Excel"],
            ] as const
          ).map(([format, Icon, label]) => (
            <Button
              key={format}
              variant="outline"
              disabled={busy}
              onClick={() => void exportReport(format)}
            >
              <Icon className="size-4" aria-hidden="true" />
              {exporting === format ? `Gerando ${label}…` : `Exportar ${label}`}
            </Button>
          ))}
          {isAdmin && (
            <Button
              onClick={() => {
                setNotice("");
                setUploadOpen(true);
              }}
            >
              <FileUp className="size-4" /> Importar vistorias
            </Button>
          )}
        </div>
      </header>

      {notice && (
        <p role="status" className="rounded-lg border border-border bg-card px-4 py-3 text-sm">
          {notice}
        </p>
      )}
      {(errors || exportError) && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive"
        >
          {exportError || vistoriaError(errors)}
        </p>
      )}
      <Tabs
        value={view}
        onValueChange={(value) => {
          if (value !== "month" && value !== "history") return;
          setView(value);
          setFilters((current) => ({ ...current, day: "" }));
          setExportError("");
        }}
      >
        <TabsList aria-label="Período de vistorias">
          <TabsTrigger value="month">Por competência</TabsTrigger>
          <TabsTrigger value="history">Histórico</TabsTrigger>
        </TabsList>
        <TabsContent value={view} className="mt-3 space-y-4">
          <section
            aria-label="Filtros das vistorias"
            className={`${card} grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6`}
          >
            <Field label="Cidade">
              <select
                aria-label="Cidade"
                className={control}
                value={filters.city}
                onChange={(e) => select("city", e.target.value)}
              >
                <option value="">Todas as cidades</option>
                {VISTORIA_CITIES.map((city) => (
                  <option value={city} key={city}>
                    {vistoriaCityLabel(city)}
                  </option>
                ))}
              </select>
            </Field>
            {view === "month" ? (
              <Field label="Competência">
                <input
                  aria-label="Competência"
                  className={control}
                  type="month"
                  min="2000-01"
                  max="2099-12"
                  value={month}
                  onChange={(e) => {
                    if (isVistoriaMonth(e.target.value)) {
                      setChoice(e.target.value);
                      setFilters({ ...emptyVistoriaFilters, city: filters.city });
                    }
                  }}
                />
              </Field>
            ) : (
              <Field label="Período do histórico">
                <select
                  aria-label="Período do histórico"
                  className={control}
                  value={historyWindow}
                  onChange={(e) => {
                    const value = e.target.value;
                    if (value !== "recent" && value !== "custom" && value !== "all") return;
                    setHistoryWindow(value);
                    select("day", "");
                  }}
                >
                  <option value="recent">Últimos 3 meses</option>
                  <option value="all">Todos os meses</option>
                  <option value="custom">Escolher meses</option>
                </select>
              </Field>
            )}
            {view === "history" && historyWindow === "custom" && (
              <>
                <Field label="Mês inicial">
                  <input
                    aria-label="Mês inicial"
                    className={control}
                    type="month"
                    min="2000-01"
                    max="2099-12"
                    value={historyStart || recent.from}
                    onChange={(e) => {
                      if (!isVistoriaMonth(e.target.value)) return;
                      setHistoryStart(e.target.value);
                      select("day", "");
                    }}
                  />
                </Field>
                <Field label="Mês final">
                  <input
                    aria-label="Mês final"
                    className={control}
                    type="month"
                    min="2000-01"
                    max="2099-12"
                    value={historyEnd || recent.through}
                    onChange={(e) => {
                      if (!isVistoriaMonth(e.target.value)) return;
                      setHistoryEnd(e.target.value);
                      select("day", "");
                    }}
                  />
                </Field>
              </>
            )}
            <Field label="Dia">
              <select
                aria-label="Dia"
                className={control}
                value={filters.day}
                onChange={(e) => select("day", e.target.value)}
              >
                <option value="">Todos os dias</option>
                {[...choices.days].reverse().map(({ key }) => (
                  <option value={key} key={key}>
                    {formatShortDate(key)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Supervisor">
              <select
                aria-label="Supervisor"
                className={control}
                value={filters.supervisor}
                disabled={linking}
                onChange={(e) => select("supervisor", e.target.value)}
              >
                <option value="">Todos os supervisores</option>
                {filters.supervisor && !selectedSupervisor && (
                  <option value={filters.supervisor}>Supervisor sem registros no período</option>
                )}
                {choices.supervisors.map(({ key, label }) => (
                  <option value={key} key={key}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Técnico">
              <select
                aria-label="Técnico"
                className={control}
                value={filters.technician}
                onChange={(e) => select("technician", e.target.value)}
              >
                <option value="">Todos os técnicos</option>
                {filters.technician && !selectedTechnician && (
                  <option value={filters.technician}>Técnico sem registros no período</option>
                )}
                {technicianChoices.map(({ key, label, detail }) => (
                  <option value={key} key={key}>
                    {label}
                    {!filters.city && detail ? ` · ${detail}` : ""}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Motivo da baixa">
              <select
                aria-label="Motivo da baixa"
                className={control}
                value={filters.reason}
                onChange={(e) => select("reason", e.target.value)}
              >
                <option value="">Todos os motivos</option>
                {filters.reason && !selectedReason && (
                  <option value={filters.reason}>Motivo sem registros no período</option>
                )}
                {choices.reasons.map(({ key, label }) => (
                  <option value={key} key={key}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground sm:col-span-full">
              <Button size="sm" variant="ghost" onClick={() => setFilters(emptyVistoriaFilters)}>
                Limpar filtros
              </Button>
              <span>
                Baixas: {VISTORIA_CODES.join(", ")}. O ranking conta ocorrências; não é uma taxa de
                falha.
              </span>
              {view === "history" && <span>Período: {vistoriaPeriodLabel(period)}</span>}
              {filters.city && cityLatestDay && (
                <span>
                  Dados da cidade neste período até{" "}
                  <time className="font-semibold" dateTime={cityLatestDay}>
                    {formatShortDate(cityLatestDay)}
                  </time>
                </span>
              )}
            </div>
          </section>

          {linking && (
            <p role="status" className="text-sm text-muted-foreground">
              Carregando os vínculos do cadastro de técnicos…
            </p>
          )}
          {directory.isError && (
            <p role="alert" className="text-sm text-muted-foreground">
              O cadastro de técnicos está indisponível. Apenas vínculos informados no arquivo foram
              identificados.
            </p>
          )}
          {isAdmin && data.data && !data.data.manualSupervisorAvailable && (
            <p className="text-sm text-muted-foreground">
              Para atribuir supervisores manualmente, aplique a migração de vínculo manual no
              Supabase.
            </p>
          )}
          {invalidPeriod && (
            <p role="alert" className="text-sm text-destructive">
              O mês inicial precisa ser anterior ou igual ao mês final.
            </p>
          )}
          {firstLoad && !errors && (
            <p role="status" className={`${card} p-6 text-center text-sm text-muted-foreground`}>
              Carregando vistorias…
            </p>
          )}
          {!firstLoad && !errors && !invalidPeriod && !summary.total && (
            <p className={`${card} p-8 text-center text-sm text-muted-foreground`}>
              {identified.length
                ? "Nenhuma vistoria corresponde aos filtros aplicados."
                : "Nenhuma vistoria registrada neste período."}
            </p>
          )}
          {!errors && !linking && summary.total > 0 && (
            <>
              <div className="grid grid-cols-2 gap-3 xl:grid-cols-[1fr_1fr_1fr_2fr_2fr]">
                <div className={`${card} p-4`}>
                  <p className="text-xs text-muted-foreground">Vistorias no recorte</p>
                  <strong className="mt-1 block text-2xl tabular-nums">
                    {count.format(summary.total)}
                  </strong>
                </div>
                <div className={`${card} p-4`}>
                  <p className="text-xs text-muted-foreground">Técnicos no recorte</p>
                  <strong className="mt-1 block text-2xl tabular-nums">
                    {count.format(summary.technicians.length)}
                  </strong>
                </div>
                <div
                  className={`${card} overflow-hidden ${filters.supervisor === NO_VISTORIA_SUPERVISOR ? "border-primary" : ""}`}
                >
                  <button
                    type="button"
                    className="block w-full p-4 text-left hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                    aria-pressed={filters.supervisor === NO_VISTORIA_SUPERVISOR}
                    disabled={!summary.unlinked && filters.supervisor !== NO_VISTORIA_SUPERVISOR}
                    onClick={() => toggle("supervisor", NO_VISTORIA_SUPERVISOR)}
                  >
                    <span className="text-xs text-muted-foreground">Sem supervisor</span>
                    <strong className="mt-1 block text-2xl tabular-nums">
                      {count.format(summary.unlinked)}
                    </strong>
                  </button>
                  {isAdmin && summary.unlinked > 0 && (
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="mx-4 mb-3 h-auto whitespace-normal p-0 text-left text-xs"
                      disabled={!canEditSupervisors}
                      onClick={() =>
                        setSupervisorEdit(
                          scoped.filter((row) => row.supervisorKey === NO_VISTORIA_SUPERVISOR),
                        )
                      }
                    >
                      Atribuir supervisores
                    </Button>
                  )}
                </div>
                <div className={`${card} p-4`}>
                  <p className="text-xs text-muted-foreground">Motivo mais frequente</p>
                  <strong className="mt-1 block text-sm [overflow-wrap:anywhere]">
                    {tiedReasons > 1 ? `${tiedReasons} motivos empatados` : reason?.label}
                  </strong>
                  {reason && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {count.format(reason.count)} ocorrências{tiedReasons > 1 ? " cada" : ""} ·{" "}
                      {percent.format(reason.count / summary.total)} do recorte
                    </p>
                  )}
                </div>
                <div className={`${card} p-4`}>
                  <p className="text-xs text-muted-foreground">Dia com mais vistorias</p>
                  <strong className="mt-1 block text-sm">
                    {summary.peakDays.length > 1
                      ? `${summary.peakDays.length} dias empatados`
                      : formatShortDate(summary.peakDays[0]!.key)}
                  </strong>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {quantity(summary.peakDays[0]!.count, "vistoria")}
                    {summary.peakDays.length > 1 && " por dia"}
                  </p>
                  {summary.peakDays.length > 1 && (
                    <details className="mt-1 text-xs">
                      <summary className="cursor-pointer">Ver datas</summary>
                      <ul className="mt-1 max-h-36 overflow-y-auto">
                        {summary.peakDays.map(({ key }) => (
                          <li key={key}>{formatShortDate(key)}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                </div>
              </div>
              {view === "history" && <VolumeBars rows={summary.months} monthly />}
              <div className="grid gap-4 xl:grid-cols-2">
                <Ranking
                  title="Técnicos com mais vistorias"
                  rows={summary.technicians}
                  selected={filters.technician}
                  total={summary.total}
                  onSelect={(key) => toggle("technician", key)}
                />
                <Ranking
                  title="Volume por motivo de baixa"
                  rows={summary.reasons}
                  selected={filters.reason}
                  total={summary.total}
                  onSelect={(key) => toggle("reason", key)}
                />
              </div>
              <VolumeBars rows={summary.days} onSelect={(key) => toggle("day", key)} />
              <VistoriaHeatMap heat={heat} />
              <Details
                key={JSON.stringify([period, filters])}
                rows={scoped}
                onEditSupervisor={
                  canEditSupervisors ? (row) => setSupervisorEdit([row]) : undefined
                }
              />
            </>
          )}
        </TabsContent>
      </Tabs>
      {supervisorEdit && canEditSupervisors && (
        <VistoriaSupervisorDialog
          rows={supervisorEdit}
          directory={directory.data ?? []}
          allRows={identified}
          onClose={() => setSupervisorEdit(null)}
          onSave={async (rows, supervisor) => {
            const changed = await setVistoriaSupervisor(rows, supervisor);
            setSupervisorEdit(null);
            setNotice(
              supervisor === null
                ? "Vínculo manual removido."
                : `${quantity(changed, "vistoria")} ${changed === 1 ? "vinculada" : "vinculadas"} a ${supervisor}.`,
            );
            await client.invalidateQueries({ queryKey });
          }}
        />
      )}
      {uploadOpen && isAdmin && (
        <VistoriaImportDialog
          initialCity={filters.city}
          onClose={() => setUploadOpen(false)}
          onSaved={(city, preview, changed) => {
            setUploadOpen(false);
            const latestImported = preview.days.at(-1)!;
            setView("month");
            setChoice(latestImported.slice(0, 7));
            setFilters({
              ...emptyVistoriaFilters,
              city,
              day: preview.days.length === 1 ? latestImported : "",
            });
            const unchanged = preview.records.length - changed;
            setNotice(
              `${quantity(changed, "vistoria")} ${changed === 1 ? "incluída ou atualizada" : "incluídas ou atualizadas"} · ${count.format(unchanged)} ${unchanged === 1 ? "já estava igual" : "já estavam iguais"}.`,
            );
            void client.invalidateQueries({ queryKey });
          }}
        />
      )}
    </div>
  );
}
