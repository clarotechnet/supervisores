import { readFile } from "node:fs/promises";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  buildQuarkDeviations,
  formatDeviation,
  linkQuarkToaWindows,
  matchesQuarkDeviationScope,
  quarkDeviationDays,
  summarizeQuarkDeviations,
  type QuarkDeviationRow,
  type QuarkToaWindow,
} from "@/lib/quark-deviations";
import { createQuarkDeviationsWorkbook } from "@/lib/quark-deviations-export";
import {
  parseQuarkToaFile,
  parseQuarkToaRows,
  suggestQuarkToaBucket,
} from "@/lib/quark-toa-import";
import { bankPerson } from "./fixtures/quark-bank";

const headers = [
  "Recurso",
  "Login do Técnico",
  "Data",
  "Status da Atividade",
  "Concluiu Atividade",
  "Início",
  "Fim",
  "Fim do SLA",
  "ID do Recurso",
];
const date = "2026-12-08";
const person = bankPerson("10", "João Técnico");
const toa: QuarkToaWindow = {
  bucket: "BUCKET-A",
  work_date: date,
  resource_key: "R:123",
  technician_name: "JOAO TECNICO",
  login: "Z123456",
  first_minute: 608,
  last_minute: 964,
  updated_at: "2026-12-10T12:00:00Z",
};
const punch = {
  unit_id: person.unit_id,
  collaborator_id: person.collaborator_id,
  work_date: date,
  first_minute: 466,
  last_minute: 1021,
  distinct_marks: 4,
};
const comparison = () => buildQuarkDeviations(linkQuarkToaWindows([toa], [person]), [punch]);

