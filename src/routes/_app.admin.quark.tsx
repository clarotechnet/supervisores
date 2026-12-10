import { useMemo, useRef, useState, type ComponentProps } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowLeftRight,
  Building2,
  Clock3,
  Database,
  ExternalLink,
  FileDown,
  FileUp,
  ImageDown,
  Printer,
  Home,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  UserRoundCheck,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/AppShell";
import { QuarkGate } from "@/components/QuarkGate";
import { QuarkLocationMap } from "@/components/QuarkLocationMap";
import { QuarkHomeRadiusInput } from "@/components/QuarkHomeRadiusInput";
import { QuarkNearPunchSelection } from "@/components/QuarkNearPunchSelection";
import { QuarkBankHours } from "@/components/QuarkBankHours";
import { QuarkDeviations } from "@/components/QuarkDeviations";
import { Button } from "@/components/ui/button";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAuth } from "@/hooks/useAuth";
import {
  buildLocationSummaries,
  buildOccurrences,
  currentClosingPeriod,
  distanceMeters,
  formatMinutes,
  mergeQuarkPeople,
  personKey,
  resolvePersonCity,
  resolvePersonSector,
  type QuarkDay,
  type QuarkDirectory,
  type QuarkHome,
  type QuarkPerson,
  type QuarkPersonView,
  type QuarkPunch,
  type QuarkSyncRun,
} from "@/lib/quark";
import { parseDirectoryWorkbook } from "@/lib/quark-directory-import";
import {
  buildQuarkNearHomeReport,
  numberedQuarkPunchesByDay,
  selectQuarkNearPunches,
} from "@/lib/quark-location-report";
import { createQuarkLocationWorkbook } from "@/lib/quark-location-export";
import {
  deleteQuarkDirectory,
  deleteQuarkHome,
  fetchQuarkPunchesForPerson,
  saveQuarkDirectories,
  saveQuarkDirectory,
  saveQuarkHome,
  syncQuark,
  syncQuarkLocations,
} from "@/services/quark";
import {
  QUARK_SYNC_RESOURCES,
  applyQuarkPunchRefresh,
  quarkDashboardQueries,
  refreshQuarkQueries,
  type QuarkPunchRefresh,
  type QuarkTab,
} from "@/services/quark-queries";

export const Route = createFileRoute("/_app/admin/quark")({
  head: () => ({
    meta: [
      { title: "Quark | TechNET" },
      {
        name: "description",
        content: "Banco de horas, colaboradores, ocorrências e localizações da API Quark.",
      },
    ],
  }),
  component: QuarkRoute,
});

function QuarkRoute() {
  const { user } = useAuth();
  return <QuarkGate>{user && <QuarkPage key={user.id} userId={user.id} />}</QuarkGate>;
}

type DirectoryForm = Pick<QuarkDirectory, "city" | "sector" | "supervisor">;
type HomeForm = {
  address: string;
  latitude: string;
  longitude: string;
  city: string;
  state: string;
  postal_code: string;
  neighborhood: string;
};
const EMPTY_DIRECTORY: DirectoryForm = { city: "", sector: "", supervisor: "" };
const EMPTY_HOME: HomeForm = {
  address: "",
  latitude: "",
  longitude: "",
  city: "",
  state: "",
  postal_code: "",
  neighborhood: "",
};
const EMPTY_PEOPLE: QuarkPerson[] = [];
const EMPTY_DIRECTORIES: QuarkDirectory[] = [];
const EMPTY_HOMES: QuarkHome[] = [];
const EMPTY_DAYS: QuarkDay[] = [];
const EMPTY_PUNCHES: QuarkPunch[] = [];

function localeDate(value: string): string {
  return new Date(`${value}T12:00:00`).toLocaleDateString("pt-BR");
}

function monthPeriod(value: string): { startDate: string; endDate: string } {
  const match = value.match(/^(\d{4})-(\d{2})$/);
  if (!match) return { startDate: "", endDate: "" };
  const year = Number(match[1]);
  const month = Number(match[2]);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    startDate: `${match[1]}-${match[2]}-01`,
    endDate: `${match[1]}-${match[2]}-${String(lastDay).padStart(2, "0")}`,
  };
}

function formatDistance(value: number | null): string {
  if (value === null) return "Sem referência";
  return value < 1000 ? `${Math.round(value)} m` : `${(value / 1000).toFixed(1)} km`;
}

function syncStatus(run: QuarkSyncRun | null): string {
  if (!run) return "Nenhuma atualização realizada";
  if (run.status === "running") return "Atualização em andamento";
  if (run.status === "error") return "Última atualização falhou";
  return `Atualizado em ${new Date(run.completed_at ?? run.started_at).toLocaleString("pt-BR")}`;
}

function QuarkLoadedTab({
  ready,
  ...props
}: ComponentProps<typeof TabsContent> & { ready: boolean }) {
  return ready ? <TabsContent {...props} /> : null;
}

