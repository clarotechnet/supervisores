import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { QuarkDeviations } from "@/components/QuarkDeviations";
import type { QuarkPersonView } from "@/lib/quark";
import {
  linkQuarkToaWindows,
  quarkDeviationDays,
  type QuarkDeviationScope,
  type QuarkPunchWindow,
  type QuarkToaWindow,
} from "@/lib/quark-deviations";
import { quarkUserQueryKey } from "@/services/quark-queries";
import { bankPerson } from "./fixtures/quark-bank";

const firstDay = "2026-12-01";
const secondDay = "2026-12-02";
const ana = bankPerson("10", "Ana Técnica");
const bruno = bankPerson("20", "Bruno Técnico", 2);
const carla = bankPerson("30", "Carla Sem Batidas");
const people = [ana, bruno, carla];

function activity(person: QuarkPersonView, work_date: string, bucket: string): QuarkToaWindow {
  return {
    work_date,
    bucket,
    resource_key: `R:${bucket}-${person.collaborator_id}`,
    technician_name: person.full_name,
    login: person.registration,
    first_minute: 600,
    last_minute: 960,
    updated_at: `${work_date}T22:00:00Z`,
  };
}

const activities = [
  activity(ana, firstDay, "BUCKET-A"),
  activity(ana, secondDay, "BUCKET-B"),
  activity(bruno, secondDay, "BUCKET-B"),
  activity(carla, secondDay, "BUCKET-B"),
];

function renderPanel(to = secondDay, scope: Partial<QuarkDeviationScope> = {}) {
  const client = new QueryClient();
  const prefix = quarkUserQueryKey("teste");
  const windows = activities.filter((row) => row.work_date <= to);
  const days = quarkDeviationDays(linkQuarkToaWindows(windows, people));
  const punches: QuarkPunchWindow[] = days
    .filter((day) => day.collaborator_id !== carla.collaborator_id)
    .map((day) => ({ ...day, first_minute: 480, last_minute: 1020, distinct_marks: 4 }));
  client.setQueryData([...prefix, "toaWindows", firstDay, to], windows);
  client.setQueryData([...prefix, "deviationPunches", firstDay, to, days], punches);
  try {
    return renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <QuarkDeviations
          userId="teste"
          from={firstDay}
          to={to}
          people={people}
          scope={{
            search: "",
            unit: "all",
            city: "all",
            sector: "all",
            supervisor: "all",
            ...scope,
          }}
          onPeriod={() => {}}
        />
      </QueryClientProvider>,
    );
  } finally {
    client.clear();
  }
}

function indicator(html: string, title: string) {
  return html.match(new RegExp(`>${title}</p><p[^>]*>([^<]+)</p>`))?.[1];
}

describe("indicadores de Desvios do Quark", () => {
  it("conta cada técnico uma vez no período e mantém a soma das três comparações diárias", () => {
    const html = renderPanel();
    expect(indicator(html, "Técnicos comparados")).toBe("2");
    expect(indicator(html, "Diferença total")).toBe("+09:00");
    expect(html).toContain("1 registro sem comparação");
  });

  it("respeita o período e o filtro de colaborador sem incluir quem não foi comparado", () => {
    expect(indicator(renderPanel(firstDay), "Técnicos comparados")).toBe("1");
    expect(indicator(renderPanel(secondDay, { search: "Ana" }), "Técnicos comparados")).toBe("1");
    expect(indicator(renderPanel(secondDay, { search: "Carla" }), "Técnicos comparados")).toBe("0");
  });
});