describe("atividade bruta TOA", () => {
  it("usa somente Fim das concluídas e identifica linha sem login pelo recurso e data", () => {
    const parsed = parseQuarkToaRows([
      [
        headers,
        ["João Técnico", "", "08/12/26", "cancelado", "", "", "06:00", "06:30", "123"],
        ["João Técnico", "", "08/12/26", "concluído", "Z999999", "10:06", "10:08", "06:00", "123"],
        [
          "João Técnico",
          "Z123456",
          "08/12/26",
          "concluído",
          "Z000000",
          "12:40",
          "16:04",
          "19:00",
          "123",
        ],
        ["João Técnico", "", "08/12/26", "não concluído", "", "17:00", "19:30", "", "123"],
        ["João Técnico", "", "08/12/26", "iniciado", "", "17:00", "20:00", "", "123"],
        ["João Técnico", "", "08/12/26", "suspenso", "", "17:00", "21:00", "", "123"],
        ["João Técnico", "Z888888", "09/12/26", "cancelado", "", "", "", "", "123"],
      ],
    ]);
    expect(parsed).toMatchObject({
      activityCount: 7,
      completedCount: 2,
      ignoredStatuses: 5,
      invalidRows: 0,
    });
    expect(parsed.windows).toEqual([
      {
        work_date: date,
        resource_key: "R:123",
        technician_name: "João Técnico",
        login: "Z123456",
        first_minute: 608,
        last_minute: 964,
      },
      expect.objectContaining({
        work_date: "2026-12-09",
        login: "Z888888",
        first_minute: null,
        last_minute: null,
      }),
    ]);
  });

  it("sinaliza IDs conflitantes e horários concluídos inválidos", () => {
    const parsed = parseQuarkToaRows([
      [
        headers,
        ["Nome", "Z1", "08/12/26", "concluído", "", "10:00", "10:08", "", "13"],
        ["Nome", "Z2", "08/12/26", "concluído", "", "11:00", "11:08", "", "13"],
        ["Nome", "Z3", "08/12/26", "concluído", "", "23:00", "01:00", "", "14"],
        ["Nome", "Z3", "31/11/26", "concluído", "", "08:00", "08:30", "", "14"],
        ["Nome", "Z3", "09/12/26", "concluído", "", "08:00", "", "", "14"],
      ],
    ]);
    expect(parsed).toMatchObject({ windows: [], invalidRows: 3, ambiguousGroups: 1 });
  });

  it("mapeia CSV com BOM, ;, aspas e quebras de linha", async () => {
    const raw =
      "\uFEFFsep=;\r\n" +
      headers.join(";") +
      '\r\n"João ""A""; Técnico";Z1;08/12/26;concluído;;10:06;10:08;"ignorar\nesta coluna";10';
    const file = new File([raw], "Atividades-NTL-DMV_08_12_26.csv");
    const parsed = await parseQuarkToaFile(file);
    expect(suggestQuarkToaBucket(file.name)).toBe("NTL-DMV");
    expect(suggestQuarkToaBucket("Relatorio.csv")).toBe("");
    expect(parsed.windows).toEqual([
      expect.objectContaining({
        technician_name: 'João "A"; Técnico',
        first_minute: 608,
        last_minute: 608,
      }),
    ]);
  });

  it("mapeia células de data e horário do Excel sem depender do fuso do navegador", async () => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet("Page 1");
    sheet.addRow(headers);
    sheet.addRow([
      "Técnico",
      "Z1",
      new Date("2026-12-08T00:00:00Z"),
      "concluído",
      "",
      606 / 1440,
      608 / 1440,
      "",
      13,
    ]);
    sheet.getColumn(6).numFmt = "hh:mm";
    sheet.getColumn(7).numFmt = "hh:mm";
    const data = await book.xlsx.writeBuffer();
    const parsed = await parseQuarkToaFile(new File([data], "atividades.xlsx"));
    expect(parsed.windows).toEqual([
      expect.objectContaining({ work_date: date, first_minute: 608 }),
    ]);
  });

  it.each([false, true])(
    "lê o XLSX bruto do TOA com as abas na raiz (1904: %s)",
    async (date1904) => {
      const day = new Date(`${date}T00:00:00Z`);
      const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
      const book = new ExcelJS.Workbook();
      book.properties.date1904 = date1904;
      const sheet = book.addWorksheet("Atividades");
      sheet.addRows([
        headers,
        ["João Técnico Completo", "Z1", day, "concluído", "", 606 / 1440, 608 / 1440, "", 13],
        [
          "João Técnico Completo",
          "Z1",
          (+day - epoch) / 86_400_000,
          "concluído",
          "",
          "15:00",
          "16:04",
          "",
          13,
        ],
      ]);
      sheet.getCell("F2").numFmt = sheet.getCell("G2").numFmt = "hh:mm";

      const parts = unzipSync(new Uint8Array(await book.xlsx.writeBuffer()));
      const flatParts: Record<string, Uint8Array> = {};
      for (const [path, part] of Object.entries(parts)) {
        if (path.endsWith("/")) continue;
        const flat = path.replace(/^xl\/(?:worksheets\/)?/, "");
        flatParts[flat] =
          path === "xl/workbook.xml" && !date1904
            ? strToU8(strFromU8(part).replace(/<workbookPr\b[^>]*\/>/, ""))
            : path === "xl/_rels/workbook.xml.rels"
              ? strToU8(strFromU8(part).replace(/Target="worksheets\//g, 'Target="'))
              : path === "[Content_Types].xml" || path === "_rels/.rels"
                ? strToU8(
                    strFromU8(part).replace(/(PartName="\/|Target=")xl\/(?:worksheets\/)?/g, "$1"),
                  )
                : part;
      }
      const file = new File([zipSync(flatParts)], "Atividades-NTL-DMV_08_12_26.xlsx");
      const parsed = await parseQuarkToaFile(file);
      expect(parsed).toMatchObject({ activityCount: 2, completedCount: 2, invalidRows: 0 });
      expect(parsed.windows).toEqual([
        {
          work_date: date,
          resource_key: "R:13",
          technician_name: "João Técnico Completo",
          login: "Z1",
          first_minute: 608,
          last_minute: 964,
        },
      ]);
    },
  );
});

describe("Desvios no Quark", () => {
  it("cruza nome completo e dia, calcula os dois desvios assinados e o total", () => {
    const rows = comparison();
    expect(rows[0]).toMatchObject({
      status: "compared",
      quarkStart: 466,
      quarkEnd: 1021,
      toaStart: 608,
      toaEnd: 964,
      startDelta: 142,
      endDelta: 57,
      totalDelta: 199,
    });
    expect(formatDeviation(rows[0]!.totalDelta)).toBe("+03:19");
    const negative = buildQuarkDeviations(linkQuarkToaWindows([toa], [person]), [
      { ...punch, first_minute: 627, last_minute: 902 },
    ]);
    expect(negative[0]).toMatchObject({ startDelta: -19, endDelta: -62, totalDelta: -81 });
    expect(
      matchesQuarkDeviationScope(rows[0]!, {
        search: "z123456",
        unit: "all",
        city: "Recife",
        sector: "all",
        supervisor: "Equipe A",
      }),
    ).toBe(true);
  });

  it("não inventa comparação se faltarem dados ou o nome for ambíguo", () => {
    const linked = linkQuarkToaWindows([toa], [person]);
    expect(buildQuarkDeviations(linked, [])[0]).toMatchObject({
      status: "noPunches",
      totalDelta: null,
    });
    expect(
      buildQuarkDeviations(linked, [
        { ...punch, distinct_marks: 1, last_minute: punch.first_minute },
      ])[0],
    ).toMatchObject({ status: "incompletePunches", quarkEnd: null, totalDelta: null });
    expect(
      buildQuarkDeviations(linkQuarkToaWindows([{ ...toa, last_minute: 608 }], [person]), [
        punch,
      ])[0],
    ).toMatchObject({ status: "incompleteToa", totalDelta: null });
    expect(
      buildQuarkDeviations(
        linkQuarkToaWindows([{ ...toa, first_minute: null, last_minute: null }], [person]),
        [punch],
      )[0],
    ).toMatchObject({ status: "noToa", totalDelta: null });
    const homonym = bankPerson("20", "JOAO TECNICO", 2);
    const ambiguous = linkQuarkToaWindows([toa], [person, homonym]);
    expect(quarkDeviationDays(ambiguous)).toEqual([]);
    expect(buildQuarkDeviations(ambiguous, [punch])[0]).toMatchObject({ status: "ambiguous" });
    const linkedByLogin = linkQuarkToaWindows(
      [toa],
      [person, { ...homonym, registration: toa.login }],
    );
    expect(quarkDeviationDays(linkedByLogin)).toEqual([
      {
        unit_id: 2,
        collaborator_id: "20",
        work_date: date,
      },
    ]);
  });

  it("pondera o dia uma vez mesmo com múltiplos buckets, respeitando o filtro", () => {
    const linked = linkQuarkToaWindows(
      [toa, { ...toa, bucket: "BUCKET-B", first_minute: 620, last_minute: 1000 }],
      [person],
    );
    expect(quarkDeviationDays(linked)).toHaveLength(1);
    const all = buildQuarkDeviations(linked, [punch]);
    expect(all).toHaveLength(1);
    expect(summarizeQuarkDeviations(all)).toMatchObject({ count: 1, total: 163, pending: 0 });
    expect(
      summarizeQuarkDeviations(buildQuarkDeviations(linked, [punch], ["BUCKET-A"])),
    ).toMatchObject({ count: 1, total: 199 });
    const conflicting = linkQuarkToaWindows(
      [toa, { ...toa, bucket: "BUCKET-B", login: "Z999999" }],
      [person],
    );
    expect(quarkDeviationDays(conflicting)).toEqual([]);
  });

  it("reúne dois buckets do mesmo supervisor sem contar o técnico-dia duas vezes", () => {
    const pwm = bankPerson("21", "Ana Técnica", 2);
    const otherBucket = bankPerson("31", "Bruno Técnico", 3);
    const third = bankPerson("41", "Carla Técnica", 2);
    const otherSupervisor = {
      ...third,
      directory: { ...third.directory!, supervisor: "Equipe B" },
    };
    const linked = linkQuarkToaWindows(
      [
        { ...toa, bucket: "NTL-DMV" },
        { ...toa, bucket: "PWM-DMV", first_minute: 620, last_minute: 1000 },
        { ...toa, bucket: "OUTRO", first_minute: 500, last_minute: 1030 },
        {
          ...toa,
          bucket: "PWM-DMV",
          resource_key: "R:21",
          technician_name: pwm.full_name,
          login: "Z0021",
        },
        {
          ...toa,
          bucket: "OUTRO",
          resource_key: "R:31",
          technician_name: otherBucket.full_name,
          login: "Z0031",
        },
        {
          ...toa,
          bucket: "PWM-DMV",
          resource_key: "R:41",
          technician_name: otherSupervisor.full_name,
          login: "Z0041",
        },
      ],
      [person, pwm, otherBucket, otherSupervisor],
    );
    const punches = quarkDeviationDays(linked).map((day) => ({ ...punch, ...day }));
    const matchesSupervisor = (row: QuarkDeviationRow) =>
      matchesQuarkDeviationScope(row, {
        search: "",
        unit: "all",
        city: "all",
        sector: "all",
        supervisor: "Equipe A",
      });
    const rows = buildQuarkDeviations(linked, punches, ["NTL-DMV", "PWM-DMV"]).filter(
      matchesSupervisor,
    );
    expect(rows.map((row) => row.name)).toEqual([pwm.full_name, person.full_name]);
    expect(rows[1]).toMatchObject({
      buckets: ["NTL-DMV", "PWM-DMV"],
      toaStart: 608,
      toaEnd: 1000,
      totalDelta: 163,
    });
    expect(summarizeQuarkDeviations(rows)).toMatchObject({ count: 2, total: 362, pending: 0 });
    expect(buildQuarkDeviations(linked, punches).filter(matchesSupervisor)).toHaveLength(3);
    expect(buildQuarkDeviations(linked, punches, ["SEM-DADOS"])).toEqual([]);
  });

  it("exporta horas de relógio e desvios em minutos numéricos no mesmo recorte", async () => {
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(
      await createQuarkDeviationsWorkbook(comparison(), {
        from: date,
        to: date,
        buckets: [toa.bucket, "BUCKET-B"],
        description: "",
      }),
    );
    expect(book.worksheets.map((tab) => tab.name)).toEqual([
      "Resumo",
      "Detalhamento",
      "Por técnico",
      "Por dia",
    ]);
    expect(book.getWorksheet("Resumo")?.getCell("B3").value).toBe("BUCKET-A, BUCKET-B");
    expect(book.getWorksheet("Detalhamento")?.getCell("O2").value).toBe(199);
    expect(book.getWorksheet("Detalhamento")?.getCell("P2").value).toBe("+03:19");
    expect(book.getWorksheet("Detalhamento")?.getCell("K2").numFmt).toBe("hh:mm");
    expect(book.getWorksheet("Por dia")?.getCell("E2").value).toBe(199);
  });
});

const fixtureDir = process.env.QUARK_TOA_FIXTURE_DIR;
it.skipIf(!fixtureDir)(
  "processa os dois formatos da mesma exportação sem divergência",
  async () => {
    const files = await Promise.all(
      ["xlsx", "csv"].map(async (format) => {
        const name = `Atividades-NTL-DMV_08_12_26.${format}`;
        return parseQuarkToaFile(new File([await readFile(join(fixtureDir!, name))], name));
      }),
    );
    expect(files[0]).toEqual(files[1]);
    expect(files[0]).toMatchObject({
      activityCount: 399,
      completedCount: 356,
      ignoredStatuses: 43,
      invalidRows: 0,
      ambiguousGroups: 0,
    });
    expect(files[0]?.windows).toHaveLength(51);
    const login = process.env.QUARK_TOA_FIXTURE_LOGIN;
    expect(files[0]?.windows).toContainEqual(
      expect.objectContaining({
        work_date: date,
        first_minute: 608,
        last_minute: 964,
        ...(login ? { login } : {}),
      }),
    );
  },
);
