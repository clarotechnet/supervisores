import { describe, expect, it } from "vitest";
import {
  buildLocationSummaries,
  buildOccurrences,
  currentClosingPeriod,
  distanceMeters,
  formatMinutes,
  mergeQuarkPeople,
  personKey,
  type QuarkHome,
  type QuarkPerson,
  type QuarkPunch,
} from "../src/lib/quark";
import { normalizeQuarkPersonName } from "../src/lib/quark-directory-import";
import { bankDay, bankPerson } from "./fixtures/quark-bank";
import { locationPunches } from "./fixtures/quark-location";

const person: QuarkPerson = {
  unit_id: 1,
  collaborator_id: "2",
  unit_name: "Unidade Natal",
  unit_city: "Natal",
  full_name: "Pessoa Teste",
  registration: null,
  job_title: null,
  job_link_title: null,
  api_sector: "Operacional",
  admission_date: null,
  is_active: true,
  is_esocial: false,
  first_seen_at: "2026-09-01T00:00:00Z",
  last_seen_at: "2026-09-01T00:00:00Z",
  updated_at: "2026-09-01T00:00:00Z",
};

describe("ciclo Quark", () => {
  it("usa o fechamento do dia 26 ao dia 25", () => {
    expect(currentClosingPeriod(new Date(2026, 8, 24, 12))).toEqual({
      startDate: "2026-08-26",
      endDate: "2026-09-25",
    });
    expect(currentClosingPeriod(new Date(2026, 8, 26, 12))).toEqual({
      startDate: "2026-09-26",
      endDate: "2026-10-25",
    });
  });

  it("formata saldo positivo e negativo", () => {
    expect(formatMinutes(125)).toBe("02:05");
    expect(formatMinutes(-65)).toBe("−01:05");
  });
});

describe("associações administrativas", () => {
  it("combina moradia sem alterar o cadastro recebido da API", () => {
    const home: QuarkHome = {
      unit_id: 1,
      collaborator_id: "2",
      address: "Endereço de teste",
      latitude: -5.8,
      longitude: -35.2,
      city: "Natal",
      state: "RN",
      postal_code: "",
      neighborhood: "",
      updated_by: null,
      created_at: "2026-09-01T00:00:00Z",
      updated_at: "2026-09-01T00:00:00Z",
    };
    const [merged] = mergeQuarkPeople([person], [], [home]);
    expect(personKey(merged!)).toBe("1:2");
    expect(merged?.home?.city).toBe("Natal");
    expect(merged?.full_name).toBe(person.full_name);
  });

  it("calcula distância geográfica em metros", () => {
    expect(distanceMeters(-5.8, -35.2, -5.8, -35.2)).toBe(0);
    expect(distanceMeters(-5.8, -35.2, -5.801, -35.2)).toBeGreaterThan(100);
  });
});

describe("importação da base técnica", () => {
  it("normaliza nomes para associação segura com o cadastro Quark", () => {
    expect(normalizeQuarkPersonName("  José   da Silva ")).toBe("JOSE DA SILVA");
    expect(normalizeQuarkPersonName("Ádria-Lorena")).toBe("ADRIA LORENA");
  });
});

describe("resumo de localização", () => {
  it("separa batidas próximas, fora do raio e sem referência", () => {
    const home: QuarkHome = {
      unit_id: 1,
      collaborator_id: "2",
      address: "Endereço de teste",
      latitude: -5.8,
      longitude: -35.2,
      city: "Natal",
      state: "RN",
      postal_code: "",
      neighborhood: "",
      updated_by: null,
      created_at: "2026-09-01T00:00:00Z",
      updated_at: "2026-09-01T00:00:00Z",
    };
    const [personView] = mergeQuarkPeople([person], [], [home]);
    const base: Omit<QuarkPunch, "point_id" | "latitude" | "longitude" | "location"> = {
      unit_id: 1,
      collaborator_id: "2",
      work_date: "2026-09-24",
      punched_at: null,
      punch_time: "08:00:00",
      observation: null,
      record_type: null,
      is_offline: false,
      is_out_of_tolerance: false,
      is_active: true,
      updated_at: "2026-09-24T12:00:00Z",
    };
    const punches: QuarkPunch[] = [
      { ...base, point_id: "1", latitude: -5.8, longitude: -35.2, location: "Casa" },
      { ...base, point_id: "2", latitude: -5.81, longitude: -35.2, location: "Cliente" },
      { ...base, point_id: "3", latitude: null, longitude: null, location: null },
    ];
    const [summary] = buildLocationSummaries([personView!], punches, 200);
    expect(summary?.nearHome).toBe(1);
    expect(summary?.outsideHome).toBe(1);
    expect(summary?.noReference).toBe(1);
    expect(summary?.punches).toBe(3);
  });
});

