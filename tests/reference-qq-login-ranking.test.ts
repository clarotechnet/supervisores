import { describe, expect, it } from "vitest";
import { rankQQLogins } from "../src/components/quality/reference-qq-login-ranking";

const row = (login: string, affected: number, n: number) => ({
  login,
  name: `Técnico ${login}`,
  monthVal: n > 0 ? affected / n : NaN,
  month: { n },
});

describe("ranking de logins no período", () => {
  it("usa a taxa do período, ordenando de 0% até 100% sem mudar a matriz original", () => {
    const bad = row("Z100", 3, 3);
    const middle = row("Z50", 1, 2);
    const good = row("Z00", 0, 1);
    const input = [bad, middle, good];

    expect(rankQQLogins(input)).toEqual([good, middle, bad]);
    expect(input).toEqual([bad, middle, good]);
  });

  it("ordena o maior volume antes quando os percentuais exibidos são iguais", () => {
    const small = row("Z2", 1, 3);
    const large = row("Z5", 34.3323, 103);
    const equal = row("Z1", 1, 3);
    const next = row("Z4", 2, 3);
    expect(rankQQLogins([small, next, large, equal])).toEqual([large, equal, small, next]);
  });

  it("separa ausência de O.S. ou de login de uma taxa medida de zero", () => {
    const valid = row("Z01", 0, 5);
    expect(
      rankQQLogins([row("Z02", 0, 0), row("(sem login)", 0, 5), row("", 0, 3), valid]),
    ).toEqual([valid]);
    expect(rankQQLogins([])).toEqual([]);
  });

  it("inclui todos os logins elegíveis, sem limite de top 20", () => {
    expect(rankQQLogins(Array.from({ length: 60 }, (_, i) => row(`Z${i}`, i, 60)))).toHaveLength(
      60,
    );
  });
});
