import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight, Check, ChevronDown, FileDown, FileUp, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatMinutes, type QuarkPersonView } from "@/lib/quark";
import {
  buildQuarkDeviations,
  deviationStatuses,
  formatDeviation,
  linkQuarkToaWindows,
  matchesQuarkDeviationScope,
  quarkDeviationDays,
  summarizeQuarkDeviations,
  type QuarkDeviationRow,
  type QuarkDeviationScope,
} from "@/lib/quark-deviations";
import {
  parseQuarkToaFile,
  suggestQuarkToaBucket,
  type QuarkToaImport,
} from "@/lib/quark-toa-import";
import {
  fetchQuarkDeviationPunchWindows,
  fetchQuarkToaWindows,
  importQuarkToaWindows,
  quarkDeviationError,
} from "@/services/quark-deviations";
import { quarkUserQueryKey } from "@/services/quark-queries";

const cache = { staleTime: 2 * 60_000, gcTime: 5 * 60_000, retry: false };
const selectClass = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";
const panelClass = "min-w-0 rounded-xl border border-border bg-card p-4";
const displayDate = (date: string) => date.split("-").reverse().join("/");
const clock = (value: number | null) => (value === null ? "—" : formatMinutes(value));
type StatusFilter = "all" | "compared" | "pending";

