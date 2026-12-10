import { describe, expect, it } from "vitest";
import { referenceCityMembers } from "../src/components/quality/reference-city-members";
import { referenceCityShortcuts } from "../src/components/quality/reference-main-cities";
import { qualityCityKey, qualityCityOptions } from "../src/lib/quality-city";

describe("identidade das cidades no painel de qualidade", () => {
  it("exibe uma única opção para variações de caixa, acentos e espaços", () => {
    const values = [
      "Fortaleza",
      "FORTALEZA",
      " fortaleza ",
      "MOSSORO",
      "Mossoró",
      "RECIFE",
      "Recife",
      "PARNAMIRIM",
      "Natal",
      "NATAL /PARNAMIRIM",
    ];
    const expected = ["Fortaleza", "Mossoró", "Natal / Parnamirim", "Recife"];
    expect(qualityCityOptions(values)).toEqual(expected);
    expect(qualityCityOptions([...values].reverse())).toEqual(expected);
    expect(referenceCityMembers("FORTALEZA", values)).toEqual(values.slice(0, 3));
  });

  it("agrupa outros municípios sem misturar cidades diferentes ou mudar o registro de origem", () => {
    expect(
      qualityCityOptions(["GOIANIA", "Goiânia", "goiânia", "São  Gonçalo", "São José", ""]),
    ).toEqual(["Goiânia", "São Gonçalo", "São José"]);
    expect(qualityCityKey("SAO GONÇALO")).toBe(qualityCityKey("São  Gonçalo"));
    expect(qualityCityKey("São Gonçalo")).not.toBe(qualityCityKey("São José"));
    expect(referenceCityMembers("SAO GONCALO", ["São  Gonçalo", "São José"])).toEqual([
      "São  Gonçalo",
    ]);
  });
  it("seleciona nomes individuais e agrupados de Natal/Parnamirim sem perder os cadastrados", () => {
    const available = [
      "Natal",
      "Parnamirim",
      "NATAL/PARNAMIRIM",
      "Natal / Parnamirim",
      "NATAL / PARNAMIRIM",
      "Fortaleza",
      "Recife",
    ];
    expect(referenceCityMembers("Natal / Parnamirim", available)).toEqual(available.slice(0, 5));
    expect(referenceCityMembers("NATAL/PARNAMIRIM", available)).toEqual(available.slice(0, 5));
    expect(available).toHaveLength(7);
  });
  it("mantém os valores reais para o filtro e não inclui cidades de outro grupo", () => {
    expect(referenceCityMembers("Mossoró", ["MOSSORO", "Mossoró", "Recife", "MOSSORO"])).toEqual([
      "MOSSORO",
      "Mossoró",
    ]);
    expect(referenceCityMembers("", ["Natal", "Parnamirim"])).toEqual([]);
    expect(referenceCityMembers("Natal", ["Recife"])).toEqual([]);
  });
  it("oculta só os atalhos de cidades fora das quatro principais", () => {
    const all = qualityCityOptions([
      "FORTALEZA",
      "fortaleza",
      " NATAL ",
      "Parnamirim",
      "MOSSORO",
      "RECIFE",
      "Goiana",
      "Paulista",
    ]);
    expect(referenceCityShortcuts(all, true)).toEqual([
      "Fortaleza",
      "Mossoró",
      "Natal / Parnamirim",
      "Recife",
    ]);
    expect(referenceCityShortcuts(all, false)).toEqual([
      "Fortaleza",
      "Goiana",
      "Mossoró",
      "Natal / Parnamirim",
      "Paulista",
      "Recife",
    ]);
  });
});
