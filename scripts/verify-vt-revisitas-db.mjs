// Contract test. Uses an in-memory PGlite or an empty localhost DB ending in _test.
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { isAbsolute, join } from "node:path";

const pglite = process.argv[2] === "--pglite" ? process.argv[3] : undefined;
if (process.argv[2] === "--pglite" && (!pglite || !isAbsolute(pglite)))
  throw Error("Informe o diretório absoluto de instalação de @electric-sql/pglite.");
const url = process.env.VT_REVISITAS_TEST_URL;
if (!pglite) {
  if (!url) throw Error("Informe VT_REVISITAS_TEST_URL para um PostgreSQL local vazio (_test).");
  const target = new URL(url);
  if (
    !["postgres:", "postgresql:"].includes(target.protocol) ||
    !["127.0.0.1", "localhost", "[::1]"].includes(target.hostname) ||
    target.search ||
    !target.pathname.endsWith("_test")
  )
    throw Error("Banco de testes precisa ser local, sem parâmetros, e terminar em _test.");
}
const quality = readFileSync(
  "supabase/migrations/20261013130908_add_quality_dashboard.sql",
  "utf8",
);
const helpers = quality.slice(
  quality.indexOf("create schema if not exists private;"),
  quality.indexOf("create table public.quality_imports"),
);
const migrationBody = (file) =>
  // Keep migrations and their fixtures in the test's single transaction.
  readFileSync(`supabase/migrations/${file}`, "utf8")
    .replace(/^begin;\r?$/im, "")
    .replace(/^commit;\r?$/im, "");