function QuarkPage({ userId }: { userId: string }) {
  const { profile } = useAuth();
  const queryClient = useQueryClient();
  const initialPeriod = useMemo(() => {
    // O Apps Script abre no ciclo da última informação disponível.
    // A partir do dia 26, o ciclo que acabou no dia 25 é o último fechado;
    // evita abrir automaticamente um período futuro (26 -> 25) ainda sem BH.
    const reference = new Date();
    if (reference.getDate() >= 26) reference.setDate(25);
    return currentClosingPeriod(reference);
  }, []);
  const [startDate, setStartDate] = useState(initialPeriod.startDate);
  const [endDate, setEndDate] = useState(initialPeriod.endDate);
  const [activeTab, setActiveTab] = useState<QuarkTab>("hours");
  const [syncing, setSyncing] = useState(false);
  const [search, setSearch] = useState("");
  const [unit, setUnit] = useState("all");
  const [city, setCity] = useState("all");
  const [sector, setSector] = useState("all");
  const [supervisor, setSupervisor] = useState("all");
  const [directoryPerson, setDirectoryPerson] = useState<QuarkPersonView | null>(null);
  const [directoryForm, setDirectoryForm] = useState<DirectoryForm>(EMPTY_DIRECTORY);
  const [homePerson, setHomePerson] = useState<QuarkPersonView | null>(null);
  const [homeForm, setHomeForm] = useState<HomeForm>(EMPTY_HOME);
  const [saving, setSaving] = useState(false);
  const [homeRadiusMeters, setHomeRadiusMeters] = useState(200);
  const [nearHomeOnly, setNearHomeOnly] = useState(false);
  const [showAllNearRanking, setShowAllNearRanking] = useState(false);
  const [showNearReport, setShowNearReport] = useState(false);
  const [exportingReport, setExportingReport] = useState(false);
  const reportPrintRef = useRef<HTMLDivElement | null>(null);
  const mapTableRef = useRef<HTMLDivElement | null>(null);
  const [mapPerson, setMapPerson] = useState<QuarkPersonView | null>(null);
  const [mapMode, setMapMode] = useState<"day" | "month" | "period">("month");
  const [mapNearHomeOnly, setMapNearHomeOnly] = useState(false);
  const [mapSelectedNearIds, setMapSelectedNearIds] = useState<string[] | null>(null);
  const [mapDate, setMapDate] = useState(endDate);
  const [mapMonth, setMapMonth] = useState(endDate.slice(0, 7));
  const [syncingLocations, setSyncingLocations] = useState(false);
  const [mapRefresh, setMapRefresh] = useState<QuarkPunchRefresh | null>(null);
  const [directoryAddOpen, setDirectoryAddOpen] = useState(false);
  const [directoryCandidateKey, setDirectoryCandidateKey] = useState("");
  const [directoryImporting, setDirectoryImporting] = useState(false);
  const [directoryImportReport, setDirectoryImportReport] = useState("");
  const directoryFileInputRef = useRef<HTMLInputElement | null>(null);
  const [homeAddOpen, setHomeAddOpen] = useState(false);
  const [homeCandidateKey, setHomeCandidateKey] = useState("");

  const { options, required, periodValid, invalidPeriod } = quarkDashboardQueries(
    userId,
    activeTab,
    startDate,
    endDate,
  );
  const queries = {
    people: useQuery(options.people),
    directories: useQuery(options.directories),
    homes: useQuery(options.homes),
    days: useQuery(options.days),
    punches: useQuery(options.punches),
    lastSync: useQuery(options.lastSync),
  };
  const tabQueries = required.map((resource) => queries[resource]);
  const tabReady = !invalidPeriod && tabQueries.every((query) => query.data !== undefined);
  const tabError = tabQueries.some((query) => query.isError);
  const tabRefreshing = tabReady && tabQueries.some((query) => query.isFetching);
  const people = queries.people.data ?? EMPTY_PEOPLE;
  const directories = queries.directories.data ?? EMPTY_DIRECTORIES;
  const homes = queries.homes.data ?? EMPTY_HOMES;
  const days = queries.days.data ?? EMPTY_DAYS;
  const punches = queries.punches.data ?? EMPTY_PUNCHES;
  const lastRun = queries.lastSync.data ?? null;

  function retryTabData() {
    for (const query of tabQueries) {
      if (query.isError) void query.refetch();
    }
  }

  const directoryKeys = useMemo(() => new Set(directories.map(personKey)), [directories]);
  const peopleView = useMemo(
    () => mergeQuarkPeople(people, directories, homes),
    [people, directories, homes],
  );
  const technicalPeople = useMemo(
    () => peopleView.filter((person) => person.directory !== null),
    [peopleView],
  );
  const directoryCandidates = useMemo(
    () =>
      peopleView
        .filter((person) => person.directory === null)
        .sort((a, b) => a.full_name.localeCompare(b.full_name, "pt-BR")),
    [peopleView],
  );
  const homeCandidates = useMemo(
    () =>
      technicalPeople
        .filter((person) => person.home === null)
        .sort((a, b) => a.full_name.localeCompare(b.full_name, "pt-BR")),
    [technicalPeople],
  );
  const filterPeople = activeTab === "deviations" ? peopleView : technicalPeople;
  const units = useMemo(
    () => [
      ...new Map(
        filterPeople.map((person) => [String(person.unit_id), person.unit_name]),
      ).entries(),
    ],
    [filterPeople],
  );
  const cities = useMemo(
    () => [...new Set(filterPeople.map(resolvePersonCity))].filter(Boolean).sort(),
    [filterPeople],
  );
  const sectors = useMemo(
    () => [...new Set(filterPeople.map(resolvePersonSector))].filter(Boolean).sort(),
    [filterPeople],
  );
  const supervisors = useMemo(
    () =>
      [
        ...new Set(
          filterPeople.map((person) => person.directory?.supervisor).filter(Boolean) as string[],
        ),
      ].sort(),
    [filterPeople],
  );
  const filteredPeople = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("pt-BR");
    return technicalPeople.filter((person) => {
      const matchesSearch =
        !query ||
        person.full_name.toLocaleLowerCase("pt-BR").includes(query) ||
        person.registration?.toLocaleLowerCase("pt-BR").includes(query) ||
        person.job_title?.toLocaleLowerCase("pt-BR").includes(query);
      return (
        matchesSearch &&
        (unit === "all" || String(person.unit_id) === unit) &&
        (city === "all" || resolvePersonCity(person) === city) &&
        (sector === "all" || resolvePersonSector(person) === sector) &&
        (supervisor === "all" || person.directory?.supervisor === supervisor)
      );
    });
  }, [technicalPeople, search, unit, city, sector, supervisor]);
  const directoryRows = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("pt-BR");
    if (!query) return filteredPeople;
    return peopleView.filter((person) => {
      const matchesSearch =
        person.full_name.toLocaleLowerCase("pt-BR").includes(query) ||
        person.registration?.toLocaleLowerCase("pt-BR").includes(query) ||
        person.job_title?.toLocaleLowerCase("pt-BR").includes(query);
      return (
        matchesSearch &&
        (unit === "all" || String(person.unit_id) === unit) &&
        (city === "all" || resolvePersonCity(person) === city) &&
        (sector === "all" || resolvePersonSector(person) === sector) &&
        (supervisor === "all" || person.directory?.supervisor === supervisor)
      );
    });
  }, [filteredPeople, peopleView, search, unit, city, sector, supervisor]);
  // Banco de horas, colaboradores e ocorrências não dependem de moradia.
  // Moradia é requisito apenas para comparação geográfica/localizações.
  const filteredKeys = useMemo(() => new Set(filteredPeople.map(personKey)), [filteredPeople]);
  const todayKey = useMemo(() => {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }, []);
  const filteredDays = useMemo(
    () => days.filter((day) => filteredKeys.has(personKey(day)) && day.work_date <= todayKey),
    [days, filteredKeys, todayKey],
  );
  const filteredPunches = useMemo(
    () =>
      activeTab === "occurrences" || activeTab === "locations"
        ? punches.filter(
            (punch) => filteredKeys.has(personKey(punch)) && punch.work_date <= todayKey,
          )
        : EMPTY_PUNCHES,
    [activeTab, punches, filteredKeys, todayKey],
  );
  const locationPeople = useMemo(
    () =>
      activeTab === "locations" ? filteredPeople.filter((person) => person.home !== null) : [],
    [activeTab, filteredPeople],
  );
  const locationKeys = useMemo(() => new Set(locationPeople.map(personKey)), [locationPeople]);
  const locationPunches = useMemo(
    () => filteredPunches.filter((punch) => locationKeys.has(personKey(punch))),
    [filteredPunches, locationKeys],
  );
  const peopleByKey = useMemo(
    () => new Map(peopleView.map((person) => [personKey(person), person])),
    [peopleView],
  );
  const occurrences = useMemo(
    () =>
      activeTab === "occurrences"
        ? buildOccurrences(filteredPeople, filteredDays, filteredPunches)
        : [],
    [activeTab, filteredPeople, filteredDays, filteredPunches],
  );
  const locationRows = useMemo(
    () =>
      locationPunches
        .filter((punch) => punch.latitude !== null && punch.longitude !== null)
        .map((punch) => {
          const person = peopleByKey.get(personKey(punch)) ?? null;
          const meters =
            person?.home && punch.latitude !== null && punch.longitude !== null
              ? distanceMeters(
                  punch.latitude,
                  punch.longitude,
                  person.home.latitude,
                  person.home.longitude,
                )
              : null;
          return { punch, person, meters };
        })
        .sort((a, b) =>
          `${b.punch.work_date} ${b.punch.punch_time ?? ""}`.localeCompare(
            `${a.punch.work_date} ${a.punch.punch_time ?? ""}`,
          ),
        ),
    [locationPunches, peopleByKey],
  );
  const locationSummaries = useMemo(
    () => buildLocationSummaries(locationPeople, locationPunches, homeRadiusMeters),
    [locationPeople, locationPunches, homeRadiusMeters],
  );
  const locationNearCount = locationSummaries.reduce((sum, item) => sum + item.nearHome, 0);
  const locationOutsideCount = locationSummaries.reduce((sum, item) => sum + item.outsideHome, 0);
  const locationNoReferenceCount = locationSummaries.reduce(
    (sum, item) => sum + item.noReference,
    0,
  );
  const nearReport = useMemo(
    () => buildQuarkNearHomeReport(locationPeople, locationPunches, homeRadiusMeters),
    [locationPeople, locationPunches, homeRadiusMeters],
  );
  const visibleLocationSummaries = useMemo(
    () =>
      nearHomeOnly
        ? locationSummaries.filter((summary) => summary.nearHome > 0)
        : locationSummaries,
    [locationSummaries, nearHomeOnly],
  );
  const visibleLocationRows = useMemo(
    () =>
      nearHomeOnly
        ? locationRows.filter((row) => row.meters !== null && row.meters <= homeRadiusMeters)
        : locationRows,
    [locationRows, nearHomeOnly, homeRadiusMeters],
  );
  const mapRange = useMemo(() => {
    if (mapMode === "day") return { startDate: mapDate, endDate: mapDate };
    if (mapMode === "month") return monthPeriod(mapMonth);
    return { startDate, endDate };
  }, [mapMode, mapDate, mapMonth, startDate, endDate]);
  const refreshedMap =
    mapPerson && mapRefresh?.personKey === personKey(mapPerson) ? mapRefresh : null;
  const mapRangeOutsidePanel =
    Boolean(mapRange.startDate && mapRange.endDate) &&
    (mapRange.startDate < startDate || mapRange.endDate > endDate);
  const mapHasUnloadedRange =
    mapRangeOutsidePanel &&
    (!refreshedMap ||
      mapRange.startDate < refreshedMap.startDate ||
      mapRange.endDate > refreshedMap.endDate);
  const mapPunches = useMemo(() => {
    if (!mapPerson || !mapRange.startDate || !mapRange.endDate) return [];
    const key = personKey(mapPerson);
    const fromPanel = punches.filter(
      (punch) =>
        personKey(punch) === key &&
        (!refreshedMap ||
          punch.work_date < refreshedMap.startDate ||
          punch.work_date > refreshedMap.endDate),
    );
    // Individual API ranges can extend past the dashboard; keep their rows out of team totals.
    return [...fromPanel, ...(refreshedMap?.punches ?? EMPTY_PUNCHES)]
      .filter(
        (punch) =>
          punch.work_date >= mapRange.startDate &&
          punch.work_date <= mapRange.endDate &&
          punch.work_date <= todayKey,
      )
      .sort((a, b) =>
        `${a.work_date} ${a.punch_time ?? ""}`.localeCompare(
          `${b.work_date} ${b.punch_time ?? ""}`,
        ),
      );
  }, [mapPerson, mapRange, punches, refreshedMap, todayKey]);
  // Original day numbers remain informative; selection uses the unique nearby record IDs.
  const mapDayNumbers = useMemo(() => numberedQuarkPunchesByDay(mapPunches), [mapPunches]);
  const availableIndividualNearReport = useMemo(
    () => buildQuarkNearHomeReport(mapPerson ? [mapPerson] : [], mapPunches, homeRadiusMeters),
    [mapPerson, mapPunches, homeRadiusMeters],
  );
  const individualNearReport = useMemo(
    () => selectQuarkNearPunches(availableIndividualNearReport, mapSelectedNearIds),
    [availableIndividualNearReport, mapSelectedNearIds],
  );
  const mapNearSelectionRows = useMemo(
    () =>
      [...availableIndividualNearReport.details].sort(
        (a, b) =>
          `${a.punch.work_date} ${a.punch.punch_time ?? ""}`.localeCompare(
            `${b.punch.work_date} ${b.punch.punch_time ?? ""}`,
          ) || a.punch.point_id.localeCompare(b.punch.point_id),
      ),
    [availableIndividualNearReport],
  );
  const mapSelectionLabel = `${individualNearReport.details.length} de ${availableIndividualNearReport.details.length} batida(s) próxima(s) selecionada(s)`;
  const mapStats = useMemo(() => {
    let near = 0;
    let outside = 0;
    let noReference = 0;
    let distanceSum = 0;
    let distanceCount = 0;
    for (const punch of mapPunches) {
      if (!mapPerson?.home || punch.latitude === null || punch.longitude === null) {
        noReference += 1;
        continue;
      }
      const meters = distanceMeters(
        punch.latitude,
        punch.longitude,
        mapPerson.home.latitude,
        mapPerson.home.longitude,
      );
      distanceSum += meters;
      distanceCount += 1;
      if (meters <= homeRadiusMeters) near += 1;
      else outside += 1;
    }
    return {
      near,
      outside,
      noReference,
      average: distanceCount ? Math.round(distanceSum / distanceCount) : null,
    };
  }, [mapPunches, mapPerson, homeRadiusMeters]);
  const mapNearHomeDates = useMemo(() => {
    return new Set(individualNearReport.details.map(({ punch }) => punch.work_date));
  }, [individualNearReport]);
  const mapNearPunches = useMemo(() => {
    const selected = new Set(individualNearReport.details.map(({ punch }) => punch.point_id));
    return mapPunches.filter((punch) => selected.has(punch.point_id));
  }, [mapPunches, individualNearReport]);
  const visibleMapPunches = mapNearHomeOnly ? mapNearPunches : mapPunches;
  // Keep the original 1st/2nd/3rd/4th punch of each day even while
  // rendering only the punches near home. Do not renumber the filtered subset.
  const mapNearHighlights = useMemo(
    () =>
      [...mapNearPunches]
        .sort((a, b) =>
          `${a.work_date} ${a.punch_time ?? ""}`.localeCompare(
            `${b.work_date} ${b.punch_time ?? ""}`,
          ),
        )
        .map((punch) => ({
          id: punch.point_id,
          date: localeDate(punch.work_date),
          time: punch.punch_time?.slice(0, 5) ?? "—",
          number: mapDayNumbers.get(punch.point_id),
          meters:
            mapPerson?.home && punch.latitude !== null && punch.longitude !== null
              ? Math.round(
                  distanceMeters(
                    punch.latitude,
                    punch.longitude,
                    mapPerson.home.latitude,
                    mapPerson.home.longitude,
                  ),
                )
              : null,
        })),
    [mapNearPunches, mapDayNumbers, mapPerson],
  );

  async function updateFromQuark() {
    setSyncing(true);
    try {
      await syncQuark(startDate, endDate);
      toast.success("Dados do Quark atualizados.");
    } catch (error) {
      console.error("[Quark] Falha na sincronização", error);
      toast.error(error instanceof Error ? error.message : "Não foi possível atualizar o Quark.");
    } finally {
      await refreshQuarkQueries(queryClient, userId, QUARK_SYNC_RESOURCES);
      setSyncing(false);
    }
  }

  function downloadBlob(blob: Blob, fileName: string) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  async function downloadNearReport(kind: "ranking" | "details" | "individual" | "complete") {
    if (exportingReport) return;
    setExportingReport(true);
    try {
      const report = kind === "individual" && mapPerson ? individualNearReport : nearReport;
      const rangeStart = kind === "individual" ? mapRange.startDate : startDate;
      const rangeEnd = kind === "individual" ? mapRange.endDate : endDate;
      const bytes = await createQuarkLocationWorkbook(
        report,
        rangeStart,
        rangeEnd,
        homeRadiusMeters,
        kind,
        kind === "complete"
          ? {
              collaborator: search.trim() || "Todos",
              unit: unit === "all" ? "Todas" : (units.find(([id]) => id === unit)?.[1] ?? unit),
              city: city === "all" ? "Todas" : city,
              sector: sector === "all" ? "Todos" : sector,
              supervisor: supervisor === "all" ? "Todos" : supervisor,
            }
          : kind === "individual"
            ? { punchSelection: mapSelectionLabel }
            : {},
      );
      const blob = new Blob([bytes], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const suffix =
        kind === "individual" && mapPerson
          ? `colaborador_${mapPerson.collaborator_id}`
          : kind === "ranking"
            ? "ranking_proximidade"
            : kind === "complete"
              ? "relatorio_completo_proximidade"
              : "batidas_proximas";
      downloadBlob(blob, `quark_${suffix}_${rangeStart}_a_${rangeEnd}.xlsx`);
    } catch (error) {
      console.error("[Quark] Erro ao gerar XLSX", error);
      toast.error("Não foi possível gerar o relatório XLSX.");
    } finally {
      setExportingReport(false);
    }
  }

  async function prepareNearHomeReport() {
    if (!mapPerson?.home || !mapNearPunches.length) {
      toast.error("Este colaborador não possui batidas próximas para gerar o relatório.");
      return false;
    }
    if (mapHasUnloadedRange) {
      toast.error("Atualize pela API o período selecionado antes de gerar o relatório.");
      return false;
    }
    if (!mapNearHomeOnly) {
      setMapNearHomeOnly(true);
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
    return true;
  }

  function showExportReportContent(root: HTMLElement): () => void {
    // This report-only presentation never changes the normal on-screen KPI view.
    const nodes: Array<{ node: HTMLElement; before: string }> = [];
    const applyDisplay = (selector: string, display: string) => {
      const node = root.querySelector<HTMLElement>(selector);
      if (!node) return;
      nodes.push({ node, before: node.style.display });
      node.style.display = display;
    };
    applyDisplay("[data-quark-report-highlights]", "block");
    applyDisplay("[data-quark-report-kpis]", "none");
    applyDisplay("[data-quark-report-filter]", "none");
    return () => {
      for (const { node, before } of nodes) node.style.display = before;
    };
  }

  async function saveIndividualImage() {
    if (exportingReport || !(await prepareNearHomeReport()) || !reportPrintRef.current) return;
    setExportingReport(true);
    const table = mapTableRef.current;
    const previousMaxHeight = table?.style.maxHeight;
    const previousOverflow = table?.style.overflow;
    const restoreReportView = showExportReportContent(reportPrintRef.current);
    try {
      if (table) {
        table.style.maxHeight = "none";
        table.style.overflow = "visible";
      }
      const { toPng } = await import("html-to-image");
      const captureOptions = {
        backgroundColor: "#081321",
        pixelRatio: 1.5,
        cacheBust: true,
      };
      let png: string;
      try {
        png = await toPng(reportPrintRef.current, captureOptions);
      } catch (tileError) {
        // A screenshot must still work if a map-tile host blocks cross-origin reads.
        console.warn("[Quark] Captura sem tiles após falha de imagem externa", tileError);
        png = await toPng(reportPrintRef.current, {
          ...captureOptions,
          filter: (element) =>
            !(
              element instanceof HTMLImageElement &&
              element.src.startsWith("https://tile.openstreetmap.org/")
            ),
        });
      }
      const response = await fetch(png);
      downloadBlob(
        await response.blob(),
        `quark_proximas_${mapPerson?.collaborator_id}_${mapRange.startDate}_a_${mapRange.endDate}.png`,
      );
    } catch (error) {
      console.error("[Quark] Erro na imagem do relatório", error);
      toast.error("Não foi possível salvar a imagem. Use Imprimir relatório como alternativa.");
    } finally {
      restoreReportView();
      if (table) {
        table.style.maxHeight = previousMaxHeight ?? "";
        table.style.overflow = previousOverflow ?? "";
      }
      setExportingReport(false);
    }
  }

  async function printIndividualReport() {
    // Reserve the tab from the actual click to avoid popup blockers.
    const reportWindow = window.open("", "_blank");
    if (!reportWindow) {
      toast.error("Autorize a abertura de uma nova aba para imprimir o relatório.");
      return;
    }
    if (!(await prepareNearHomeReport()) || !reportPrintRef.current) {
      reportWindow.close();
      return;
    }
    const cloned = reportPrintRef.current.cloneNode(true) as HTMLElement;
    showExportReportContent(cloned);
    const table = cloned.querySelector("[data-quark-report-table]") as HTMLElement | null;
    if (table) {
      table.style.maxHeight = "none";
      table.style.overflow = "visible";
    }
    const styles = Array.from(document.querySelectorAll('link[rel="stylesheet"], style'))
      .map((node) => node.outerHTML)
      .join("\n");
    reportWindow.document.open();
    reportWindow.document.write(
      `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><base href="${window.location.origin}/"><title>Quark | Relatório individual</title>${styles}<style>
      @page { size: A4 landscape; margin: 12mm; }
      body { background: #081321; color: #e5e7eb; padding: 16px; }
      #quark-report-print { width: 100%; max-width: 1050px; margin: auto; }
      tr { break-inside: avoid; }
      .print-hide { display: none !important; }
      </style></head><body><div id="quark-report-print">${cloned.outerHTML}</div></body></html>`,
    );
    reportWindow.document.close();
    reportWindow.setTimeout(async () => {
      try {
        await reportWindow.document.fonts.ready;
      } catch {
        // The report content is still printable without custom fonts.
      }
      reportWindow.focus();
      reportWindow.print();
    }, 1200);
  }

  function openLocationMap(person: QuarkPersonView) {
    const latest = punches
      .filter((punch) => personKey(punch) === personKey(person))
      .sort((a, b) =>
        `${b.work_date} ${b.punch_time ?? ""}`.localeCompare(
          `${a.work_date} ${a.punch_time ?? ""}`,
        ),
      )[0];
    const date = latest?.work_date ?? endDate;
    setMapDate(date);
    setMapMonth(date.slice(0, 7));
    // Same date interval as the team summary: identical radius + punches = identical totals.
    setMapMode("period");
    setMapNearHomeOnly(false);
    setMapSelectedNearIds(null);
    setMapRefresh(null);
    setMapPerson(person);
  }

  async function updateMapLocations() {
    if (syncing || syncingLocations || !mapPerson || !mapRange.startDate || !mapRange.endDate)
      return;
    setSyncingLocations(true);
    try {
      await syncQuarkLocations(
        mapPerson.unit_id,
        mapPerson.collaborator_id,
        mapRange.startDate,
        mapRange.endDate,
      );
      const refreshed = await fetchQuarkPunchesForPerson(
        mapPerson.unit_id,
        mapPerson.collaborator_id,
        mapRange.startDate,
        mapRange.endDate,
      );
      const next = { personKey: personKey(mapPerson), ...mapRange, punches: refreshed };
      setMapRefresh(next);
      await Promise.all([
        applyQuarkPunchRefresh(queryClient, userId, next),
        refreshQuarkQueries(queryClient, userId, ["deviationPunches"]),
      ]);
      toast.success(`${refreshed.length} batida(s) de localização atualizadas.`);
    } catch (error) {
      console.error("[Quark] Falha ao atualizar localizações", error);
      toast.error(
        error instanceof Error ? error.message : "Não foi possível consultar as localizações.",
      );
      void refreshQuarkQueries(queryClient, userId, ["punches", "deviationPunches"]);
    } finally {
      setSyncingLocations(false);
    }
  }

  async function importDirectoryWorkbook(file: File) {
    if (!profile) return;
    setDirectoryImporting(true);
    try {
      const result = await parseDirectoryWorkbook(file, people, profile.id);
      if (!result.rows.length) {
        throw new Error("Nenhum colaborador da planilha foi associado ao cadastro atual do Quark.");
      }

      await saveQuarkDirectories(result.rows);
      await refreshQuarkQueries(queryClient, userId, ["directories"]);

      const report = [
        `${result.rows.length} associado(s)`,
        result.unmatched.length ? `${result.unmatched.length} não encontrado(s) no Quark` : "",
        result.ambiguous.length ? `${result.ambiguous.length} nome(s) ambíguo(s)` : "",
        result.invalid.length ? `${result.invalid.length} linha(s) inválida(s)` : "",
      ]
        .filter(Boolean)
        .join(" · ");
      setDirectoryImportReport(report);
      toast.success(`Base técnica importada: ${result.rows.length} colaborador(es).`);
      if (result.unmatched.length || result.ambiguous.length || result.invalid.length) {
        toast.warning("A importação terminou com pendências. Veja o resumo em Supervisores.");
      }
    } catch (error) {
      console.error("[Quark] Falha ao importar dados.xlsx", error);
      toast.error(
        error instanceof Error ? error.message : "Não foi possível importar a base técnica.",
      );
    } finally {
      setDirectoryImporting(false);
      if (directoryFileInputRef.current) directoryFileInputRef.current.value = "";
    }
  }

  function openDirectory(person: QuarkPersonView) {
    setDirectoryPerson(person);
    setDirectoryForm(
      person.directory
        ? {
            city: person.directory.city,
            sector: person.directory.sector,
            supervisor: person.directory.supervisor,
          }
        : {
            city: person.unit_city,
            sector: person.api_sector ?? "",
            supervisor: "",
          },
    );
  }

  function openHome(person: QuarkPersonView) {
    setHomePerson(person);
    setHomeForm(
      person.home
        ? {
            address: person.home.address,
            latitude: String(person.home.latitude),
            longitude: String(person.home.longitude),
            city: person.home.city,
            state: person.home.state,
            postal_code: person.home.postal_code,
            neighborhood: person.home.neighborhood,
          }
        : { ...EMPTY_HOME, city: resolvePersonCity(person) },
    );
  }

  function beginAddDirectory() {
    setDirectoryCandidateKey(directoryCandidates[0] ? personKey(directoryCandidates[0]) : "");
    setDirectoryAddOpen(true);
  }

  function continueAddDirectory() {
    const person = directoryCandidates.find((item) => personKey(item) === directoryCandidateKey);
    if (!person) {
      toast.error("Selecione um colaborador.");
      return;
    }
    setDirectoryAddOpen(false);
    openDirectory(person);
  }

  function beginAddHome() {
    setHomeCandidateKey(homeCandidates[0] ? personKey(homeCandidates[0]) : "");
    setHomeAddOpen(true);
  }

  function continueAddHome() {
    const person = homeCandidates.find((item) => personKey(item) === homeCandidateKey);
    if (!person) {
      toast.error("Selecione um colaborador.");
      return;
    }
    setHomeAddOpen(false);
    openHome(person);
  }

  async function submitDirectory() {
    if (
      !directoryPerson ||
      !profile ||
      !directoryForm.city.trim() ||
      !directoryForm.sector.trim() ||
      !directoryForm.supervisor.trim()
    ) {
      toast.error("Preencha cidade, setor e supervisor.");
      return;
    }
    setSaving(true);
    try {
      await saveQuarkDirectory({
        unit_id: directoryPerson.unit_id,
        collaborator_id: directoryPerson.collaborator_id,
        city: directoryForm.city.trim(),
        sector: directoryForm.sector.trim(),
        supervisor: directoryForm.supervisor.trim(),
        updated_by: profile.id,
      });
      await refreshQuarkQueries(queryClient, userId, ["directories"]);
      toast.success("Associação atualizada.");
      setDirectoryPerson(null);
    } catch {
      toast.error("Não foi possível salvar a associação.");
    } finally {
      setSaving(false);
    }
  }

  async function submitHome() {
    const latitude = Number(homeForm.latitude.replace(",", "."));
    const longitude = Number(homeForm.longitude.replace(",", "."));
    if (
      !homePerson ||
      !profile ||
      !homeForm.address.trim() ||
      !homeForm.city.trim() ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      toast.error("Preencha endereço, cidade e coordenadas válidas.");
      return;
    }
    setSaving(true);
    try {
      await saveQuarkHome({
        unit_id: homePerson.unit_id,
        collaborator_id: homePerson.collaborator_id,
        address: homeForm.address.trim(),
        latitude,
        longitude,
        city: homeForm.city.trim(),
        state: homeForm.state.trim(),
        postal_code: homeForm.postal_code.trim(),
        neighborhood: homeForm.neighborhood.trim(),
        updated_by: profile.id,
      });
      await refreshQuarkQueries(queryClient, userId, ["homes"]);
      toast.success("Moradia atualizada.");
      setHomePerson(null);
    } catch {
      toast.error("Não foi possível salvar a moradia.");
    } finally {
      setSaving(false);
    }
  }

  async function removeDirectory(person: QuarkPersonView) {
    if (!person.directory || !window.confirm(`Remover a associação de ${person.full_name}?`))
      return;
    try {
      await deleteQuarkDirectory(person.unit_id, person.collaborator_id);
      await refreshQuarkQueries(queryClient, userId, ["directories"]);
      toast.success("Associação removida.");
    } catch {
      toast.error("Não foi possível remover a associação.");
    }
  }

  async function removeHome(person: QuarkPersonView) {
    if (!person.home || !window.confirm(`Remover a moradia de ${person.full_name}?`)) return;
    try {
      await deleteQuarkHome(person.unit_id, person.collaborator_id);
      await refreshQuarkQueries(queryClient, userId, ["homes"]);
      toast.success("Moradia removida.");
    } catch {
      toast.error("Não foi possível remover a moradia.");
    }
  }

  return (
    <AppShell areaColor="#e72c3a">
      <header className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <span className="text-[10px] font-black uppercase tracking-[0.14em] text-primary">
            Controle operacional
          </span>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-black">
            <Database className="size-6 text-primary" /> Quark
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            Banco de horas, ocorrências e pontos da equipe técnica. Cidade, setor e supervisor usam
            a base enviada; moradia é necessária somente para os cálculos de localização.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div className="grid gap-1">
            <Label htmlFor="quark-start">Início</Label>
            <Input
              id="quark-start"
              type="date"
              value={startDate}
              onChange={(event) => setStartDate(event.target.value)}
            />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="quark-end">Fim</Label>
            <Input
              id="quark-end"
              type="date"
              value={endDate}
              onChange={(event) => setEndDate(event.target.value)}
            />
          </div>
          <Button onClick={updateFromQuark} disabled={syncing || syncingLocations || !periodValid}>
            {syncing ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <RefreshCw className="size-4" />
            )}
            {syncing ? "Atualizando..." : "Atualizar dados"}
          </Button>
        </div>
      </header>

      <section className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-4 py-3 shadow-card">
        <div className="flex items-center gap-2 text-xs">
          <span
            className={`size-2 rounded-full ${lastRun?.status === "error" ? "bg-destructive" : lastRun?.status === "running" ? "bg-warning" : lastRun ? "bg-success" : "bg-muted-foreground"}`}
          />
          <b>
            {queries.lastSync.isPending
              ? "Consultando a última atualização..."
              : queries.lastSync.isError && !lastRun
                ? "Histórico de atualização indisponível"
                : syncStatus(lastRun)}
          </b>
          {lastRun && (
            <span className="text-muted-foreground">
              · período {localeDate(lastRun.period_start)} a {localeDate(lastRun.period_end)}
            </span>
          )}
        </div>
        <span className="text-[10px] text-muted-foreground">
          Ciclo sugerido: dia 26 ao dia 25 · máximo de 60 dias
        </span>
      </section>

      <section className="mb-5 grid gap-3 rounded-2xl border border-border bg-card p-4 shadow-card md:grid-cols-2 xl:grid-cols-5">
        <div className="grid gap-1.5 xl:col-span-2">
          <Label htmlFor="quark-search">Colaborador</Label>
          <Input
            id="quark-search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={activeTab === "deviations" ? "Nome, login TOA ou matrícula" : "Nome, matrícula ou função"}
          />
        </div>
        <FilterSelect
          label="Unidade"
          value={unit}
          onChange={setUnit}
          options={units.map(([value, label]) => ({ value, label }))}
        />
        <FilterSelect
          label="Cidade"
          value={city}
          onChange={setCity}
          options={cities.map((value) => ({ value, label: value }))}
        />
        <FilterSelect
          label="Setor"
          value={sector}
          onChange={setSector}
          options={sectors.map((value) => ({ value, label: value }))}
        />
        <FilterSelect
          label="Supervisor"
          value={supervisor}
          onChange={setSupervisor}
          options={supervisors.map((value) => ({ value, label: value }))}
        />
      </section>

      <section aria-label="Seções do Quark">
        <Tabs
          value={activeTab}
          onValueChange={(value) => setActiveTab(value as QuarkTab)}
          className="space-y-4"
        >
          <TabsList className="h-auto w-full flex-wrap justify-start gap-1 bg-card p-2 shadow-card">
            <TabsTrigger value="hours">
              <Clock3 className="mr-1.5 size-3.5" /> Banco de horas
            </TabsTrigger>
            <TabsTrigger value="people">
              <Users className="mr-1.5 size-3.5" /> Colaboradores
            </TabsTrigger>
            <TabsTrigger value="occurrences">
              <AlertTriangle className="mr-1.5 size-3.5" /> Ocorrências
            </TabsTrigger>
            <TabsTrigger value="deviations">
              <ArrowLeftRight className="mr-1.5 size-3.5" /> Desvios
            </TabsTrigger>
            <TabsTrigger value="locations">
              <MapPin className="mr-1.5 size-3.5" /> Localizações
            </TabsTrigger>
            <TabsTrigger value="directory">
              <UserRoundCheck className="mr-1.5 size-3.5" /> Supervisores
            </TabsTrigger>
            <TabsTrigger value="homes">
              <Home className="mr-1.5 size-3.5" /> Moradia
            </TabsTrigger>
          </TabsList>

          {tabReady && !syncing && tabRefreshing && (
            <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-3 animate-spin" /> Verificando dados em segundo plano...
            </p>
          )}
          {tabReady && tabError && !tabRefreshing && (
            <div
              role="status"
              className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
            >
              Não foi possível atualizar a seção. Exibindo os últimos dados carregados.
              <Button variant="ghost" size="sm" onClick={retryTabData}>
                Tentar novamente
              </Button>
            </div>
          )}
          {!tabReady && (
            <TabsContent
              value={activeTab}
              className="grid min-h-[220px] place-items-center rounded-2xl border border-border bg-card p-4"
            >
              {invalidPeriod ? (
                <p className="text-center text-xs text-muted-foreground">
                  Selecione um período válido.
                </p>
              ) : tabError ? (
                <div className="space-y-2 text-center text-xs" role="alert">
                  <p>Não foi possível carregar os dados desta seção do Quark.</p>
                  <Button variant="outline" size="sm" onClick={retryTabData}>
                    Tentar novamente
                  </Button>
                </div>
              ) : (
                <div className="text-center" role="status">
                  <Loader2 className="mx-auto size-6 animate-spin text-primary" />
                  <p className="mt-2 text-xs text-muted-foreground">
                    Carregando dados desta seção...
                  </p>
                </div>
              )}
            </TabsContent>
          )}

          <QuarkLoadedTab ready={tabReady} value="hours" className="space-y-4">
            <QuarkBankHours
              people={filteredPeople}
              days={filteredDays}
              context={{
                startDate,
                endDate,
                filters: {
                  collaborator: search.trim() || "Todos",
                  unit: unit === "all" ? "Todas" : (units.find(([id]) => id === unit)?.[1] ?? unit),
                  city: city === "all" ? "Todas" : city,
                  sector: sector === "all" ? "Todos" : sector,
                  supervisor: supervisor === "all" ? "Todos" : supervisor,
                },
              }}
            />
          </QuarkLoadedTab>

          <QuarkLoadedTab ready={tabReady} value="people">
            <KpiGrid
              items={[
                ["Associados técnicos", technicalPeople.length],
                ["Cadastro Quark", peopleView.length],
                ["Exibidos no filtro", filteredPeople.length],
                ["Com moradia", filteredPeople.filter((person) => person.home !== null).length],
              ]}
            />
            <Panel
              title="Colaboradores técnicos"
              subtitle="Cidade, setor e supervisor são associações protegidas salvas no Supabase. A base pode ser atualizada pela importação do dados.xlsx na aba Supervisores."
            >
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Nome</TableHead>
                    <TableHead>Matrícula</TableHead>
                    <TableHead>Função</TableHead>
                    <TableHead>Unidade</TableHead>
                    <TableHead>Cidade</TableHead>
                    <TableHead>Setor</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredPeople.map((person) => (
                    <TableRow key={personKey(person)}>
                      <TableCell className="font-semibold">{person.full_name}</TableCell>
                      <TableCell>{person.registration ?? "—"}</TableCell>
                      <TableCell>{person.job_title ?? "—"}</TableCell>
                      <TableCell>{person.unit_name}</TableCell>
                      <TableCell>{resolvePersonCity(person)}</TableCell>
                      <TableCell>{resolvePersonSector(person)}</TableCell>
                      <TableCell>
                        <Status active={person.is_active} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {!filteredPeople.length && <Empty text="Nenhum colaborador encontrado." />}
            </Panel>
          </QuarkLoadedTab>

          <QuarkLoadedTab ready={tabReady} value="occurrences">
            <KpiGrid
              items={[
                ["Ocorrências", occurrences.length],
                [
                  "Faltas no dia",
                  occurrences.filter((item) => item.type === "full-absence").length,
                ],
                [
                  "Ausências parciais",
                  occurrences.filter((item) => item.type === "partial-absence").length,
                ],
                [
                  "Ausências a conferir",
                  occurrences.filter((item) => item.type === "reported-absence").length,
                ],
                [
                  "Batidas incompletas",
                  occurrences.filter((item) => item.type === "incomplete").length,
                ],
                [
                  "Intervalos curtos",
                  occurrences.filter((item) => item.type === "short-break").length,
                ],
              ]}
            />
            <Panel
              title="Ocorrências do período"
              subtitle="Ausência parcial indica tempo de ausência em um dia com registro de presença. Falta no dia indica a jornada inteira, sem batidas."
            >
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Data</TableHead>
                    <TableHead>Colaborador</TableHead>
                    <TableHead>Supervisor</TableHead>
                    <TableHead>Ocorrência</TableHead>
                    <TableHead>Detalhe</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {occurrences.map((item) => (
                    <TableRow key={item.key}>
                      <TableCell>{localeDate(item.date)}</TableCell>
                      <TableCell>
                        <b>{item.person.full_name}</b>
                        <small className="block text-muted-foreground">
                          {resolvePersonSector(item.person)}
                        </small>
                      </TableCell>
                      <TableCell>{item.person.directory?.supervisor ?? "Não associado"}</TableCell>
                      <TableCell>
                        <span
                          className={`inline-block rounded-full px-2 py-1 text-[10px] font-bold ${
                            item.type === "partial-absence" || item.type === "reported-absence"
                              ? "bg-warning-soft text-warning-foreground"
                              : "bg-late-soft text-late-foreground"
                          }`}
                        >
                          {item.label}
                        </span>
                      </TableCell>
                      <TableCell>
                        {item.detail}
                        {item.explanation && (
                          <small className="block whitespace-normal text-muted-foreground">
                            {item.explanation}
                          </small>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {!occurrences.length && <Empty text="Nenhuma ocorrência encontrada no período." />}
            </Panel>
          </QuarkLoadedTab>

          <QuarkLoadedTab ready={tabReady} value="deviations" className="space-y-4">
            <QuarkDeviations
              userId={userId}
              from={startDate}
              to={endDate}
              people={peopleView}
              scope={{ search, unit, city, sector, supervisor }}
              onPeriod={(from, to) => {
                setStartDate(from);
                setEndDate(to);
              }}
            />
          </QuarkLoadedTab>

          <QuarkLoadedTab ready={tabReady} value="locations" className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-border bg-card p-4 shadow-card">
              <div>
                <span className="text-[10px] font-black uppercase tracking-[0.12em] text-primary">
                  Raio da moradia
                </span>
                <p className="mt-1 text-xs text-muted-foreground">
                  A mesma regra do painel do Sheets, aplicada às coordenadas gravadas no Supabase.
                </p>
              </div>
              <div className="w-full sm:w-48">
                <QuarkHomeRadiusInput
                  valueMeters={homeRadiusMeters}
                  onChange={setHomeRadiusMeters}
                />
              </div>
            </div>

            <KpiGrid
              items={[
                ["Batidas analisadas", filteredPunches.length],
                ["Colaboradores", locationSummaries.length],
                ["Próximas da moradia", locationNearCount],
                ["Fora do raio", locationOutsideCount],
              ]}
              clickableItems={["Próximas da moradia"]}
              activeItem={nearHomeOnly ? "Próximas da moradia" : null}
              onItemClick={(label) => {
                if (label === "Próximas da moradia") {
                  setNearHomeOnly((current) => !current);
                }
              }}
            />

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3">
              <div>
                <b className="text-xs">Relatório completo da equipe</b>
                <p className="mt-1 text-[10px] text-muted-foreground">
                  Inclui os {nearReport.ranking.length} colaboradores com batidas próximas e todas
                  as {nearReport.details.length} batidas dentro do raio, respeitando os filtros e o
                  período selecionados.
                </p>
              </div>
              <Button
                variant="outline"
                disabled={exportingReport || !nearReport.details.length}
                onClick={() => void downloadNearReport("complete")}
              >
                {exportingReport ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <FileDown className="size-4" />
                )}
                Baixar relatório completo XLSX
              </Button>
            </div>

            <Panel
              title="Resumo da equipe"
              subtitle={
                nearHomeOnly
                  ? `Filtro ativo: somente colaboradores com batidas próximas da moradia. Clique novamente no KPI para remover. ${visibleLocationSummaries.length} colaborador(es) exibido(s).`
                  : `Clique em Mapa para abrir as batidas diárias ou mensais. ${locationNoReferenceCount} registro(s) estão sem referência de moradia/coordenada.`
              }
            >
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Colaborador</TableHead>
                    <TableHead>Unidade / setor</TableHead>
                    <TableHead>Moradia cadastrada</TableHead>
                    <TableHead>Batidas</TableHead>
                    <TableHead>Próximas</TableHead>
                    <TableHead>Fora</TableHead>
                    <TableHead>Distância média</TableHead>
                    <TableHead>Local mais frequente</TableHead>
                    <TableHead className="text-right">Mapa</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visibleLocationSummaries.map((summary) => (
                    <TableRow key={personKey(summary.person)}>
                      <TableCell>
                        <b>{summary.person.full_name}</b>
                        <small className="block text-muted-foreground">
                          {summary.person.directory?.supervisor ?? "Sem supervisor"}
                        </small>
                      </TableCell>
                      <TableCell>
                        {summary.person.unit_name}
                        <small className="block text-muted-foreground">
                          {resolvePersonSector(summary.person)}
                        </small>
                      </TableCell>
                      <TableCell className="max-w-[260px]">
                        {summary.person.home?.address ?? (
                          <span className="text-warning-foreground">Não cadastrada</span>
                        )}
                      </TableCell>
                      <TableCell className="font-black">{summary.punches}</TableCell>
                      <TableCell>
                        <span className="rounded-full bg-success-soft px-2 py-1 text-[10px] font-black text-success-foreground">
                          {summary.nearHome}
                        </span>
                      </TableCell>
                      <TableCell>
                        <span className="rounded-full bg-late-soft px-2 py-1 text-[10px] font-black text-late-foreground">
                          {summary.outsideHome}
                        </span>
                      </TableCell>
                      <TableCell>{formatDistance(summary.averageDistanceMeters)}</TableCell>
                      <TableCell className="max-w-[280px]">
                        {summary.mainLocation || "Não informado"}
                        {summary.mainLocationCount > 0 && (
                          <small className="block text-muted-foreground">
                            {summary.mainLocationCount} batida(s)
                          </small>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => openLocationMap(summary.person)}
                        >
                          <MapPin className="size-3.5" /> Mapa
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {!visibleLocationSummaries.length && (
                <Empty
                  text={
                    nearHomeOnly
                      ? "Nenhum colaborador possui batida próxima da moradia neste período."
                      : "Nenhuma batida encontrada no período selecionado."
                  }
                />
              )}
            </Panel>

            <Panel
              title="Últimas batidas com coordenada"
              subtitle={
                nearHomeOnly
                  ? `Mostrando somente batidas a até ${homeRadiusMeters} m da moradia.`
                  : "Amostra dos 300 registros mais recentes do filtro atual."
              }
            >
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Data / hora</TableHead>
                    <TableHead>Colaborador</TableHead>
                    <TableHead>Local</TableHead>
                    <TableHead>Distância da moradia</TableHead>
                    <TableHead>Mapa</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visibleLocationRows.slice(0, 300).map(({ punch, person, meters }) => (
                    <TableRow key={punch.point_id}>
                      <TableCell>
                        {localeDate(punch.work_date)}
                        <small className="block text-muted-foreground">
                          {punch.punch_time?.slice(0, 5) ?? "—"}
                        </small>
                      </TableCell>
                      <TableCell className="font-semibold">
                        {person?.full_name ?? punch.collaborator_id}
                      </TableCell>
                      <TableCell>{punch.location ?? "Coordenada informada"}</TableCell>
                      <TableCell>{formatDistance(meters)}</TableCell>
                      <TableCell>
                        <a
                          className="inline-flex items-center gap-1 font-bold text-primary hover:underline"
                          href={`https://www.google.com/maps?q=${punch.latitude},${punch.longitude}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Abrir <ExternalLink className="size-3" />
                        </a>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {!visibleLocationRows.length && (
                <Empty
                  text={
                    nearHomeOnly
                      ? "Nenhuma batida próxima da moradia neste período."
                      : "Nenhuma batida com coordenadas neste período."
                  }
                />
              )}
            </Panel>
            <div className="flex justify-end">
              <Button variant="outline" onClick={() => setShowNearReport((value) => !value)}>
                <FileDown className="size-4" />
                {showNearReport
                  ? "Ocultar relatório de proximidade"
                  : "Abrir relatório de proximidade"}
              </Button>
            </div>
            {showNearReport && (
              <>
                <Panel
                  title="Relatório de proximidade — maiores recorrências"
                  subtitle={`De ${localeDate(startDate)} a ${localeDate(endDate)} · até ${homeRadiusMeters} m da moradia · filtros de colaborador, unidade, cidade, setor e supervisor aplicados.`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="max-w-2xl text-xs text-muted-foreground">
                      Ranking por quantidade de batidas próximas, com desempate por dias distintos.
                      O percentual considera apenas batidas com GPS válido. Os registros são
                      indícios para conferência, não prova de irregularidade; valide o local e a
                      precisão do GPS.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={!nearReport.ranking.length}
                        onClick={() => void downloadNearReport("ranking")}
                      >
                        <FileDown className="size-4" /> Baixar ranking XLSX
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={!nearReport.details.length}
                        onClick={() => void downloadNearReport("details")}
                      >
                        <FileDown className="size-4" /> Baixar batidas XLSX
                      </Button>
                    </div>
                  </div>
                  <KpiGrid
                    items={[
                      ["Pessoas com batidas próximas", nearReport.ranking.length],
                      ["Batidas próximas", nearReport.details.length],
                      [
                        "Dias distintos com proximidade",
                        new Set(nearReport.details.map((item) => item.punch.work_date)).size,
                      ],
                      ["Sem GPS / referência", locationNoReferenceCount],
                    ]}
                  />
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>#</TableHead>
                        <TableHead>Colaborador / supervisor</TableHead>
                        <TableHead>Unidade / setor</TableHead>
                        <TableHead>Próximas</TableHead>
                        <TableHead>Dias distintos</TableHead>
                        <TableHead>% com GPS</TableHead>
                        <TableHead>Último dia próximo</TableHead>
                        <TableHead className="text-right">Conferir</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {nearReport.ranking
                        .slice(0, showAllNearRanking ? undefined : 10)
                        .map((entry, index) => (
                          <TableRow key={personKey(entry.person)}>
                            <TableCell className="font-black">{index + 1}</TableCell>
                            <TableCell>
                              <b>{entry.person.full_name}</b>
                              <small className="block text-muted-foreground">
                                {entry.person.directory?.supervisor ?? "Sem supervisor"}
                              </small>
                            </TableCell>
                            <TableCell>
                              {entry.person.unit_name}
                              <small className="block text-muted-foreground">
                                {resolvePersonSector(entry.person)}
                              </small>
                            </TableCell>
                            <TableCell>
                              <span className="rounded-full bg-success-soft px-2 py-1 text-xs font-black text-success-foreground">
                                {entry.nearPunches}
                              </span>
                            </TableCell>
                            <TableCell>{entry.nearDays}</TableCell>
                            <TableCell>
                              {entry.nearRate.toFixed(1).replace(".", ",")}%
                              <small className="block text-muted-foreground">
                                {entry.validPunches} com GPS
                              </small>
                            </TableCell>
                            <TableCell>
                              {localeDate(entry.lastNearDate)}
                              <small className="block text-muted-foreground">
                                Mínima: {formatDistance(entry.nearestDistanceMeters)}
                              </small>
                            </TableCell>
                            <TableCell className="text-right">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => openLocationMap(entry.person)}
                              >
                                <MapPin className="size-3.5" /> Mapa
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                    </TableBody>
                  </Table>
                  {!nearReport.ranking.length && (
                    <Empty text="Nenhuma batida próxima da moradia encontrada no período e nos filtros selecionados." />
                  )}
                  {nearReport.ranking.length > 10 && (
                    <div className="flex justify-center">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setShowAllNearRanking((current) => !current)}
                      >
                        {showAllNearRanking
                          ? "Mostrar somente os 10 primeiros"
                          : `Ver todos os ${nearReport.ranking.length} colaboradores`}
                      </Button>
                    </div>
                  )}
                </Panel>
              </>
            )}
          </QuarkLoadedTab>

          <QuarkLoadedTab ready={tabReady} value="directory" className="space-y-4">
            <KpiGrid
              items={[
                ["Com supervisor", technicalPeople.length],
                ["Sem associação", directoryCandidates.length],
                ["Cadastro Quark", peopleView.length],
                ["Com moradia", technicalPeople.filter((person) => person.home !== null).length],
              ]}
            />
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4 shadow-card">
              <div>
                <b className="text-sm">Base técnica protegida</b>
                <p className="mt-1 text-[10px] text-muted-foreground">
                  Importe o dados.xlsx aqui. Os nomes e relações são gravados no Supabase com RLS e
                  não ficam dentro do código público do site ou do GitHub.
                </p>
                {directoryImportReport && (
                  <p className="mt-2 text-[10px] font-semibold text-primary">
                    {directoryImportReport}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  ref={directoryFileInputRef}
                  type="file"
                  accept=".xlsx,.xlsm"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void importDirectoryWorkbook(file);
                  }}
                />
                <Button
                  variant="outline"
                  disabled={directoryImporting || !people.length}
                  onClick={() => directoryFileInputRef.current?.click()}
                >
                  {directoryImporting ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <FileUp className="size-4" />
                  )}
                  {directoryImporting ? "Importando..." : "Importar dados.xlsx"}
                </Button>
                <Button onClick={beginAddDirectory} disabled={!directoryCandidates.length}>
                  <Plus className="size-4" /> Adicionar colaborador
                </Button>
              </div>
            </div>
            <Panel
              title="Supervisores, cidades e setores"
              subtitle="As associações abaixo estão salvas no Supabase e são visíveis somente para a gestão. Atualizar dados sincroniza o cadastro do Quark; a planilha define cidade, setor e supervisor."
            >
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Colaborador</TableHead>
                    <TableHead>Cidade</TableHead>
                    <TableHead>Setor</TableHead>
                    <TableHead>Supervisor</TableHead>
                    <TableHead className="text-right">Ações</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {directoryRows.map((person) => (
                    <TableRow key={personKey(person)}>
                      <TableCell>
                        <b>{person.full_name}</b>
                        <small className="block text-muted-foreground">{person.unit_name}</small>
                      </TableCell>
                      <TableCell>{resolvePersonCity(person)}</TableCell>
                      <TableCell>{resolvePersonSector(person)}</TableCell>
                      <TableCell>
                        {person.directory?.supervisor ?? (
                          <span className="text-warning-foreground">Não associado</span>
                        )}
                        {person.directory && (
                          <small className="block text-muted-foreground">
                            Associação protegida
                          </small>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex justify-end gap-1">
                          <Button variant="outline" size="sm" onClick={() => openDirectory(person)}>
                            <Pencil className="size-3.5" /> Editar
                          </Button>
                          {directoryKeys.has(personKey(person)) && (
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label="Remover associação"
                              title="Remover associação técnica"
                              onClick={() => removeDirectory(person)}
                            >
                              <Trash2 className="size-3.5 text-destructive" />
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {!directoryRows.length && (
                <Empty text="Nenhuma associação técnica encontrada. Importe o dados.xlsx ou adicione um colaborador." />
              )}
            </Panel>
          </QuarkLoadedTab>

          <QuarkLoadedTab ready={tabReady} value="homes" className="space-y-4">
            <KpiGrid
              items={[
                ["Equipe técnica", technicalPeople.length],
                [
                  "Com moradia cadastrada",
                  technicalPeople.filter((person) => person.home !== null).length,
                ],
                ["Sem moradia", homeCandidates.length],
                [
                  "Com moradia no filtro",
                  filteredPeople.filter((person) => person.home !== null).length,
                ],
              ]}
            />
            <div className="flex justify-end">
              <Button onClick={beginAddHome} disabled={!homeCandidates.length}>
                <Plus className="size-4" /> Adicionar moradia
              </Button>
            </div>
            <Panel
              title="Moradia"
              subtitle="A base inicial de moradias já foi importada da planilha enviada. Use Adicionar moradia para cadastrar quem ainda não possui referência; a API Quark não sobrescreve esses dados."
            >
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Colaborador</TableHead>
                    <TableHead>Endereço</TableHead>
                    <TableHead>Cidade / bairro</TableHead>
                    <TableHead>Coordenadas</TableHead>
                    <TableHead className="text-right">Ações</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredPeople.map((person) => (
                    <TableRow key={personKey(person)}>
                      <TableCell className="font-semibold">{person.full_name}</TableCell>
                      <TableCell>
                        {person.home?.address ?? (
                          <span className="text-warning-foreground">Não cadastrada</span>
                        )}
                      </TableCell>
                      <TableCell>
                        {person.home
                          ? `${person.home.city}${person.home.neighborhood ? ` · ${person.home.neighborhood}` : ""}`
                          : "—"}
                      </TableCell>
                      <TableCell>
                        {person.home ? `${person.home.latitude}, ${person.home.longitude}` : "—"}
                      </TableCell>
                      <TableCell>
                        <div className="flex justify-end gap-1">
                          <Button variant="outline" size="sm" onClick={() => openHome(person)}>
                            {person.home ? (
                              <Pencil className="size-3.5" />
                            ) : (
                              <Plus className="size-3.5" />
                            )}
                            {person.home ? "Editar" : "Adicionar"}
                          </Button>
                          {person.home && (
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label="Remover moradia"
                              onClick={() => removeHome(person)}
                            >
                              <Trash2 className="size-3.5 text-destructive" />
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Panel>
          </QuarkLoadedTab>
        </Tabs>
      </section>

      <Dialog
        open={directoryAddOpen}
        onOpenChange={(open) => {
          setDirectoryAddOpen(open);
          if (!open) setDirectoryCandidateKey("");
        }}
      >
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Adicionar colaborador técnico</DialogTitle>
            <DialogDescription>
              Escolha um colaborador existente no Quark que ainda não esteja associado à equipe
              técnica. Depois informe cidade, setor e supervisor.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label>Colaborador</Label>
            <Select value={directoryCandidateKey} onValueChange={setDirectoryCandidateKey}>
              <SelectTrigger>
                <SelectValue placeholder="Selecione um colaborador" />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                {directoryCandidates.map((person) => (
                  <SelectItem key={personKey(person)} value={personKey(person)}>
                    {person.full_name} · {person.unit_name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {!directoryCandidates.length && (
              <p className="text-xs text-muted-foreground">
                Todos os colaboradores disponíveis no Quark já possuem associação técnica.
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDirectoryAddOpen(false)}>
              Cancelar
            </Button>
            <Button
              onClick={continueAddDirectory}
              disabled={!directoryCandidateKey || !directoryCandidates.length}
            >
              Continuar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={homeAddOpen}
        onOpenChange={(open) => {
          setHomeAddOpen(open);
          if (!open) setHomeCandidateKey("");
        }}
      >
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Adicionar moradia</DialogTitle>
            <DialogDescription>
              Escolha um colaborador da equipe técnica que ainda não possui moradia cadastrada.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label>Colaborador</Label>
            <Select value={homeCandidateKey} onValueChange={setHomeCandidateKey}>
              <SelectTrigger>
                <SelectValue placeholder="Selecione um colaborador" />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                {homeCandidates.map((person) => (
                  <SelectItem key={personKey(person)} value={personKey(person)}>
                    {person.full_name} · {resolvePersonCity(person)} · {resolvePersonSector(person)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {!homeCandidates.length && (
              <p className="text-xs text-muted-foreground">
                Todos os colaboradores técnicos já possuem moradia cadastrada.
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setHomeAddOpen(false)}>
              Cancelar
            </Button>
            <Button
              onClick={continueAddHome}
              disabled={!homeCandidateKey || !homeCandidates.length}
            >
              Continuar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(mapPerson)} onOpenChange={(open) => !open && setMapPerson(null)}>
        <DialogContent className="max-h-[94vh] overflow-y-auto sm:max-w-6xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <MapPin className="size-5 text-primary" /> Mapa de batidas
            </DialogTitle>
            <DialogDescription>
              {mapPerson?.full_name} · compare cada ponto com a moradia cadastrada.
            </DialogDescription>
          </DialogHeader>

          {mapPerson && (
            <div className="space-y-4">
              <div className="grid gap-3 rounded-xl border border-border bg-secondary/30 p-3 md:grid-cols-2 xl:grid-cols-5">
                <div className="grid gap-1.5">
                  <Label>Visualização</Label>
                  <Select
                    value={mapMode}
                    onValueChange={(value) => setMapMode(value as "day" | "month" | "period")}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="day">Dia</SelectItem>
                      <SelectItem value="month">Mês</SelectItem>
                      <SelectItem value="period">Período do painel</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {mapMode === "day" ? (
                  <div className="grid gap-1.5">
                    <Label>Dia</Label>
                    <Input
                      type="date"
                      value={mapDate}
                      onChange={(event) => setMapDate(event.target.value)}
                    />
                  </div>
                ) : mapMode === "month" ? (
                  <div className="grid gap-1.5">
                    <Label>Mês</Label>
                    <Input
                      type="month"
                      value={mapMonth}
                      onChange={(event) => setMapMonth(event.target.value)}
                    />
                  </div>
                ) : (
                  <div className="grid gap-1.5">
                    <Label>Período</Label>
                    <div className="flex min-h-10 items-center rounded-md border border-input bg-background px-3 text-xs">
                      {localeDate(startDate)} a {localeDate(endDate)}
                    </div>
                  </div>
                )}

                <div className="grid gap-1.5">
                  <QuarkHomeRadiusInput
                    label="Raio da moradia"
                    valueMeters={homeRadiusMeters}
                    onChange={setHomeRadiusMeters}
                  />
                </div>

                <div className="grid gap-1.5 md:col-span-2 xl:col-span-1">
                  <Label>Fonte</Label>
                  <Button
                    onClick={() => void updateMapLocations()}
                    disabled={
                      syncing || syncingLocations || !mapRange.startDate || !mapRange.endDate
                    }
                  >
                    {syncingLocations ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <RefreshCw className="size-4" />
                    )}
                    {syncingLocations ? "Consultando..." : "Atualizar pela API"}
                  </Button>
                </div>
              </div>

              {!mapPerson.home && (
                <div className="rounded-xl border border-warning/30 bg-warning/10 p-3 text-xs">
                  Este colaborador ainda não possui moradia cadastrada. O mapa exibirá as batidas,
                  mas a distância e o raio só serão calculados depois do cadastro/importação.
                </div>
              )}

              {mapHasUnloadedRange && (
                <div className="rounded-xl border border-warning/30 bg-warning/10 p-3 text-xs">
                  <b>O período escolhido não está completamente carregado no painel.</b> Os números
                  deste mapa podem estar incompletos. Clique em
                  <b className="mx-1">Atualizar pela API</b>
                  para consultar e salvar no Supabase todas as batidas desse intervalo. Para
                  comparar diretamente com o Resumo da equipe, selecione
                  <b className="mx-1">Período do painel</b>.
                </div>
              )}

              <div className="space-y-3 rounded-xl border border-border bg-card p-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <b className="text-xs">Relatório individual de batidas próximas</b>
                    <p className="mt-1 text-[10px] text-muted-foreground">
                      Salve ou imprima a análise deste colaborador com apenas as batidas a até{" "}
                      {homeRadiusMeters} m da moradia.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={exportingReport || !mapNearPunches.length || mapHasUnloadedRange}
                      onClick={() => void saveIndividualImage()}
                    >
                      <ImageDown className="size-4" /> Salvar imagem PNG
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={exportingReport || !mapNearPunches.length || mapHasUnloadedRange}
                      onClick={() => void printIndividualReport()}
                    >
                      <Printer className="size-4" /> Imprimir / PDF
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={exportingReport || !mapNearPunches.length || mapHasUnloadedRange}
                      onClick={() => void downloadNearReport("individual")}
                    >
                      <FileDown className="size-4" /> XLSX individual
                    </Button>
                  </div>
                </div>
                <QuarkNearPunchSelection
                  punches={mapNearSelectionRows}
                  selected={mapSelectedNearIds}
                  disabled={exportingReport}
                  onChange={(ids) => {
                    setMapSelectedNearIds(ids);
                    setMapNearHomeOnly(true);
                  }}
                />
              </div>

              <div
                ref={reportPrintRef}
                className="space-y-4 rounded-xl border border-border bg-background p-3"
              >
                <div className="rounded-xl border border-border bg-card px-4 py-3">
                  <span className="text-[10px] font-black uppercase tracking-wider text-primary">
                    TechNET · Quark · Relatório individual
                  </span>
                  <h3 className="mt-1 text-base font-black">{mapPerson.full_name}</h3>
                  <p className="text-xs text-muted-foreground">
                    Supervisor: {mapPerson.directory?.supervisor ?? "Sem supervisor"} ·{" "}
                    {mapPerson.unit_name} · {resolvePersonSector(mapPerson)}
                  </p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Moradia: {mapPerson.home?.address ?? "Não cadastrada"} ·{" "}
                    {localeDate(mapRange.startDate)} a {localeDate(mapRange.endDate)} · Raio:{" "}
                    {homeRadiusMeters} metros
                  </p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Relatório: {mapSelectionLabel}
                  </p>
                  <p className="mt-1 text-[10px] text-muted-foreground">
                    Conferência operacional baseada em GPS; proximidade não comprova irregularidade.
                  </p>
                </div>
                <section
                  data-quark-report-highlights
                  style={{ display: "none" }}
                  className="rounded-xl border border-primary/30 bg-card px-4 py-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-[10px] font-black uppercase tracking-widest text-primary">
                        Batidas próximas da moradia
                      </p>
                      <h4 className="mt-1 text-lg font-black">
                        {mapNearHighlights.length} registro(s) dentro do raio de {homeRadiusMeters}{" "}
                        m
                      </h4>
                      <p className="text-[11px] text-muted-foreground">
                        Datas, horários e posição original da batida no dia.
                      </p>
                    </div>
                    <div className="rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-right">
                      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                        Período analisado
                      </p>
                      <b className="text-xs">
                        {localeDate(mapRange.startDate)} a {localeDate(mapRange.endDate)}
                      </b>
                    </div>
                  </div>
                  <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {mapNearHighlights.map((item) => (
                      <div
                        key={item.id}
                        className="rounded-xl border border-primary/30 bg-secondary/30 px-3 py-3"
                      >
                        <p className="text-[10px] font-black uppercase tracking-wide text-primary">
                          {item.number ? `${item.number}ª batida do dia` : "Batida próxima"}
                        </p>
                        <p className="mt-1 text-sm font-black">{item.date}</p>
                        <p className="text-xl font-black">{item.time}</p>
                        <p className="text-[10px] text-muted-foreground">
                          Distância: {formatDistance(item.meters)}
                        </p>
                      </div>
                    ))}
                  </div>
                </section>
                <div data-quark-report-kpis>
                  <KpiGrid
                    items={[
                      ["Batidas", mapPunches.length],
                      ["Próximas", mapStats.near],
                      ["Fora do raio", mapStats.outside],
                      ["Sem referência", mapStats.noReference],
                    ]}
                    clickableItems={["Próximas"]}
                    activeItem={mapNearHomeOnly ? "Próximas" : null}
                    onItemClick={(label) => {
                      if (label === "Próximas") {
                        setMapNearHomeOnly((current) => !current);
                      }
                    }}
                  />
                </div>

                {mapNearHomeOnly && (
                  <div
                    data-quark-report-filter
                    className="rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 text-xs text-muted-foreground"
                  >
                    Filtro ativo: mostrando {mapNearPunches.length} batida(s) selecionada(s), dentro
                    de {homeRadiusMeters} m da moradia, em {mapNearHomeDates.size} dia(s). O mapa e
                    a tabela abaixo mostram exatamente os mesmos registros. Clique em{" "}
                    <b className="mx-1 text-foreground">Próximas</b>
                    para voltar a todas as batidas.
                  </div>
                )}

                <QuarkLocationMap
                  person={mapPerson}
                  punches={visibleMapPunches}
                  punchNumbers={mapDayNumbers}
                  radiusMeters={homeRadiusMeters}
                />

                <div className="flex flex-wrap gap-2 text-[10px]">
                  <span className="rounded-full border border-border bg-card px-3 py-1.5">
                    <span className="mr-1.5 inline-block size-2 rounded-full bg-slate-950" />
                    Moradia
                  </span>
                  <span className="rounded-full border border-border bg-card px-3 py-1.5">
                    <span className="mr-1.5 inline-block size-2 rounded-full bg-emerald-600" />
                    Até {homeRadiusMeters} m
                  </span>
                  <span className="rounded-full border border-border bg-card px-3 py-1.5">
                    <span className="mr-1.5 inline-block size-2 rounded-full bg-primary" />
                    Fora do raio
                  </span>
                  <span className="rounded-full border border-border bg-card px-3 py-1.5">
                    Distância média: {formatDistance(mapStats.average)}
                  </span>
                </div>

                <div className="rounded-xl border border-border">
                  <div className="border-b border-border px-4 py-3">
                    <b className="text-xs">Batidas exibidas no mapa</b>
                    <p className="text-[10px] text-muted-foreground">
                      {mapNearHomeOnly
                        ? `${visibleMapPunches.length} batida(s) próximas em ${mapNearHomeDates.size} dia(s) · somente pontos até ${homeRadiusMeters} m`
                        : mapRange.startDate && mapRange.endDate
                          ? `${localeDate(mapRange.startDate)} a ${localeDate(mapRange.endDate)}`
                          : "Selecione um período válido."}
                    </p>
                  </div>
                  <div ref={mapTableRef} data-quark-report-table className="max-h-64 overflow-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Batida do dia</TableHead>
                          <TableHead>Data / hora</TableHead>
                          <TableHead>Local</TableHead>
                          <TableHead>Distância</TableHead>
                          <TableHead>Coordenadas</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {visibleMapPunches.map((punch) => {
                          const meters =
                            mapPerson.home && punch.latitude !== null && punch.longitude !== null
                              ? distanceMeters(
                                  punch.latitude,
                                  punch.longitude,
                                  mapPerson.home.latitude,
                                  mapPerson.home.longitude,
                                )
                              : null;
                          return (
                            <TableRow key={punch.point_id}>
                              <TableCell className="font-black">
                                {mapDayNumbers.get(punch.point_id) ?? "—"}
                              </TableCell>
                              <TableCell>
                                {localeDate(punch.work_date)}
                                <small className="block text-muted-foreground">
                                  {punch.punch_time?.slice(0, 5) ?? "—"}
                                </small>
                              </TableCell>
                              <TableCell>{punch.location ?? "Local não informado"}</TableCell>
                              <TableCell>
                                <span
                                  className={
                                    meters !== null && meters <= homeRadiusMeters
                                      ? "font-bold text-success-foreground"
                                      : meters !== null
                                        ? "font-bold text-late-foreground"
                                        : "text-muted-foreground"
                                  }
                                >
                                  {formatDistance(meters)}
                                </span>
                              </TableCell>
                              <TableCell>
                                {punch.latitude !== null && punch.longitude !== null ? (
                                  <a
                                    className="font-bold text-primary hover:underline"
                                    href={`https://www.google.com/maps?q=${punch.latitude},${punch.longitude}`}
                                    target="_blank"
                                    rel="noreferrer"
                                  >
                                    {punch.latitude.toFixed(6)}, {punch.longitude.toFixed(6)}
                                  </a>
                                ) : (
                                  "—"
                                )}
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                    {!visibleMapPunches.length && (
                      <Empty
                        text={
                          mapNearHomeOnly
                            ? "Nenhuma batida próxima selecionada. Marque os registros desejados na lista do relatório acima."
                            : "Nenhuma batida carregada para este recorte. Use Atualizar pela API."
                        }
                      />
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(directoryPerson)}
        onOpenChange={(open) => !open && setDirectoryPerson(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {directoryPerson && directoryKeys.has(personKey(directoryPerson))
                ? "Editar associação"
                : "Associar supervisor"}
            </DialogTitle>
            <DialogDescription>
              {directoryPerson?.full_name} · cidade, setor e supervisor responsáveis.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <FormInput
              label="Cidade"
              value={directoryForm.city}
              onChange={(value) => setDirectoryForm((current) => ({ ...current, city: value }))}
            />
            <FormInput
              label="Setor"
              value={directoryForm.sector}
              onChange={(value) => setDirectoryForm((current) => ({ ...current, sector: value }))}
            />
            <FormInput
              label="Supervisor"
              value={directoryForm.supervisor}
              onChange={(value) =>
                setDirectoryForm((current) => ({ ...current, supervisor: value }))
              }
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDirectoryPerson(null)}>
              Cancelar
            </Button>
            <Button onClick={submitDirectory} disabled={saving}>
              {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}{" "}
              Salvar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(homePerson)} onOpenChange={(open) => !open && setHomePerson(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{homePerson?.home ? "Editar moradia" : "Adicionar moradia"}</DialogTitle>
            <DialogDescription>
              {homePerson?.full_name} · endereço e coordenadas de referência.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <FormInput
                label="Endereço"
                value={homeForm.address}
                onChange={(value) => setHomeForm((current) => ({ ...current, address: value }))}
              />
            </div>
            <FormInput
              label="Latitude"
              value={homeForm.latitude}
              onChange={(value) => setHomeForm((current) => ({ ...current, latitude: value }))}
              placeholder="-5.7945"
            />
            <FormInput
              label="Longitude"
              value={homeForm.longitude}
              onChange={(value) => setHomeForm((current) => ({ ...current, longitude: value }))}
              placeholder="-35.2110"
            />
            <FormInput
              label="Cidade"
              value={homeForm.city}
              onChange={(value) => setHomeForm((current) => ({ ...current, city: value }))}
            />
            <FormInput
              label="UF"
              value={homeForm.state}
              onChange={(value) => setHomeForm((current) => ({ ...current, state: value }))}
            />
            <FormInput
              label="CEP"
              value={homeForm.postal_code}
              onChange={(value) => setHomeForm((current) => ({ ...current, postal_code: value }))}
            />
            <FormInput
              label="Bairro"
              value={homeForm.neighborhood}
              onChange={(value) => setHomeForm((current) => ({ ...current, neighborhood: value }))}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setHomePerson(null)}>
              Cancelar
            </Button>
            <Button onClick={submitHome} disabled={saving}>
              {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}{" "}
              Salvar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="grid gap-1.5">
      <Label>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">Todos</SelectItem>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function FormInput({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="grid gap-1.5">
      <Label>{label}</Label>
      <Input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
      />
    </div>
  );
}

function KpiGrid({
  items,
  clickableItems = [],
  activeItem = null,
  onItemClick,
}: {
  items: [string, number][];
  clickableItems?: string[];
  activeItem?: string | null;
  onItemClick?: (label: string) => void;
}) {
  const icons = [Users, Clock3, AlertTriangle, Building2];
  const columns = items.length > 4 ? "lg:grid-cols-3 2xl:grid-cols-6" : "xl:grid-cols-4";
  return (
    <div className={`mb-4 grid gap-3 sm:grid-cols-2 ${columns}`}>
      {items.map(([label, value], index) => {
        const Icon = icons[index] ?? Users;
        const clickable = clickableItems.includes(label);
        const active = activeItem === label;
        const className = [
          "rounded-xl border bg-card p-4 text-left shadow-card transition",
          active ? "border-primary ring-1 ring-primary/50" : "border-border",
          clickable
            ? "w-full cursor-pointer hover:border-primary/60 hover:bg-secondary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            : "",
        ]
          .filter(Boolean)
          .join(" ");
        const content = (
          <>
            <span className="flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-muted-foreground">
              <Icon className="size-3.5" />
              {label}
              {clickable && (
                <span className="normal-case tracking-normal text-primary">
                  · {active ? "filtro ativo" : "clique para filtrar"}
                </span>
              )}
            </span>
            <strong className="mt-1 block text-2xl font-black">{value}</strong>
          </>
        );

        return clickable ? (
          <button
            key={label}
            type="button"
            className={className}
            aria-pressed={active}
            onClick={() => onItemClick?.(label)}
          >
            {content}
          </button>
        ) : (
          <div key={label} className={className}>
            {content}
          </div>
        );
      })}
    </div>
  );
}

function Panel({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-border bg-card p-4 shadow-card">
      <div className="mb-3">
        <h2 className="text-sm font-black">{title}</h2>
        <p className="mt-0.5 text-[10px] text-muted-foreground">{subtitle}</p>
      </div>
      {children}
    </section>
  );
}

function Status({ active }: { active: boolean }) {
  return (
    <span
      className={`rounded-full px-2 py-1 text-[10px] font-bold ${active ? "bg-success-soft text-success-foreground" : "bg-secondary text-muted-foreground"}`}
    >
      {active ? "Ativo" : "Inativo"}
    </span>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="grid min-h-28 place-items-center text-xs text-muted-foreground">{text}</div>
  );
}