export function QuarkDeviations({
  userId,
  from,
  to,
  people,
  scope,
  onPeriod,
}: {
  userId: string;
  from: string;
  to: string;
  people: QuarkPersonView[];
  scope: QuarkDeviationScope;
  onPeriod: (from: string, to: string) => void;
}) {
  const client = useQueryClient();
  const [selectedBuckets, setSelectedBuckets] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [importOpen, setImportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const toaPrefix = [...quarkUserQueryKey(userId), "toaWindows"] as const;
  const toa = useQuery({
    ...cache,
    queryKey: [...toaPrefix, from, to],
    queryFn: ({ signal }) => fetchQuarkToaWindows(from, to, signal),
  });
  const linked = useMemo(() => linkQuarkToaWindows(toa.data ?? [], people), [toa.data, people]);
  const days = useMemo(() => quarkDeviationDays(linked), [linked]);
  const punches = useQuery({
    ...cache,
    queryKey: [...quarkUserQueryKey(userId), "deviationPunches", from, to, days],
    queryFn: ({ signal }) => fetchQuarkDeviationPunchWindows(days, signal),
    enabled: days.length > 0,
  });
  const buckets = useMemo(
    () => [...new Set(toa.data?.map((row) => row.bucket))].sort(),
    [toa.data],
  );
  const rows = useMemo(
    () =>
      buildQuarkDeviations(linked, punches.data ?? [], selectedBuckets)
        .filter((row) => matchesQuarkDeviationScope(row, scope))
        .filter(
          (row) =>
            statusFilter === "all" || (row.status === "compared") === (statusFilter === "compared"),
        ),
    [linked, punches.data, selectedBuckets, scope, statusFilter],
  );
  const totals = useMemo(() => summarizeQuarkDeviations(rows), [rows]);
  const error = toa.error ?? punches.error;
  const ready = toa.data !== undefined && (!days.length || punches.data !== undefined);
  const lastDay = useMemo(() => {
    const selected = new Set(selectedBuckets);
    return toa.data?.reduce<string | undefined>((latest, row) => {
      if (selected.size && !selected.has(row.bucket)) return latest;
      return !latest || row.work_date > latest ? row.work_date : latest;
    }, undefined);
  }, [toa.data, selectedBuckets]);
  const statusDescription = { all: "", compared: "Comparados", pending: "Sem comparação" }[
    statusFilter
  ];
  const filters = [
    scope.search && `Busca: ${scope.search}`,
    scope.unit !== "all" &&
      `Unidade: ${people.find((person) => String(person.unit_id) === scope.unit)?.unit_name ?? scope.unit}`,
    scope.city !== "all" && `Cidade: ${scope.city}`,
    scope.sector !== "all" && `Setor: ${scope.sector}`,
    scope.supervisor !== "all" && `Supervisor: ${scope.supervisor}`,
    statusDescription,
  ]
    .filter(Boolean)
    .join(" · ");

  async function onImported(first: string, last: string) {
    setStatusFilter("all");
    if (last < from || first > to) {
      const span = (Date.parse(last) - Date.parse(first)) / 86_400_000;
      onPeriod(span >= 60 ? last : first, last);
    }
    await client.cancelQueries({ queryKey: toaPrefix });
    await client.invalidateQueries({ queryKey: toaPrefix });
  }

  async function exportWorkbook() {
    setExporting(true);
    try {
      const { createQuarkDeviationsWorkbook } = await import("@/lib/quark-deviations-export");
      const buffer = await createQuarkDeviationsWorkbook(rows, {
        from,
        to,
        buckets: selectedBuckets,
        description: filters,
      });
      const url = URL.createObjectURL(
        new Blob([buffer], {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        }),
      );
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `technet-quark-desvios-${from}-a-${to}.xlsx`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast.error("Não foi possível gerar o Excel de Desvios.");
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <section className={panelClass} aria-label="Desvios de horário">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <ArrowLeftRight className="size-4 text-primary" /> Desvios de horário · Quark × TOA
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Primeira e última batidas do Quark comparadas à primeira e última conclusão do TOA.
              {lastDay && (
                <>
                  {" "}
                  · Dados TOA no período até <strong>{displayDate(lastDay)}</strong>
                </>
              )}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={exportWorkbook}
              disabled={exporting || !ready || !rows.length}
            >
              {exporting ? <Loader2 className="animate-spin" /> : <FileDown />} Exportar Excel
            </Button>
            <Button onClick={() => setImportOpen(true)}>
              <FileUp /> Importar TOA
            </Button>
          </div>
        </div>
        <div className="mt-4 grid max-w-xl grid-cols-1 gap-3 sm:grid-cols-2">
          <BucketFilter
            buckets={buckets}
            selected={selectedBuckets}
            onChange={setSelectedBuckets}
          />
          <div className="space-y-1.5">
            <Label htmlFor="deviations-status">Situação da comparação</Label>
            <select
              id="deviations-status"
              className={selectClass}
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}
            >
              <option value="all">Todas</option>
              <option value="compared">Comparados</option>
              <option value="pending">Sem comparação</option>
            </select>
          </div>
        </div>
        <details className="mt-3 rounded-lg border border-border p-2.5 text-xs text-muted-foreground">
          <summary className="cursor-pointer font-medium text-foreground">
            Como o desvio é calculado
          </summary>
          <p className="mt-2">
            No TOA, usamos a coluna <strong>Fim</strong>, somente para atividades concluídas. No
            início: primeira conclusão menos primeira batida. No fim: última batida menos última
            conclusão. O total soma essas duas diferenças. Um total positivo indica uma janela maior
            no Quark; não indica horas extras, tempo ocioso nem falta.
          </p>
          <p className="mt-1">
            Cada técnico com pelo menos um dia comparado entra uma vez no indicador. Dias sem
            técnico identificado ou sem dois horários distintos em cada fonte ficam sem comparação.
            Pendências de vínculo aparecem com os filtros de unidade, cidade, setor e supervisor em
            Todos.
          </p>
        </details>
      </section>

      {error && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-card p-3 text-sm"
          role="alert"
        >
          <span>
            {quarkDeviationError(error, "Não foi possível carregar os dados de Desvios.")}
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              if (toa.isError) void toa.refetch();
              if (punches.isError) void punches.refetch();
            }}
          >
            Tentar novamente
          </Button>
        </div>
      )}
      {!ready && !error && (
        <p
          className={`${panelClass} flex items-center gap-2 text-sm text-muted-foreground`}
          role="status"
        >
          <Loader2 className="size-4 animate-spin text-primary" /> Comparando os horários do Quark e
          do TOA…
        </p>
      )}
      {ready && !rows.length && (
        <p className={`${panelClass} text-sm text-muted-foreground`}>
          {toa.data?.length
            ? "Nenhum resultado com os filtros selecionados."
            : "Ainda não há dados do TOA para este período. Importe o XLSX ou CSV de atividades ou ajuste as datas acima."}
        </p>
      )}
      {ready && rows.length > 0 && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              [
                "Técnicos comparados",
                String(totals.technicians.length),
                `${totals.pending} ${totals.pending === 1 ? "registro" : "registros"} sem comparação`,
              ],
              [
                "Diferença no início",
                formatDeviation(totals.count ? totals.start : null),
                "Primeira conclusão − primeira batida",
              ],
              [
                "Diferença no fim",
                formatDeviation(totals.count ? totals.end : null),
                "Última batida − última conclusão",
              ],
              [
                "Diferença total",
                formatDeviation(totals.count ? totals.total : null),
                "Soma das duas diferenças",
              ],
            ].map(([label, value, detail]) => (
              <section className={panelClass} key={label}>
                <p className="text-xs font-medium text-muted-foreground">{label}</p>
                <p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>
                <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
              </section>
            ))}
          </div>
          {totals.count > 0 && <DeviationCharts totals={totals} />}
          <DeviationTable
            key={JSON.stringify([from, to, selectedBuckets, statusFilter, scope])}
            rows={rows}
          />
        </>
      )}

      {importOpen && (
        <ToaImportDialog onClose={() => setImportOpen(false)} onImported={onImported} />
      )}
    </>
  );
}