const migration = migrationBody("20261119181119_add_vt_revisita_periodos.sql");
const attendanceKeyMigration = migrationBody(
  "20261123133200_vt_revisitas_identificar_atendimentos.sql",
);
const paymentExclusionMigration = migrationBody("20261130172145_vt_revisitas_nao_pagamento.sql");
const paymentAdjustmentMigration = migrationBody(
  "20261204132302_vt_revisitas_ajuste_valor_pagamento.sql",
);
const sql = `
begin;
do $$ begin
  if exists (select 1 from information_schema.tables where table_schema='public') then raise exception 'Banco de teste não está vazio'; end if;
end $$;
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
grant usage on schema auth to authenticated;
create table public.profiles (id uuid primary key, status text, role text, full_name text not null);
insert into public.profiles values
 ('00000000-0000-0000-0000-000000000001','active','admin','  Administradora Principal  '),
 ('00000000-0000-0000-0000-000000000002','active','supervisor','Supervisor Teste'),
 ('00000000-0000-0000-0000-000000000003','pending','admin','Pendente Teste'),
 ('00000000-0000-0000-0000-000000000004','active','admin','Segundo Editor');
${helpers}
${migration}

-- Seed a period as it was genuinely written by the old function, before upgrading.
set role authenticated;
select set_config('test.uid','00000000-0000-0000-0000-000000000001',false);
select public.vt_revisita_write('fortaleza','2026-11-01',0,'orders',
  '{"file":"18.xlsx","rows":[{"id":"OS:1","os":"1","wo":"W","contract":"C1","day":"2026-11-18","municipality":"FORTALEZA","technician":"Ana","code":517}]}');
reset role;
${attendanceKeyMigration}

set role authenticated;
select set_config('test.uid','00000000-0000-0000-0000-000000000001',false);
do $$
declare
  ft jsonb := '{"file":"ftz.xlsx","rows":[{"id":"OS:1|WO:W|D:2026-11-18","os":"1","wo":"W","contract":"C1","day":"2026-11-18","municipality":"FORTALEZA","technician":"Ana","code":541},{"id":"OS:2|WO:W|D:2026-11-18","os":"2","wo":"W","contract":"C2","day":"2026-11-18","municipality":"FORTALEZA","technician":"Ana","code":505},{"id":"OS:1|WO:W|D:2026-11-19","os":"1","wo":"W","contract":"C1","day":"2026-11-19","municipality":"FORTALEZA","technician":"Ana","code":0},{"id":"OS:1|WO:W%7C2|D:2026-11-19","os":"1","wo":"W|2","contract":"C1","day":"2026-11-19","municipality":"FORTALEZA","technician":"Ana","code":555}]}';
  ntl text := '{"file":"ntl.xlsx","rows":[{"id":"OS:1","os":"1","wo":"W","contract":"C1","day":"2026-11-18","municipality":"PARNAMIRIM","technician":"Bia","code":400}]}';
  att jsonb := '{"file":"dias.xlsx","rows":[{"id":"LOGIN:Z1","technician":"Ana","login":"Z1","value":10}]}';
  hrs jsonb := '{"file":"hora.xlsx","rows":[{"id":"LOGIN:Z1","technician":"Ana","login":"Z1","value":29700}]}';
  snap jsonb := '{"rules":{"dailyCents":1200},"payments":[{"technician":"Ana","days":10,"entry":29700,"total":12000}]}';
begin
  if not exists (select 1 from public.vt_revisita_periodos where city='fortaleza'
    and orders->0->>'id'='OS:1' and revision=1) then raise exception 'Migração alterou dados antes da importação'; end if;
  begin
    perform public.vt_revisita_write('natal','2026-11-01',0,'orders',ft);
    raise exception 'Aceitou importação de outra cidade';
  exception when invalid_parameter_value then null; end;
  -- Import the later visit without altering the earlier, legacy-keyed record.
  if public.vt_revisita_write('fortaleza','2026-11-01',1,'orders',
    jsonb_set(ft, '{rows}', jsonb_build_array(ft #> '{rows,2}', ft #> '{rows,3}'))) <> 2 then
    raise exception 'Revisão inválida';
  end if;
  if not exists (select 1 from public.vt_revisita_periodos, jsonb_array_elements(orders) r
    where city='fortaleza' and jsonb_array_length(orders)=3
      and r->>'id'='OS:1|WO:W|D:2026-11-18' and (r->>'code')::integer=517) then
    raise exception 'Importação de outro dia alterou a visita anterior';
  end if;
  if public.vt_revisita_write('fortaleza','2026-11-01',2,'orders',ft) <> 3 then raise exception 'Revisão inválida'; end if;
  if public.vt_revisita_write('fortaleza','2026-11-01',3,'orders',ft) <> 4 then raise exception 'Revisão inválida'; end if;
  perform public.vt_revisita_write('natal','2026-11-01',0,'orders',ntl::jsonb);
  if not exists (select 1 from public.vt_revisita_periodos where city='fortaleza'
     and jsonb_array_length(orders)=4
     and (select count(*) from jsonb_array_elements(orders) r where r->>'os'='1')=3
     and (select count(*) from jsonb_array_elements(orders) r
          where r->>'id'='OS:1|WO:W|D:2026-11-18' and (r->>'code')::integer=541)=1
  ) then raise exception 'Atendimento repetido, descartado ou não atualizado'; end if;
  if not exists (select 1 from public.vt_revisita_periodos where city='natal' and jsonb_array_length(orders)=1 and orders->0->>'municipality'='PARNAMIRIM') then raise exception 'Cidades misturadas'; end if;
  begin
    perform public.vt_revisita_write('fortaleza','2026-11-01',3,'days',att);
    raise exception 'Aceitou revisão antiga';
  exception when serialization_failure then null; end;
  begin
    perform public.vt_revisita_write('fortaleza','2026-11-01',4,'close',snap);
    raise exception 'Fechou sem dias e horários';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.vt_revisita_write('fortaleza','2026-11-01',4,'orders',jsonb_set(ft,'{rows,0,id}','"outro-id"'));
    raise exception 'Aceitou identificador incompatível';
  exception when invalid_parameter_value then null; end;
  perform public.vt_revisita_write('fortaleza','2026-11-01',4,'days',att);
  perform public.vt_revisita_write('fortaleza','2026-11-01',5,'entries',hrs);
  perform public.vt_revisita_write('fortaleza','2026-11-01',6,'close',snap);
  if not exists (select 1 from public.vt_revisita_periodos where city='fortaleza' and closed_at is not null and snapshot=snap) then raise exception 'Cópia fechada não gravada'; end if;
  begin
    perform public.vt_revisita_write('fortaleza','2026-11-01',7,'orders',ft);
    raise exception 'Editou período fechado';
  exception when object_not_in_prerequisite_state then null; end;
  perform public.vt_revisita_write('natal','2026-11-01',1,'orders',ntl::jsonb);
end $$;

select set_config('test.uid','00000000-0000-0000-0000-000000000002',false);
do $$ begin
  if (select count(*) from public.vt_revisita_periodos) <> 2 then raise exception 'Supervisor não consegue consultar'; end if;
  begin
    perform public.vt_revisita_write('natal','2026-11-01',2,'days','{}');
    raise exception 'Supervisor conseguiu escrever';
  exception when insufficient_privilege then null; end;
end $$;
select set_config('test.uid','00000000-0000-0000-0000-000000000003',false);
do $$ begin
  if (select count(*) from public.vt_revisita_periodos) <> 0 then raise exception 'Perfil pendente consegue consultar'; end if;
end $$;

reset role;
do $$ begin
  begin
    update public.vt_revisita_periodos set revision=100 where city='fortaleza';
    raise exception 'Trigger deixou alterar o fechamento';
  exception when object_not_in_prerequisite_state then null; end;
  if has_table_privilege('anon','public.vt_revisita_periodos','select') or has_table_privilege('authenticated','public.vt_revisita_periodos','update') then raise exception 'Permissões incorretas'; end if;
  if has_function_privilege('authenticated','private.vt_revisita_order_key(jsonb)','execute') then raise exception 'Exposição da função interna'; end if;
end $$;
select 'OK: atendimento por O.S., WO e dia; legado preservado; reimportação idempotente; acesso e fechamento intactos' as teste;

create table public.quality_technician_directory (login text primary key, city text not null, sector text not null);
insert into public.quality_technician_directory values
  ('ZN1', 'Natal / Parnamirim', 'Visita Técnica'),
  ('ZN2', 'Natal', 'Visita Técnica'),
  ('ZA1', 'Natal', 'Adesão'),
  ('ZF1', 'Fortaleza', 'Visita técnica');
${paymentExclusionMigration}

set role authenticated;
select set_config('test.uid','00000000-0000-0000-0000-000000000002',false);
do $$ begin
  begin
    perform public.vt_revisita_write('natal','2026-11-01',2,'payment-exclusion','{"login":"ZN1","reason":"Férias"}');
    raise exception 'Supervisor conseguiu editar pagamento';
  exception when insufficient_privilege then null; end;
end $$;

select set_config('test.uid','00000000-0000-0000-0000-000000000001',false);
do $$
declare
  edit jsonb := '{"login":" zn1 ","reason":"  Férias  "}';
  no_payment jsonb := '{"technician":"Férias teste","login":"ZN1","days":null,"entry":null,"total":0,"nonPaymentReason":"Férias"}';
  normal_payment jsonb := '{"technician":"Pagamento teste","login":"ZN2","days":1,"entry":29700,"total":1200}';
  snap jsonb := jsonb_build_object('rules', '{}'::jsonb, 'payments', jsonb_build_array(no_payment, normal_payment));
  bad jsonb;
begin
  if not exists (select 1 from public.vt_revisita_periodos where city='fortaleza' and closed_at is not null
      and revision=7 and payment_exclusions='{}'::jsonb and snapshot#>>'{payments,0,total}'='12000') then
    raise exception 'A migração alterou o fechamento antigo';
  end if;
  foreach bad in array array[
    '{"login":"ZN1","reason":" "}'::jsonb,
    '{"login":"ZN1"}'::jsonb,
    '{"login":"ZA1","reason":"Férias"}'::jsonb,
    '{"login":"ZF1","reason":"Férias"}'::jsonb,
    jsonb_build_object('login','ZN1','reason',repeat('a',161))
  ] loop
    begin
      perform public.vt_revisita_write('natal','2026-11-01',2,'payment-exclusion',bad);
      raise exception 'Aceitou motivo ou login incompatível';
    exception when invalid_parameter_value then null; end;
  end loop;

  if public.vt_revisita_write('natal','2026-11-01',2,'payment-exclusion',edit) <> 3 then
    raise exception 'Edição não avançou a revisão';
  end if;
  begin
    perform public.vt_revisita_write('natal','2026-11-01',2,'payment-exclusion',edit);
    raise exception 'Edição aceitou revisão desatualizada';
  exception when serialization_failure then null; end;
  perform public.vt_revisita_write('natal','2026-11-01',3,'payment-exclusion','{"login":"ZN1","reason":null}');
  if not exists (select 1 from public.vt_revisita_periodos where city='natal' and payment_exclusions='{}'::jsonb) then
    raise exception 'Exceção não removida';
  end if;
  perform public.vt_revisita_write('natal','2026-11-01',4,'payment-exclusion',edit);
  perform public.vt_revisita_write('natal','2026-11-01',5,'days',
    '{"file":"dia.xlsx","rows":[{"id":"LOGIN:ZN2","technician":"Pagamento teste","login":"ZN2","value":1}]}');
  perform public.vt_revisita_write('natal','2026-11-01',6,'entries',
    '{"file":"hora.xlsx","rows":[{"id":"LOGIN:ZN2","technician":"Pagamento teste","login":"ZN2","value":29700}]}');
  if not exists (select 1 from public.vt_revisita_periodos where city='natal' and period='2026-11-01'
      and payment_exclusions='{"ZN1":"Férias"}'::jsonb and jsonb_array_length(orders)=1) then
    raise exception 'Registro incorreto ou perdido após importação';
  end if;

  foreach bad in array array[
    jsonb_set(snap, '{payments,0,total}', '1200'),
    jsonb_set(snap, '{payments,0,nonPaymentReason}', '"Outro motivo"'),
    snap #- '{payments,0}',
    jsonb_set(snap, '{payments,2}', no_payment),
    jsonb_set(snap, '{payments,1,days}', 'null')
  ] loop
    begin
      perform public.vt_revisita_write('natal','2026-11-01',7,'close',bad);
      raise exception 'Aceitou fechamento incompleto ou divergente';
    exception when invalid_parameter_value then null; end;
  end loop;
  perform public.vt_revisita_write('natal','2026-11-01',7,'close',snap);
  if not exists (select 1 from public.vt_revisita_periodos where city='natal' and closed_at is not null and snapshot=snap) then
    raise exception 'Cópia fechada sem motivo ou valor incorreto';
  end if;
  begin
    perform public.vt_revisita_write('natal','2026-11-01',8,'payment-exclusion','{"login":"ZN1","reason":null}');
    raise exception 'Alterou exceção de um período fechado';
  exception when object_not_in_prerequisite_state then null; end;
end $$;
reset role;
select 'OK: exceção por competência, VT da cidade, motivo persistido, valor zero e fechamento imutável' as teste;

-- An open period already has a no-payment exception when the audit column is added.
set role authenticated;
select set_config('test.uid','00000000-0000-0000-0000-000000000001',false);
select public.vt_revisita_write('natal','2026-12-01',0,'orders',
  '{"file":"dez.xlsx","rows":[{"id":"OS:2","os":"2","wo":"W","contract":"C2","day":"2026-12-01","municipality":"NATAL","technician":"Pagamento teste","code":517}]}');
select public.vt_revisita_write('natal','2026-12-01',1,'days',
  '{"file":"dia.xlsx","rows":[{"id":"LOGIN:ZN2","technician":"Pagamento teste","login":"ZN2","value":1}]}');
select public.vt_revisita_write('natal','2026-12-01',2,'entries',
  '{"file":"hora.xlsx","rows":[{"id":"LOGIN:ZN2","technician":"Pagamento teste","login":"ZN2","value":29700}]}');
select public.vt_revisita_write('natal','2026-12-01',3,'payment-exclusion','{"login":"ZN1","reason":"Férias"}');
reset role;
${paymentAdjustmentMigration}

set role authenticated;
select set_config('test.uid','00000000-0000-0000-0000-000000000002',false);
do $$ begin
  begin
    perform public.vt_revisita_write('natal','2026-12-01',4,'payment-adjustment','{"login":"ZN2","mode":"amount","cents":1350}');
    raise exception 'Supervisor conseguiu ajustar valor';
  exception when insufficient_privilege then null; end;
end $$;

select set_config('test.uid','00000000-0000-0000-0000-000000000001',false);
do $$
declare
  edit jsonb := '{"login":" zn2 ","mode":"amount","cents":1350,"editedBy":"forged","editorName":"Outro nome"}';
  snap jsonb := '{"rules":{},"payments":[
    {"technician":"Férias teste","login":"ZN1","days":null,"entry":null,"total":0,"nonPaymentReason":"Férias"},
    {"technician":"Pagamento teste","login":"ZN2","days":2,"entry":29700,"total":1350}
  ]}';
  bad jsonb;
begin
  if not exists (select 1 from public.vt_revisita_periodos where city='natal' and period='2026-12-01'
      and revision=4 and payment_exclusions='{"ZN1":"Férias"}'::jsonb and payment_adjustments='{}'::jsonb)
     or not exists (select 1 from public.vt_revisita_periodos where city='natal' and period='2026-11-01'
      and revision=8 and closed_at is not null and snapshot#>>'{payments,0,nonPaymentReason}'='Férias'
      and payment_adjustments='{}'::jsonb) then
    raise exception 'A migração alterou uma exclusão ou um fechamento anterior';
  end if;

  foreach bad in array array[
    edit - 'cents',
    jsonb_set(edit, '{cents}', '"1350"'),
    jsonb_set(edit, '{cents}', '0'),
    jsonb_set(edit, '{cents}', '-1'),
    jsonb_set(edit, '{cents}', '12.5'),
    jsonb_set(edit, '{cents}', '10000001'),
    jsonb_set(edit, '{login}', '"ZA1"'),
    jsonb_set(edit, '{login}', '"ZF1"'),
    '{"login":"ZN2","mode":"excluded"}'::jsonb
  ] loop
    begin
      perform public.vt_revisita_write('natal','2026-12-01',4,'payment-adjustment',bad);
      raise exception 'Aceitou ajuste inválido: %', bad;
    exception when invalid_parameter_value then null; end;
  end loop;
  if public.vt_revisita_write('natal','2026-12-01',4,'payment-adjustment',edit) <> 5 then
    raise exception 'Ajuste não avançou a revisão';
  end if;
  if not exists (select 1 from public.vt_revisita_periodos where city='natal' and period='2026-12-01'
      and payment_adjustments->'ZN2' @> '{"mode":"amount","cents":1350,"editedBy":"00000000-0000-0000-0000-000000000001","editorName":"Administradora Principal"}'
      and jsonb_typeof(payment_adjustments#>'{ZN2,editedAt}')='string') then
    raise exception 'Valor ou identidade do perfil não foi persistido corretamente';
  end if;
  if public.vt_revisita_write('natal','2026-12-01',5,'payment-exclusion','{"login":"ZN2","reason":null}') <> 5 then
    raise exception 'A remoção antiga alterou um valor manual não excluído';
  end if;
  begin
    perform public.vt_revisita_write('natal','2026-12-01',4,'payment-adjustment',edit);
    raise exception 'Aceitou ajuste de revisão antiga';
  exception when serialization_failure then null; end;

  perform set_config('test.uid','00000000-0000-0000-0000-000000000004',false);
  perform public.vt_revisita_write('natal','2026-12-01',5,'payment-adjustment','{"login":"ZN2","mode":"automatic"}');
  if not exists (select 1 from public.vt_revisita_periodos where city='natal' and period='2026-12-01'
      and payment_adjustments->'ZN2' @> '{"mode":"automatic","editorName":"Segundo Editor"}'
      and not (payment_adjustments->'ZN2' ? 'cents')) then
    raise exception 'O retorno ao cálculo normal não removeu o valor ou não registrou o editor';
  end if;
  perform public.vt_revisita_write('natal','2026-12-01',6,'payment-adjustment','{"login":"ZN2","mode":"excluded","reason":"Treinamento"}');
  if not exists (select 1 from public.vt_revisita_periodos where city='natal' and period='2026-12-01'
      and payment_exclusions->>'ZN2'='Treinamento'
      and payment_adjustments->'ZN2' @> '{"mode":"excluded","editorName":"Segundo Editor"}') then
    raise exception 'Motivo ou editor da nova exclusão não ficou salvo';
  end if;
  perform public.vt_revisita_write('natal','2026-12-01',7,'payment-adjustment',edit);
  perform public.vt_revisita_write('natal','2026-12-01',8,'days',
    '{"file":"novos-dias.xlsx","rows":[{"id":"LOGIN:ZN2","technician":"Pagamento teste","login":"ZN2","value":2}]}');
  if not exists (select 1 from public.vt_revisita_periodos where city='natal' and period='2026-12-01'
      and payment_exclusions='{"ZN1":"Férias"}'::jsonb and payment_adjustments#>>'{ZN2,cents}'='1350'
      and days#>>'{0,value}'='2') or exists (
        select 1 from public.vt_revisita_periodos where (city,period) <> ('natal',date '2026-12-01')
          and payment_adjustments <> '{}'::jsonb
      ) then
    raise exception 'O ajuste se perdeu na importação, manteve uma exclusão antiga ou alterou outro período';
  end if;
  foreach bad in array array[
    snap #- '{payments,1}',
    jsonb_set(snap, '{payments,1,total}', '2400'),
    jsonb_set(snap, '{payments,1,entry}', 'null'),
    jsonb_set(snap, '{payments,2}', snap#>'{payments,1}')
  ] loop
    begin
      perform public.vt_revisita_write('natal','2026-12-01',9,'close',bad);
      raise exception 'Aceitou fechamento com ajuste ausente, duplicado, pendente ou divergente';
    exception when invalid_parameter_value then null; end;
  end loop;
  perform public.vt_revisita_write('natal','2026-12-01',9,'close',snap);
  if not exists (select 1 from public.vt_revisita_periodos where city='natal' and period='2026-12-01'
      and closed_at is not null and snapshot=snap
      and payment_adjustments#>>'{ZN2,editorName}'='Segundo Editor') then
    raise exception 'O fechamento não congelou os valores ou perdeu o editor do painel';
  end if;
  begin
    perform public.vt_revisita_write('natal','2026-12-01',10,'payment-adjustment','{"login":"ZN2","mode":"automatic"}');
    raise exception 'Ajustou pagamento fechado';
  exception when object_not_in_prerequisite_state then null; end;
end $$;
reset role;
select 'OK: ajuste por login, autor do perfil autenticado, exclusão separada, valor congelado e escopo preservado' as teste;
rollback;
`;

if (pglite) {
  const { PGlite } = createRequire(join(pglite, "package.json"))("@electric-sql/pglite");
  const db = new PGlite();
  try {
    const results = await db.exec(sql);
    for (const { rows } of results) if (rows[0]?.teste) console.log(rows[0].teste);
  } finally {
    await db.close();
  }
} else {
  const run = spawnSync("psql", [url, "-X", "--no-password", "-v", "ON_ERROR_STOP=1"], {
    input: sql,
    encoding: "utf8",
    env: { ...process.env, PGCLIENTENCODING: "UTF8" },
  });
  if (run.error) throw run.error;
  if (run.status !== 0) throw Error(run.stderr || run.stdout);
  console.log(run.stdout);
}
