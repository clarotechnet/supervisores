// Teste isolado: node scripts/verify-quark-deviations-migration.mjs <pasta do PGlite>
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { isAbsolute, join } from "node:path";

const root = process.argv[2];
if (!root || !isAbsolute(root)) throw Error("Informe o diretório local absoluto do PGlite.");
const { PGlite } = createRequire(join(root, "package.json"))("@electric-sql/pglite");
const db = new PGlite();
const admin = "00000000-0000-0000-0000-000000000001";
const supervisor = "00000000-0000-0000-0000-000000000002";
const other = "00000000-0000-0000-0000-000000000003";
const disabled = "00000000-0000-0000-0000-000000000004";

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    grant usage on schema auth to authenticated;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
    $$;
    create table public.profiles(id uuid primary key, role text, status text);
    insert into public.profiles values ('${admin}','admin','active'),
      ('${supervisor}','supervisor','active'), ('${other}','controller','active'),
      ('${disabled}','admin','blocked');
  `);
  const gateSql = await readFile(
    new URL(
      "../supabase/migrations/20260928111500_allow_supervisors_full_quark.sql",
      import.meta.url,
    ),
    "utf8",
  );
  await db.exec(gateSql.slice(0, gateSql.indexOf("drop policy")));
  await db.exec(`
    create table public.quark_punches (
      unit_id bigint, collaborator_id text, work_date date, punch_time time, is_active boolean
    );
    create index quark_punches_person_date_idx on public.quark_punches(unit_id, collaborator_id, work_date desc);
    alter table public.quark_punches enable row level security;
    grant select on public.quark_punches to authenticated;
    create policy "Quark access" on public.quark_punches for select to authenticated
      using ((select public.can_manage_quark((select auth.uid()))));
    insert into public.quark_punches values
      (1, '10', '2026-12-08', '07:46:00', true),
      (1, '10', '2026-12-08', '07:46:35', true),
      (1, '10', '2026-12-08', '12:20:06', true),
      (1, '10', '2026-12-08', '17:01:58', true),
      (1, '10', '2026-12-08', '23:59:00', false),
      (1, '10', '2026-12-08', '24:00:00', true),
      (1, '10', '2026-12-08', null, true),
      (1, '10', '2026-12-09', '07:40:00', true),
      (2, '10', '2026-12-08', '06:00:00', true);
  `);
  await db.exec(
    await readFile(
      new URL("../supabase/migrations/20261210151510_quark_toa_desvios.sql", import.meta.url),
      "utf8",
    ),
  );
  const session = async (user) => {
    await db.exec("reset role; set role authenticated");
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
  };
  const toa = {
    resource_key: "R:1",
    technician_name: "Técnico QA",
    login: "Z000001",
    work_date: "2026-12-08",
    first_minute: 608,
    last_minute: 964,
  };
  const target = { unit_id: 1, collaborator_id: "10", work_date: toa.work_date };
  const upload = async (bucket, rows) =>
    (
      await db.query("select public.import_quark_toa_windows($1,$2::jsonb) as n", [
        bucket,
        JSON.stringify(rows),
      ])
    ).rows[0].n;
  const stored = async () =>
    (
      await db.query(
        "select * from public.quark_toa_windows order by work_date,bucket,resource_key",
      )
    ).rows;
  const windows = async (targets) =>
    (
      await db.query(
        "select * from public.get_quark_deviation_punch_windows($1::jsonb) order by work_date",
        [JSON.stringify(targets)],
      )
    ).rows;

  await session(admin);
  assert.equal(await upload(" qa-bucket ", [toa]), 1);
  const snapshot = await stored();
  assert.equal(await upload("QA-BUCKET", [toa]), 0);
  assert.deepEqual(await stored(), snapshot);
  assert.equal(await upload("QA-BUCKET", [{ ...toa, last_minute: 970 }]), 1);
  assert.equal((await stored())[0].last_minute, 970);
  assert.equal(await upload("QA-OUTRO", [toa]), 1);
  assert.equal(
    await upload("QA-BUCKET", [
      { ...toa, work_date: "2026-12-09", first_minute: null, last_minute: null },
    ]),
    1,
  );
  await assert.rejects(
    upload("QA-BUCKET", [
      { ...toa, resource_key: "R:2" },
      { ...toa, resource_key: "R:3", first_minute: null },
    ]),
    { code: "23514" },
  );
  assert.equal((await stored()).length, 3, "Invalid batch cannot save a partial import.");
  const [day, next] = await windows([target, target, { ...target, work_date: "2026-12-09" }]);
  assert.deepEqual(
    [day.first_minute, day.last_minute, day.distinct_marks, next.distinct_marks],
    [466, 1021, 3, 1],
    "Uses distinct active minutes for the exact person, unit and day.",
  );
  assert.equal(await upload("QA-BUCKET", [{ ...toa, first_minute: null, last_minute: null }]), 1);
  assert.equal((await stored())[0].first_minute, null, "A corrected day can become ineligible.");

  await session(supervisor);
  assert.equal((await stored()).length, 3);
  assert.equal(await upload("QA-BUCKET", [toa]), 1);
  assert.equal((await windows([target])).length, 1);
  await assert.rejects(db.exec("delete from public.quark_toa_windows"), { code: "42501" });
  for (const id of [other, disabled]) {
    await session(id);
    assert.deepEqual(await stored(), []);
    await assert.rejects(upload("QA-BUCKET", [toa]), { code: "42501" });
    await assert.rejects(windows([target]), { code: "42501" });
  }
  await db.exec("reset role; set role anon");
  await assert.rejects(stored(), { code: "42501" });
  await assert.rejects(upload("QA-BUCKET", [toa]), { code: "42501" });
  console.log("Quark Desvios: migração, permissões, reimportação e comparação de batidas OK.");
} finally {
  await db.close();
}
