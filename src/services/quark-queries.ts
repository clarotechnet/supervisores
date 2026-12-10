import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { personKey, type QuarkPunch } from "@/lib/quark";
import {
  fetchLastQuarkSync,
  fetchQuarkDays,
  fetchQuarkDirectories,
  fetchQuarkHomes,
  fetchQuarkPeople,
  fetchQuarkPunches,
} from "@/services/quark";

type QuarkTabResource = "people" | "directories" | "days" | "punches" | "homes" | "lastSync";
type QuarkResource = QuarkTabResource | "deviationPunches";

const tabResources = {
  hours: ["days"],
  people: ["homes"],
  occurrences: ["days", "punches"],
  deviations: [],
  locations: ["punches", "homes"],
  directory: ["homes"],
  homes: ["homes"],
} satisfies Record<string, QuarkTabResource[]>;

export type QuarkTab = keyof typeof tabResources;
export type QuarkPunchRefresh = {
  personKey: string;
  startDate: string;
  endDate: string;
  punches: QuarkPunch[];
};

export const quarkUserQueryKey = (userId: string) => ["quark", userId] as const;
const resourceKey = (userId: string, resource: QuarkResource) =>
  [...quarkUserQueryKey(userId), resource] as const;

// Re-use recent results on navigation. Old results can be displayed while revalidating.
const cacheOptions = { staleTime: 2 * 60_000, gcTime: 5 * 60_000 };

export function quarkDashboardQueries(userId: string, tab: QuarkTab, start: string, end: string) {
  const needed: readonly QuarkTabResource[] = tabResources[tab];
  const required: QuarkTabResource[] = ["people", "directories", ...needed];
  const periodValid = Boolean(start && end && start <= end);
  return {
    periodValid,
    invalidPeriod:
      !periodValid &&
      (tab === "deviations" || needed.includes("days") || needed.includes("punches")),
    required,
    options: {
      people: queryOptions({
        ...cacheOptions,
        queryKey: resourceKey(userId, "people"),
        queryFn: ({ signal }) => fetchQuarkPeople(signal),
      }),
      directories: queryOptions({
        ...cacheOptions,
        queryKey: resourceKey(userId, "directories"),
        queryFn: ({ signal }) => fetchQuarkDirectories(signal),
      }),
      days: queryOptions({
        ...cacheOptions,
        queryKey: [...resourceKey(userId, "days"), start, end] as const,
        enabled: periodValid && needed.includes("days"),
        queryFn: ({ signal }) => fetchQuarkDays(start, end, signal),
      }),
      punches: queryOptions({
        ...cacheOptions,
        queryKey: [...resourceKey(userId, "punches"), start, end] as const,
        enabled: periodValid && needed.includes("punches"),
        queryFn: ({ signal }) => fetchQuarkPunches(start, end, signal),
      }),
      homes: queryOptions({
        ...cacheOptions,
        queryKey: resourceKey(userId, "homes"),
        enabled: needed.includes("homes"),
        queryFn: ({ signal }) => fetchQuarkHomes(signal),
      }),
      lastSync: queryOptions({
        ...cacheOptions,
        queryKey: resourceKey(userId, "lastSync"),
        queryFn: ({ signal }) => fetchLastQuarkSync(signal),
      }),
    },
  };
}

export const QUARK_SYNC_RESOURCES = [
  "people",
  "days",
  "punches",
  "lastSync",
  "deviationPunches",
] as const;

export async function refreshQuarkQueries(
  client: QueryClient,
  userId: string,
  resources: readonly QuarkResource[],
) {
  const filters = resources.map((resource) => ({ queryKey: resourceKey(userId, resource) }));
  // Don't allow a paginated read that began before a write to populate the cache afterwards.
  await Promise.all(filters.map((filter) => client.cancelQueries(filter)));
  // Inactive tabs/periods are marked stale without fetching their data yet.
  await Promise.all(filters.map((filter) => client.invalidateQueries(filter)));
}

export async function applyQuarkPunchRefresh(
  client: QueryClient,
  userId: string,
  refreshed: QuarkPunchRefresh,
) {
  const filters = {
    queryKey: resourceKey(userId, "punches"),
    predicate: ({ queryKey }: { queryKey: readonly unknown[] }) => {
      const [, , , start, end] = queryKey;
      return (
        typeof start === "string" &&
        typeof end === "string" &&
        start <= refreshed.endDate &&
        end >= refreshed.startDate
      );
    },
  };
  await client.cancelQueries(filters);
  for (const [key, rows] of client.getQueriesData<QuarkPunch[]>(filters)) {
    if (!rows) continue;
    const [, , , start, end] = key;
    if (typeof start !== "string" || typeof end !== "string") continue;
    const state = client.getQueryState(key);
    if (!state) continue;
    const inRefresh = (punch: QuarkPunch) =>
      personKey(punch) === refreshed.personKey &&
      punch.work_date >= refreshed.startDate &&
      punch.work_date <= refreshed.endDate;
    client.setQueryData(
      key,
      [
        ...rows.filter((punch) => !inRefresh(punch)),
        ...refreshed.punches.filter(
          (punch) => inRefresh(punch) && punch.work_date >= start && punch.work_date <= end,
        ),
      ],
      // Refreshing one collaborator does not make the whole team snapshot newer.
      { updatedAt: state.dataUpdatedAt },
    );
    if (state.isInvalidated) {
      void client.invalidateQueries({ queryKey: key, exact: true, refetchType: "none" });
    }
  }
  // A cancelled first load has no snapshot to patch. Restart only those active reads.
  void client.refetchQueries({
    ...filters,
    type: "active",
    predicate: (query) => filters.predicate(query) && query.state.data === undefined,
  });
}