function BucketFilter({
  buckets,
  selected,
  onChange,
}: {
  buckets: readonly string[];
  selected: readonly string[];
  onChange: (values: string[]) => void;
}) {
  // Keep explicit selections across periods, even when a chosen bucket has no rows.
  const available = new Set(buckets);
  const options = [...new Set([...buckets, ...selected])].sort();
  const summary =
    selected.length > 2 ? `${selected.length} buckets selecionados` : selected.join(", ");
  const display = summary || "Todos os buckets";

  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor="deviations-buckets">Buckets</Label>
      <Popover>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            id="deviations-buckets"
            aria-label={`Buckets: ${display}`}
            title={selected.join(", ") || display}
            disabled={!options.length}
            className="w-full justify-between px-2 font-normal shadow-none"
          >
            <span className="truncate">{display}</span>
            <ChevronDown className="text-muted-foreground" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          aria-label="Filtrar por buckets"
          className="w-[var(--radix-popover-trigger-width)] max-w-[var(--radix-popover-content-available-width)] p-1.5"
        >
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="w-full justify-start px-2"
            onClick={() => onChange([])}
          >
            <Check className={selected.length ? "invisible" : "text-primary"} aria-hidden="true" />
            Todos os buckets
          </Button>
          <div className="mt-1 max-h-60 overflow-y-auto border-t border-border pt-1">
            {options.map((bucket) => (
              <label
                key={bucket}
                className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm hover:bg-muted"
              >
                <Checkbox
                  checked={selected.includes(bucket)}
                  onCheckedChange={(checked) =>
                    onChange(
                      checked === true
                        ? [...selected, bucket].sort()
                        : selected.filter((value) => value !== bucket),
                    )
                  }
                />
                <span className="min-w-0 break-words">
                  {bucket}
                  {!available.has(bucket) && (
                    <span className="block text-xs text-muted-foreground">
                      Sem dados no período
                    </span>
                  )}
                </span>
              </label>
            ))}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function DeviationBar({
  minutes,
  scale,
  color,
}: {
  minutes: number;
  scale: number;
  color: string;
}) {
  const width = (Math.abs(minutes) / scale) * 50;
  return (
    <div className="flex min-w-0 items-center gap-2">
      <div className="relative h-2 flex-1 rounded-full bg-muted" aria-hidden="true">
        <span className="absolute inset-y-0 left-1/2 w-px bg-muted-foreground/60" />
        <span
          className={`absolute inset-y-0 rounded-sm ${color}`}
          style={{ left: `${minutes < 0 ? 50 - width : 50}%`, width: `${width}%` }}
        />
      </div>
      <strong className="min-w-[4.6rem] text-right text-xs tabular-nums">
        {formatDeviation(minutes)}
      </strong>
    </div>
  );
}

function DeviationCharts({ totals }: { totals: ReturnType<typeof summarizeQuarkDeviations> }) {
  const technicianScale = totals.technicians.reduce(
    (max, row) => Math.max(max, Math.abs(row.total)),
    1,
  );
  const dayScale = totals.days.reduce(
    (max, row) => Math.max(max, Math.abs(row.start), Math.abs(row.end)),
    1,
  );
  return (
    <div className="grid gap-3 xl:grid-cols-2">
      <section className={panelClass}>
        <h3 className="font-semibold">Diferença acumulada por técnico</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Maiores diferenças em valor absoluto. A linha central é zero.
        </p>
        <ul className="mt-3 max-h-80 space-y-2 overflow-y-auto pr-2">
          {totals.technicians.map((row) => (
            <li
              key={row.key}
              className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-2 text-xs"
            >
              <span className="break-words">
                {row.name} <span className="text-muted-foreground">· {row.count} dia(s)</span>
              </span>
              <DeviationBar minutes={row.total} scale={technicianScale} color="bg-primary" />
            </li>
          ))}
        </ul>
      </section>
      <section className={panelClass}>
        <h3 className="font-semibold">Diferença por dia</h3>
        <p className="mt-1 text-xs text-muted-foreground">Soma por dia dos técnicos comparados.</p>
        <div className="mt-3 max-h-80 overflow-y-auto pr-2">
          <table className="w-full table-fixed text-xs">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th scope="col" className="w-24 pb-2">
                  Dia
                </th>
                <th scope="col" className="pb-2">
                  Início
                </th>
                <th scope="col" className="pb-2">
                  Fim
                </th>
              </tr>
            </thead>
            <tbody>
              {totals.days.map((row) => (
                <tr key={row.date} className="border-t border-border">
                  <th scope="row" className="py-2 text-left font-medium">
                    {displayDate(row.date)}
                  </th>
                  <td className="px-1">
                    <DeviationBar minutes={row.start} scale={dayScale} color="bg-primary" />
                  </td>
                  <td className="px-1">
                    <DeviationBar minutes={row.end} scale={dayScale} color="bg-sky-500" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function DeviationTable({ rows }: { rows: QuarkDeviationRow[] }) {
  const [page, setPage] = useState(0);
  const size = 25;
  const lastPage = Math.ceil(rows.length / size) - 1;
  const current = Math.min(page, lastPage);
  const first = current * size;
  return (
    <section className="min-w-0 rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 p-4">
        <h3 className="font-semibold">Detalhamento por técnico e dia</h3>
        <span className="text-xs text-muted-foreground">
          {rows.length} registro(s) · O Excel inclui todas as páginas
        </span>
      </div>
      <div
        className="overflow-x-auto"
        role="region"
        aria-label="Horários e diferenças por técnico"
        tabIndex={0}
      >
        <table className="w-full min-w-[950px] text-left text-xs">
          <thead className="bg-muted/55 text-muted-foreground">
            <tr>
              {[
                "Data",
                "Técnico / Bucket",
                "Quark · Entrada",
                "Quark · Saída",
                "TOA · 1ª conclusão",
                "TOA · Última conclusão",
                "Dif. início",
                "Dif. fim",
                "Dif. total",
                "Situação",
              ].map((label) => (
                <th scope="col" key={label} className="px-3 py-2 font-medium">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(first, first + size).map((row) => (
              <tr key={row.key} className="border-t border-border">
                <td className="px-3 py-2 tabular-nums">{displayDate(row.date)}</td>
                <th scope="row" className="px-3 py-2 text-left font-medium">
                  {row.name}
                  <span className="block font-normal text-muted-foreground">
                    {[...row.logins, ...row.buckets].join(" · ")}
                  </span>
                </th>
                {[
                  clock(row.quarkStart),
                  clock(row.quarkEnd),
                  clock(row.toaStart),
                  clock(row.toaEnd),
                  formatDeviation(row.startDelta),
                  formatDeviation(row.endDelta),
                  formatDeviation(row.totalDelta),
                ].map((value, index) => (
                  <td
                    key={index}
                    className={`px-3 py-2 whitespace-nowrap tabular-nums ${index === 6 ? "font-semibold" : ""}`}
                  >
                    {value}
                  </td>
                ))}
                <td
                  className={`px-3 py-2 ${row.status === "compared" ? "" : "text-muted-foreground"}`}
                >
                  {deviationStatuses[row.status]}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {lastPage > 0 && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border p-3">
          <span className="mr-1 text-xs text-muted-foreground">
            Página {current + 1} de {lastPage + 1}
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setPage(current - 1)}
            disabled={!current}
          >
            Anterior
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setPage(current + 1)}
            disabled={current >= lastPage}
          >
            Próxima
          </Button>
        </div>
      )}
    </section>
  );
}

function ToaImportDialog({
  onClose,
  onImported,
}: {
  onClose: () => void;
  onImported: (from: string, to: string) => Promise<void>;
}) {
  const [bucket, setBucket] = useState("");
  const [filename, setFilename] = useState("");
  const [preview, setPreview] = useState<QuarkToaImport | null>(null);
  const [working, setWorking] = useState<"reading" | "saving" | null>(null);
  const [error, setError] = useState("");
  const first = preview?.windows[0]?.work_date;
  const last = preview?.windows.at(-1)?.work_date;

  async function prepare(file: File) {
    setWorking("reading");
    setError("");
    setPreview(null);
    setFilename(file.name);
    setBucket(suggestQuarkToaBucket(file.name));
    try {
      const parsed = await parseQuarkToaFile(file);
      setPreview(parsed);
      if (!parsed.windows.length)
        setError("Nenhum técnico e dia pôde ser identificado no arquivo.");
      else if (parsed.windows.length > 5000)
        setError("Divida a exportação em arquivos com até 5.000 técnico-dias.");
    } catch (cause) {
      setError(quarkDeviationError(cause, "Não foi possível ler o arquivo do TOA."));
    } finally {
      setWorking(null);
    }
  }

  async function confirm() {
    if (!preview || !first || !last || !bucket.trim() || working || preview.windows.length > 5000)
      return;
    setWorking("saving");
    setError("");
    try {
      const normalized = bucket.trim().toUpperCase();
      const count = await importQuarkToaWindows(normalized, preview.windows);
      await onImported(first, last);
      toast.success(
        count
          ? `${count} registro(s) de técnico e dia incluído(s) ou atualizado(s).`
          : "Esses dados já estavam atualizados.",
      );
      onClose();
    } catch (cause) {
      setError(quarkDeviationError(cause, "Não foi possível gravar os horários do TOA."));
    } finally {
      setWorking(null);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !working) onClose();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Importar atividades do TOA</DialogTitle>
          <DialogDescription>
            Use a exportação original do TOA, em XLSX ou CSV. Envie um arquivo por bucket.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="deviation-file">Arquivo de atividades</Label>
            <Input
              id="deviation-file"
              type="file"
              accept=".xlsx,.csv"
              disabled={!!working}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                if (file) void prepare(file);
              }}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="deviation-import-bucket">Nome do bucket</Label>
            <Input
              id="deviation-import-bucket"
              value={bucket}
              maxLength={100}
              placeholder="Ex.: NTL-DMV"
              disabled={!!working}
              onChange={(event) => setBucket(event.target.value)}
            />
          </div>
          {working === "reading" && (
            <p role="status" className="text-xs text-muted-foreground">
              Lendo o arquivo…
            </p>
          )}
          {preview && (
            <div className="space-y-1 rounded-lg border border-border p-3 text-xs">
              <p className="break-words font-semibold">{filename}</p>
              <p>
                {preview.windows.length} técnico-dia(s)
                {first && last ? ` · ${displayDate(first)} a ${displayDate(last)}` : ""}
              </p>
              <p className="text-muted-foreground">
                {preview.activityCount} linhas: {preview.completedCount} concluídas com horário
                válido, {preview.ignoredStatuses} de outros status e {preview.invalidRows}{" "}
                inválidas.
              </p>
              {preview.ambiguousGroups > 0 && (
                <p className="font-medium">
                  {preview.ambiguousGroups} grupo(s) de identidade ambígua serão ignorados.
                </p>
              )}
              <p className="text-muted-foreground">
                Para corrigir um dia, reimporte o arquivo completo desse dia e bucket. A
                reimportação atualiza os técnicos presentes no arquivo sem duplicar nem apagar os
                demais.
              </p>
            </div>
          )}
          {error && (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={!!working}>
            Cancelar
          </Button>
          <Button
            onClick={() => void confirm()}
            disabled={
              !!working ||
              !preview?.windows.length ||
              preview.windows.length > 5000 ||
              !bucket.trim()
            }
          >
            {working === "saving" ? "Importando…" : "Confirmar importação"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
