import { QueriesObserver, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Route } from "@/routes/_app.admin.quark";
import * as service from "@/services/quark";
import {
  QUARK_SYNC_RESOURCES,
  applyQuarkPunchRefresh,
  quarkDashboardQueries,
  quarkUserQueryKey,
  refreshQuarkQueries,
  type QuarkTab,
} from "@/services/quark-queries";
import { bankDays, bankPeople } from "./fixtures/quark-bank";
import { locationPunches } from "./fixtures/quark-location";

vi.mock("@/components/AppShell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/QuarkGate", () => ({
  QuarkGate: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "test-user" }, profile: { id: "test-user" } }),
}));
vi.mock("@/services/quark", () => ({
  fetchQuarkPeople: vi.fn(),
  fetchQuarkDirectories: vi.fn(),
  fetchQuarkDays: vi.fn(),
  fetchQuarkPunches: vi.fn(),
  fetchQuarkHomes: vi.fn(),
  fetchLastQuarkSync: vi.fn(),
}));

const start = "2026-09-26";
const end = "2026-10-25";
const directories = bankPeople.flatMap(({ directory }) => (directory ? [directory] : []));
const dashboard = (tab: QuarkTab = "hours") => quarkDashboardQueries("test-user", tab, start, end);

describe("carregamento do painel Quark", () => {
  let client: QueryClient;
  const stops: (() => void)[] = [];

  beforeEach(() => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    vi.resetAllMocks();
    vi.mocked(service.fetchQuarkPeople).mockResolvedValue(bankPeople);
    vi.mocked(service.fetchQuarkDirectories).mockResolvedValue(directories);
    vi.mocked(service.fetchQuarkDays).mockResolvedValue(bankDays);
    vi.mocked(service.fetchQuarkPunches).mockResolvedValue([]);
    vi.mocked(service.fetchQuarkHomes).mockResolvedValue([]);
    vi.mocked(service.fetchLastQuarkSync).mockResolvedValue(null);
  });

  afterEach(() => {
    for (const stop of stops.splice(0)) stop();
    client.clear();
    vi.useRealTimers();
  });

  function open(view = dashboard()) {
    const observer = new QueriesObserver(client, Object.values(view.options));
    const stop = observer.subscribe(() => {});
    stops.push(stop);
    return { observer, stop };
  }

  async function waitForHours() {
    const { options, required } = dashboard();
    await vi.waitFor(
      () => {
        expect(
          required.every(
            (resource) => client.getQueryData(options[resource].queryKey) !== undefined,
          ),
        ).toBe(true);
      },
      { interval: 5 },
    );
  }

  it("carrega o Banco de horas sem esperar batidas, moradias ou o histórico", async () => {
    vi.mocked(service.fetchLastQuarkSync).mockReturnValueOnce(new Promise(() => {}));
    open();
    await waitForHours();
    expect(service.fetchQuarkPeople).toHaveBeenCalledTimes(1);
    expect(service.fetchQuarkDirectories).toHaveBeenCalledTimes(1);
    expect(service.fetchQuarkDays).toHaveBeenCalledWith(start, end, expect.any(AbortSignal));
    expect(service.fetchQuarkPunches).not.toHaveBeenCalled();
    expect(service.fetchQuarkHomes).not.toHaveBeenCalled();
    expect(client.getQueryState(dashboard().options.lastSync.queryKey)?.fetchStatus).toBe(
      "fetching",
    );

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 9, 25, 12));
    const QuarkRoute = Route.options.component!;
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <QuarkRoute />
      </QueryClientProvider>,
    );
    expect(html).toContain("Indicadores do banco de horas");
    expect(html).toContain("Ana Positiva");
    expect(html).not.toContain("Carregando dados desta seção...");
  });

  it("carrega as batidas em Ocorrências e só busca moradias quando a seção precisa delas", async () => {
    const { observer } = open();
    await waitForHours();
    observer.setQueries(Object.values(dashboard("occurrences").options));
    expect(service.fetchQuarkPunches).toHaveBeenCalledTimes(1);
    expect(service.fetchQuarkHomes).not.toHaveBeenCalled();
    await vi.waitFor(
      () => expect(client.getQueryData(dashboard().options.punches.queryKey)).toEqual([]),
      { interval: 5 },
    );

    observer.setQueries(Object.values(dashboard("locations").options));
    expect(service.fetchQuarkHomes).toHaveBeenCalledTimes(1);
    expect(service.fetchQuarkPunches).toHaveBeenCalledTimes(1);
    expect(service.fetchQuarkDays).toHaveBeenCalledTimes(1);
  });

  it("reutiliza o recorte ao voltar pelo menu, mas separa datas e usuários", async () => {
    const first = open();
    await waitForHours();
    first.stop();
    const second = open();
    expect(second.observer.getCurrentResult()).toEqual(
      expect.arrayContaining([expect.objectContaining({ data: bankDays, isFetching: false })]),
    );
    expect(service.fetchQuarkDays).toHaveBeenCalledTimes(1);
    expect(service.fetchQuarkPeople).toHaveBeenCalledTimes(1);

    const otherPeriod = quarkDashboardQueries("test-user", "hours", "2026-10-26", "2026-11-25");
    const otherUser = quarkDashboardQueries("other-user", "hours", start, end);
    expect(client.getQueryData(otherPeriod.options.days.queryKey)).toBeUndefined();
    expect(client.getQueryData(otherUser.options.days.queryKey)).toBeUndefined();
    open(otherPeriod);
    expect(service.fetchQuarkDays).toHaveBeenLastCalledWith(
      "2026-10-26",
      "2026-11-25",
      expect.any(AbortSignal),
    );
    expect(service.fetchQuarkPeople).toHaveBeenCalledTimes(1);

    open(otherUser);
    expect(service.fetchQuarkPeople).toHaveBeenCalledTimes(2);
    client.removeQueries({ queryKey: quarkUserQueryKey("test-user") });
    expect(client.getQueryState(dashboard().options.days.queryKey)).toBeUndefined();
    expect(client.getQueryState(otherUser.options.days.queryKey)).toBeDefined();
  });

  it("mantém os dados visíveis enquanto revalida um cache antigo em segundo plano", async () => {
    const key = dashboard().options.days.queryKey;
    client.setQueryData(key, bankDays, { updatedAt: Date.now() - 3 * 60_000 });
    let complete: (() => void) | undefined;
    vi.mocked(service.fetchQuarkDays).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = () => resolve([]);
        }),
    );
    open();
    expect(client.getQueryState(key)).toMatchObject({ data: bankDays, fetchStatus: "fetching" });
    complete?.();
    await vi.waitFor(() => expect(client.getQueryData(key)).toEqual([]), { interval: 5 });
  });

  it("revalida o cache depois da sincronização e deixa seções ainda fechadas sob demanda", async () => {
    const { options } = dashboard();
    client.setQueryData(options.punches.queryKey, []);
    client.setQueryData(options.homes.queryKey, []);
    open();
    await waitForHours();
    vi.mocked(service.fetchQuarkDays).mockResolvedValueOnce([]);
    await refreshQuarkQueries(client, "test-user", QUARK_SYNC_RESOURCES);

    expect(client.getQueryData(options.days.queryKey)).toEqual([]);
    expect(service.fetchQuarkDays).toHaveBeenCalledTimes(2);
    expect(service.fetchQuarkDirectories).toHaveBeenCalledTimes(1);
    expect(service.fetchQuarkPunches).not.toHaveBeenCalled();
    expect(client.getQueryState(options.punches.queryKey)?.isInvalidated).toBe(true);
    expect(client.getQueryState(options.homes.queryKey)?.isInvalidated).toBe(false);
  });

  it("atualiza o mapa sem recarregar as batidas da equipe nem misturar intervalos", async () => {
    const current = dashboard("locations");
    const next = quarkDashboardQueries("test-user", "locations", "2026-10-26", "2026-11-25");
    const otherUser = quarkDashboardQueries("other-user", "locations", start, end);
    const key = current.options.punches.queryKey;
    const existing = { ...locationPunches[0]!, work_date: end };
    const otherPerson = { ...existing, collaborator_id: "43", point_id: "other" };
    const corrected = { ...existing, point_id: "corrected" };
    const outside = { ...existing, work_date: "2026-10-26", point_id: "next-period" };
    const updatedAt = Date.now() - 30_000;

    client.setQueryData(key, [existing, otherPerson], { updatedAt });
    client.setQueryData(next.options.punches.queryKey, []);
    client.setQueryData(otherUser.options.punches.queryKey, [existing]);
    open(current);
    await applyQuarkPunchRefresh(client, "test-user", {
      personKey: "1:42",
      startDate: end,
      endDate: outside.work_date,
      punches: [corrected, outside],
    });

    expect(client.getQueryData(key)).toEqual([otherPerson, corrected]);
    expect(client.getQueryState(key)?.dataUpdatedAt).toBe(updatedAt);
    expect(client.getQueryData(next.options.punches.queryKey)).toEqual([outside]);
    expect(client.getQueryData(otherUser.options.punches.queryKey)).toEqual([existing]);
    expect(service.fetchQuarkPunches).not.toHaveBeenCalled();
  });

  it("cancela a leitura do período anterior e não consulta datas incompletas", () => {
    vi.mocked(service.fetchQuarkDays).mockReturnValueOnce(new Promise(() => {}));
    const { observer } = open();
    const signal = vi.mocked(service.fetchQuarkDays).mock.calls[0]?.[2];
    expect(signal?.aborted).toBe(false);
    const invalid = quarkDashboardQueries("test-user", "hours", start, "");
    observer.setQueries(Object.values(invalid.options));
    expect(signal?.aborted).toBe(true);
    expect(invalid.invalidPeriod).toBe(true);
    expect(service.fetchQuarkDays).toHaveBeenCalledTimes(1);
  });
});
