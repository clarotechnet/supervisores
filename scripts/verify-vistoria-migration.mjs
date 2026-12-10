// Ephemeral PostgreSQL verification. Pass a local PGlite installation directory.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { isAbsolute, join } from "node:path";

const root = process.argv[2];
if (!root || !isAbsolute(root)) throw Error("Provide an absolute local PGlite installation path.");
const { PGlite } = createRequire(join(root, "package.json"))("@electric-sql/pglite");
const db = new PGlite();
const admin = "00000000-0000-0000-0000-000000000001";
const supervisor = "00000000-0000-0000-0000-000000000002";
const controller = "00000000-0000-0000-0000-000000000003";
const input = {
  work_day: "2026-12-08",
  contract: "QA-1",
  installer: "Técnico QA",
  service: "Instalação",
  close_code: 110,
  close_reason: "Motivo QA",
  supervisor: "Gestão QA",
};

try {
  await db.exec(`create role anon; create role authenticated;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to authenticated;
    create table public.profiles(id uuid primary key, role text, status text);
    insert into public.profiles values ('${admin}','admin','active'),
      ('${supervisor}','supervisor','active'),('${controller}','controller','active');`);
  const quality = await readFile(
    new URL("../supabase/migrations/20261013130908_add_quality_dashboard.sql", import.meta.url),
    "utf8",
  );
  await db.exec(
    quality.slice(
      quality.indexOf("create schema"),
      quality.indexOf("create table public.quality_imports"),
    ),
  );
  await db.exec(
    await readFile(
      new URL(
        "../supabase/migrations/20261209144748_add_vistoria_supervisores.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );

  const session = async (user) => {
    await db.exec("reset role; set role authenticated");
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
  };
  const upload = (rows, city = "FORTALEZA") =>
    db.query("select public.import_vistoria_supervisores($1, $2::jsonb) as updated", [
      city,
      JSON.stringify(rows),
    ]);
  const stored = () =>
    db.query("select * from public.vistoria_supervisores order by city, work_day, contract");
  await session(admin);
  assert.equal((await upload([input])).rows[0].updated, 1);
  const before = (await stored()).rows[0].updated_at;
  assert.equal((await upload([input])).rows[0].updated, 0);
  assert.deepEqual((await stored()).rows[0].updated_at, before);
  assert.equal(
    (await upload([{ ...input, close_reason: "Corrigido", supervisor: "" }])).rows[0].updated,
    1,
  );
  assert.equal((await stored()).rows[0].close_reason, "Corrigido");
  assert.equal((await stored()).rows[0].supervisor, "Gestão QA");
  assert.equal((await upload([{ ...input, work_day: "2026-12-09" }])).rows[0].updated, 1);
  assert.equal((await upload([input], "NATAL/PARNAMIRIM")).rows[0].updated, 1);
  await assert.rejects(
    upload([
      { ...input, contract: "QA-2" },
      { ...input, contract: "QA-3", close_code: 505 },
    ]),
  );
  assert.equal(
    (await stored()).rows.length,
    3,
    "A falsified batch is rejected without a partial import",
  );

  await session(supervisor);
  assert.equal((await stored()).rows.length, 3);
  await assert.rejects(upload([input]), /Somente administradores/);
  await assert.rejects(db.query("delete from public.vistoria_supervisores"), /permission denied/);
  await session(controller);
  assert.equal((await stored()).rows.length, 0);
  await db.exec("reset role; set role anon");
  await assert.rejects(stored(), /permission denied/);
  await assert.rejects(upload([input]), /permission denied/);

  await db.exec("reset role");
  const beforeMigration = (await stored()).rows;
  await db.exec(
    await readFile(
      new URL(
        "../supabase/migrations/20261210140239_vistoria_supervisor_manual.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  assert.deepEqual(
    (await stored()).rows.map(({ supervisor_manual, ...row }) => {
      assert.equal(supervisor_manual, null);
      return row;
    }),
    beforeMigration,
  );
  const assign = (name, rows) =>
    db.query("select public.set_vistoria_supervisor($1, $2::jsonb) as updated", [
      name,
      JSON.stringify(rows),
    ]);
  await session(admin);
  const pending = { ...input, contract: "QA-MANUAL", supervisor: "" };
  await upload([pending, { ...pending, work_day: "2026-12-09" }]);
  await upload([pending], "NATAL/PARNAMIRIM");
  const targets = (await stored()).rows.filter(
    (row) => row.city === "FORTALEZA" && row.contract === pending.contract,
  );
  assert.equal((await assign("  Gestor   Local  ", targets)).rows[0].updated, 2);
  const manualRows = () =>
    stored().then(({ rows }) => rows.filter((row) => row.contract === pending.contract));
  assert.deepEqual(
    (await manualRows()).map(({ supervisor_manual }) => supervisor_manual),
    ["Gestor Local", "Gestor Local", null],
  );
  assert.equal((await upload([pending])).rows[0].updated, 0);
  await upload([{ ...pending, close_reason: "Reimportado", supervisor: "Supervisor do arquivo" }]);
  const afterImport = (await manualRows())[0];
  assert.equal(afterImport.supervisor_manual, "Gestor Local");
  assert.equal(afterImport.supervisor, "Supervisor do arquivo");
  assert.equal(afterImport.close_reason, "Reimportado");

  const otherCity = (await manualRows())[2];
  await assert.rejects(assign("Não deve salvar", [targets[0], otherCity]), /Atualize o painel/);
  assert.equal((await manualRows())[2].supervisor_manual, null, "Stale edit rolls back the batch");
  await assert.rejects(
    assign("Não deve salvar", [{ ...afterImport, supervisor_manual: null }]),
    /Atualize o painel/,
  );
  await session(supervisor);
  await assert.rejects(assign("Sem permissão", [afterImport]), /Somente administradores/);
  assert.equal((await manualRows())[0].supervisor_manual, "Gestor Local");
  await db.exec("reset role; set role anon");
  await assert.rejects(assign("Sem sessão", [afterImport]), /permission denied/);
  await session(admin);
  assert.equal((await assign(null, [afterImport])).rows[0].updated, 1);
  assert.equal((await manualRows())[0].supervisor_manual, null);
  assert.equal((await manualRows())[0].supervisor, "Supervisor do arquivo");
  await assert.rejects(
    assign("Não deve sobrescrever", [(await manualRows())[0]]),
    /Atualize o painel/,
  );
  console.log(
    "Vistoria: import, manual links, re-import persistence, atomic conflicts and RLS verified locally.",
  );
} finally {
  await db.close();
}
