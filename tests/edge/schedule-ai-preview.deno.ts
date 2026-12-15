import { mock } from "./supabase-mock.ts";
type Handler = (req: Request) => Response | Promise<Response>;
let handler: Handler;
const serve = Deno.serve;
try {
  Deno.serve = ((callback: Handler) => {
    handler = callback;
    return {};
  }) as unknown as typeof Deno.serve;
  await import("../../supabase/functions/schedule-ai/index.ts");
} finally {
  Deno.serve = serve;
}
function assert(ok: unknown, label: string): asserts ok {
  if (!ok) throw Error(label);
}
const dates = Array.from({ length: 7 }, (_, i) => "2027-02-" + String(i + 7).padStart(2, "0"));
const payload = {
  dates,
  codes: ["M. 1", "Folga"],
  people: [0, 1].map((i) => ({
    name: "PRIVATE PERSON " + i,
    login: "SECRET LOGIN " + i,
    jobTitle: "PRIVATE ROLE",
    assignments: Object.fromEntries(dates.map((d, index) => [d, index === 0 ? "Folga" : "M. 1"])),
  })),
};
const input = () => ({
  city: "recife",
  sector: "desconexao",
  month: "2027-02",
  planned: structuredClone(payload),
  current: structuredClone(payload),
  rule: { sundayDutyCount: 0, holidayDutyCount: 0 },
});
async function run(
  body: unknown,
  options: { role?: string; active?: boolean; authenticated?: boolean; ai?: boolean } = {},
) {
  mock.role = options.role || "admin";
  mock.status = options.active === false ? "inactive" : "active";
  mock.authenticated = options.authenticated !== false;
  mock.mutationCalls = [];
  mock.rpcCalls = [];
  mock.queryCalls = [];
  const names = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "GROQ_API_KEY"];
  const previous = names.map((n) => Deno.env.get(n));
  const originalFetch = globalThis.fetch;
  const calls: string[] = [];
  names.slice(0, 2).forEach((n) => Deno.env.set(n, "fixture"));
  if (options.ai) Deno.env.set("GROQ_API_KEY", "fixture");
  else Deno.env.delete("GROQ_API_KEY");
  globalThis.fetch = ((_url: unknown, args?: RequestInit) => {
    const text = String(args?.body || "");
    calls.push(text);
    return Promise.resolve(
      Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                summary: "Revisar folgas",
                suggestions: [
                  {
                    issueId: "weekly:2027-02-07:C1",
                    explanation: "Confira o descanso.",
                    candidateKeys: ["INVENTED"],
                    caution: "",
                  },
                ],
              }),
            },
          },
        ],
      }),
    );
  }) as typeof fetch;
  try {
    const response = await handler!(
      new Request("https://example.invalid", {
        method: "POST",
        headers: { Authorization: "Bearer fixture", "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
    return { response, data: await response.json(), calls };
  } finally {
    globalThis.fetch = originalFetch;
    names.forEach((n, i) =>
      previous[i] === undefined ? Deno.env.delete(n) : Deno.env.set(n, previous[i]!),
    );
  }
}
Deno.test(
  "Natal Adesão applies the scoped 3-person quota to an older preview without writes",
  async () => {
    const preview = input();
    preview.city = "natal";
    preview.sector = "adesao-servico";
    preview.rule = { sundayDutyCount: 5, holidayDutyCount: 5 };
    const people = Array.from({ length: 5 }, (_, index) => ({
      name: "PERSON " + index,
      login: "Z" + index,
      jobTitle: "TECNICO",
      fixedRest: "Terça",
      assignments: Object.fromEntries(
        dates.map((day, i) => [day, [2, 4].includes(i) ? "Folga" : "M. 1"]),
      ),
    }));
    preview.planned.people = people;
    preview.current.people = people.map((person, index) => ({
      ...person,
      assignments: { ...person.assignments, [dates[0]!]: index < 3 ? "M. 1" : "Folga" },
    }));
    const result = await run({ preview });
    assert(result.response.status === 200, "preview rejected");
    assert(
      !result.data.analysis.issues.some(
        (issue: { id: string }) => issue.id === "coverage:" + dates[0],
      ),
      "old 5-person quota survived",
    );
    assert(mock.mutationCalls.length === 0 && mock.rpcCalls.length === 0, "analysis wrote data");
  },
);
Deno.test("unsaved preview is analyzed without database or Sheets writes", async () => {
  const result = await run({ preview: input() });
  assert(
    result.response.status === 200 && result.data.source === "preview",
    "preview not accepted",
  );
  assert(
    result.data.analysis.issues.some((i: { kind: string }) => i.kind === "weekly"),
    "current preview not analyzed",
  );
  assert(
    result.data.writeActions === 0 && mock.rpcCalls.length === 0 && mock.mutationCalls.length === 0,
    "write attempted",
  );
  assert(
    mock.queryCalls.every((c) => c.table === "profiles"),
    "saved draft required",
  );
});
Deno.test("Fortaleza Instalação reviews the last Sunday as 6 and reports an assigned login label", async () => {
  const preview = input();
  preview.city = "fortaleza";
  preview.sector = "instalacao";
  preview.rule = { sundayDutyCount: 2, holidayDutyCount: 2 };
  const lastWeek = ["2027-02-28", ...Array.from({ length: 6 }, (_, i) => `2027-03-0${i + 1}`)];
  const people = preview.current.people.map((p, i) => ({
    ...p,
    login: i === 0 ? "Z12345" : "SUP.VT",
    assignments: Object.fromEntries(lastWeek.map((d, index) => [d, [1, 3].includes(index) ? "Folga" : "M. 1"])),
  }));
  preview.planned = preview.current = { dates: lastWeek, codes: preview.current.codes, people };
  const result = await run({ preview });
  assert(result.response.status === 200, "preview rejected");
  const issues = result.data.analysis.issues as { id: string; detail: string; affected: string[] }[];
  assert(issues.some((i) => i.id === "coverage:2027-02-28" && i.detail.includes("6")), "last Sunday quota ignored");
  assert(issues.some((i) => i.id === "role:2027-02-28:login" && i.affected.length === 1 && i.affected[0] === people[1]!.name), "non-login label not rejected");
  assert(mock.mutationCalls.length === 0 && mock.rpcCalls.length === 0, "analysis wrote data");
});
Deno.test(
  "saved operational AI analysis respects inherited dates from the approved revision snapshot",
  async () => {
    mock.rowsByTable = {
      schedule_operational_sheets: {
        id: "fixture",
        draft_id: "v4",
        city: "recife",
        sector: "desconexao",
        schedule_month: "2027-02-01",
        planned_payload: payload,
        current_payload: payload,
      },
      schedule_generation_drafts: {
        policy_snapshot: {
          rule: { sundayDutyCount: 0 },
          inheritedAssignments: payload.people.map((p) => ({
            name: p.name,
            assignments: { "2027-02-08": "M. 1" },
          })),
        },
      },
    };
    try {
      const result = await run({ sheetId: "10000000-0000-0000-0000-000000000001" });
      assert(
        result.response.status === 200 && result.data.source === "operational",
        "saved analysis failed",
      );
      assert(result.data.analysis.issues.length > 0, "fixture lacks pending weekly rest");
      assert(
        result.data.analysis.issues.every((i: { restOptions?: Array<{ date: string }> }) =>
          (i.restOptions || []).every((o) => o.date !== "2027-02-08"),
        ),
        "AI offered inherited compensation",
      );
      assert(
        mock.mutationCalls.length === 0 && mock.rpcCalls.length === 0,
        "analysis mutated data",
      );
    } finally {
      mock.rowsByTable = {};
    }
  },
);
Deno.test("preview updates are analyzed using current cells rather than saved data", async () => {
  const preview = structuredClone(input());
  for (const person of preview.current.people) person.assignments["2027-02-09"] = "Folga";
  const result = await run({ preview });
  assert(
    !result.data.analysis.issues.some((i: { kind: string }) => i.kind === "weekly"),
    "stale weekly issue",
  );
});
Deno.test("preview scope keeps Control restricted to active administrators", async () => {
  const preview = input();
  preview.city = "natal";
  preview.sector = "controle-operacional";
  const supervisor = await run({ preview }, { role: "supervisor" });
  assert(
    supervisor.response.status === 403 && supervisor.calls.length === 0,
    "supervisor bypassed Control",
  );
  assert(
    (await run({ preview }, { active: false })).response.status === 403,
    "inactive user allowed",
  );
  assert(
    (await run({ preview }, { authenticated: false })).response.status === 401,
    "anonymous user allowed",
  );
});
Deno.test(
  "malformed or mixed preview requests are rejected without consulting provider",
  async () => {
    const bad = input();
    bad.current = { ...payload, dates: Array(46).fill("2027-02-07") };
    assert(
      (await run({ preview: bad }, { ai: true })).response.status === 400,
      "oversized input accepted",
    );
    assert(
      (await run({ preview: input(), draftId: "10000000-0000-0000-0000-000000000001" })).response
        .status === 400,
      "mixed target accepted",
    );
  },
);
Deno.test("AI receives pseudonymous metrics without names logins roles or cell codes", async () => {
  const result = await run({ preview: input() }, { ai: true });
  assert(
    result.response.status === 200 && result.data.mode === "ai" && result.calls.length === 1,
    "provider not called",
  );
  const text = result.calls[0]!;
  for (const value of ["PRIVATE PERSON", "SECRET LOGIN", "PRIVATE ROLE", "M. 1"])
    assert(!text.includes(value), "private input leaked: " + value);
  assert(
    result.data.explanations.every(
      (i: { candidateKeys: string[] }) => !i.candidateKeys.includes("INVENTED"),
    ),
    "invented candidate accepted",
  );
  assert(mock.mutationCalls.length === 0 && mock.rpcCalls.length === 0, "AI wrote schedule");
});

Deno.test(
  "preview suggests COP duty with compensation at zero coverage and keeps provider data anonymous",
  async () => {
    const preview = input();
    preview.city = "natal";
    preview.sector = "controle-operacional";
    const configured = {
      sundayDutyCount: 3,
      holidayDutyCount: 3,
      dutyCode: "PLANTÃO",
      minimumSupervisorDuty: 1,
      minimumAdesaoControllerDuty: 1,
      allowRestCompensation: true,
      minimumIntermediateDuties: 0,
      fixedOffByName: { "PRIVATE PERSON 0": 3, "PRIVATE PERSON 1": 2 },
      excludedFromDuty: ["PRIVATE PERSON 1"],
    };
    Object.assign(preview.rule, configured);
    preview.current.people.forEach((p, i) => {
      p.jobTitle = "SUPERVISOR COP";
      p.assignments[i === 0 ? "2027-02-10" : "2027-02-09"] = "Folga";
    });
    preview.planned = structuredClone(preview.current);
    const result = await run({ preview }, { ai: true });
    assert(result.response.status === 200, "compensated preview rejected");
    const issue = result.data.analysis.issues.find(
      (i: { id: string }) => i.id === "role:2027-02-07:supervisor",
    );
    assert(issue?.candidates[0]?.name === "PRIVATE PERSON 0", "COP not suggested");
    assert(issue.candidates[0].compensation?.date === "2027-02-08", "compensation lost");
    assert(
      result.data.analysis.issues.some((i: { id: string }) => i.id === "role:2027-02-07:adesao"),
      "missing role at zero coverage hidden",
    );
    assert(
      result.data.writeActions === 0 &&
        mock.rpcCalls.length === 0 &&
        mock.mutationCalls.length === 0,
      "preview analysis attempted writes",
    );
    const provider = result.calls.join(" ");
    assert(
      provider.includes("needsCompensation") && provider.includes("2027-02-08"),
      "provider not told compensation is required",
    );
    assert(
      !provider.includes("PRIVATE PERSON") && !provider.includes("SECRET LOGIN"),
      "private data sent to provider",
    );
  },
);
Deno.test("invalid compensation context is rejected before contacting provider", async () => {
  for (const extra of [{ allowRestCompensation: "yes" }, { fixedOffByName: { A: 0 } }]) {
    const preview = input();
    Object.assign(preview.rule, extra);
    const result = await run({ preview }, { ai: true });
    assert(result.response.status === 400 && result.calls.length === 0, "invalid context accepted");
  }
});