describe("ausências nas Ocorrências do Quark", () => {
  const technician = bankPerson("42", "Técnico de teste");
  const date = "2026-11-25";
  const workingDay = {
    ...bankDay(technician, date, 0),
    scheduled_minutes: 440,
    worked_minutes: 410,
    absence_minutes: 30,
    unexcused_absence_minutes: 30,
  };
  const punches = ["08:05:00", "12:27:00", "14:24:00", "16:52:00"].map((punch_time, index) => ({
    ...locationPunches[0]!,
    unit_id: technician.unit_id,
    collaborator_id: technician.collaborator_id,
    point_id: String(index),
    work_date: date,
    punch_time,
  }));
  const absentDay = {
    ...workingDay,
    worked_minutes: 0,
    absence_minutes: 440,
    unexcused_absence_minutes: 440,
  };

  it("mostra 30 minutos como ausência parcial quando há quatro batidas no dia", () => {
    expect(buildOccurrences([technician], [workingDay], punches)).toMatchObject([
      {
        type: "partial-absence",
        label: "Ausência parcial",
        detail: "00:30 de ausência",
        explanation: "4 batidas registradas no dia.",
      },
    ]);
  });

  it("confirma falta no dia só com jornada inteira não justificada e sem batidas ou horas trabalhadas", () => {
    const otherDayPunch = { ...punches[0]!, work_date: "2026-11-24" };
    expect(buildOccurrences([technician], [absentDay], [otherDayPunch])).toMatchObject([
      { type: "full-absence", label: "Falta no dia", detail: "07:20 de ausência" },
    ]);
  });

  it("reconhece ausência parcial quando o resumo já tem horas trabalhadas", () => {
    expect(buildOccurrences([technician], [workingDay], [])).toMatchObject([
      { type: "partial-absence", explanation: "Há horas trabalhadas no resumo do Quark." },
    ]);
  });

  it.each([
    ["só há 30 minutos e nenhuma batida", { ...workingDay, worked_minutes: 0 }, []],
    ["é dia de folga", { ...absentDay, is_day_off: true }, []],
    ["não há jornada prevista", { ...absentDay, scheduled_minutes: 0 }, []],
    [
      "o tempo foi abonado",
      { ...absentDay, excused_absence_minutes: 440, unexcused_absence_minutes: 0 },
      [],
    ],
    ["as batidas contradizem o resumo de ausência integral", absentDay, punches],
    ["só existe batida inativa", absentDay, [{ ...punches[0]!, is_active: false }]],
  ] as const)("marca para conferência quando %s", (_, day, points) => {
    const rows = buildOccurrences([technician], [day], [...points]);
    expect(rows).not.toContainEqual(expect.objectContaining({ type: "full-absence" }));
    expect(rows).toContainEqual(
      expect.objectContaining({
        type: "reported-absence",
        label: "Ausência a conferir",
        explanation: expect.stringContaining("Os dados não confirmam falta no dia todo."),
      }),
    );
  });

  it("não inventa ausência quando o resumo do Quark não registrou minutos", () => {
    expect(
      buildOccurrences([technician], [{ ...workingDay, absence_minutes: 0 }], punches),
    ).toEqual([]);
  });
});
