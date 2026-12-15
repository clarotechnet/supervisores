// Contract test with synthetic users and an empty local database. Rolls back.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const pglite = process.argv[2] === "--pglite" && process.argv[3];
const url = process.env.SCHEDULE_FRONT_TEST_URL;
if (!pglite) {
  if (!url) throw Error("Informe SCHEDULE_FRONT_TEST_URL para um PostgreSQL local vazio (_test).");
  const target = new URL(url);
  if (
    !["postgres:", "postgresql:"].includes(target.protocol) ||
    !["127.0.0.1", "localhost", "[::1]"].includes(target.hostname) ||
    target.search ||
    !target.pathname.endsWith("_test")
  )
    throw Error("Banco de teste precisa ser local, sem parâmetros, e terminar em _test.");
}

const migration = (name) => readFileSync("supabase/migrations/" + name, "utf8");
const uploads = migration("20260922124401_create_schedule_uploads.sql");
const authz = migration(
  "20260922141345_restrict_schedule_mutations_to_managers_and_supervisors.sql",
);
const scope = migration("20261028170001_control_schedule_access.sql");
const drafts = migration("20261027202647_schedule_rules_and_drafts.sql");
const archive = migration("20261028141000_schedule_draft_archive.sql");
const custom = migration("20261201193329_schedule_custom_front_links.sql")
  .replace(/^begin;\r?$/im, "")
  .replace(/^commit;\r?$/im, "");
const stockPublish = migration("20261215130321_schedule_estoque_publish.sql")
  .replace(/^begin;\r?$/im, "")
  .replace(/^commit;\r?$/im, "");
const sql = `
begin;
do $$ begin
  if exists (select 1 from information_schema.tables where table_schema = 'public') then
    raise exception 'Banco de teste não está vazio';
  end if;
end $$;
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('test.uid', true), '')::uuid;
$$;
grant usage on schema auth to authenticated;
create type public.app_role as enum ('admin','supervisor','controller');
create table public.profiles (id uuid primary key, status text, role public.app_role);
insert into public.profiles values
  ('00000000-0000-0000-0000-000000000001','active','admin'),
  ('00000000-0000-0000-0000-000000000002','active','supervisor'),
  ('00000000-0000-0000-0000-000000000003','active','controller'),
  ('00000000-0000-0000-0000-000000000004','pending','admin');
create function public.is_admin(p_actor uuid) returns boolean language sql stable security definer
set search_path = '' as $$
  select exists(select 1 from public.profiles where id = p_actor and status = 'active' and role = 'admin');
$$;
create function public.set_updated_at() returns trigger language plpgsql as $$
begin new.updated_at=clock_timestamp(); return new; end
$$;
create table public.schedule_control_access (user_id uuid, city text, status text);
grant select on public.schedule_control_access to service_role, authenticated;
${uploads.slice(uploads.indexOf("create table public.schedule_uploads"), uploads.indexOf("create index schedule_uploads_month_idx"))}
${authz.slice(0, authz.indexOf("-- Somente gestor"))}
${authz.slice(authz.indexOf("create or replace function public.can_manage_schedules"), authz.indexOf('drop policy if exists "schedule_uploads_insert_authorized"'))}
${scope.slice(scope.indexOf("create function public.schedule_can_read_scope"), scope.indexOf("-- RESTRICTIVE"))}
grant select, insert, update on public.schedule_uploads to service_role;
insert into public.schedule_uploads(city,sector,schedule_month,source_file,source_sheet,payload)
values ('natal','adesao-servico','2026-11-01','Google Sheets','Legado','{"dates":[],"people":[]}');
${custom}
${drafts}
${archive}
${stockPublish}

set role authenticated;
select set_config('test.uid','00000000-0000-0000-0000-000000000003',false);
do $$ begin
  if (select count(*) from public.schedule_custom_front_links where sector = 'estoque') <> 3 then
    raise exception 'Controlador não recebe as três abas registradas';
  end if;
  begin
    update public.schedule_custom_front_links set sheet_id = 99;
    raise exception 'Usuário autenticado pode alterar o catálogo diretamente';
  exception when insufficient_privilege then null; end;
end $$;
select set_config('test.uid','00000000-0000-0000-0000-000000000004',false);
do $$ begin
  if exists (select 1 from public.schedule_custom_fronts)
     or exists (select 1 from public.schedule_custom_front_links) then
    raise exception 'Perfil pendente consegue ler fontes';
  end if;
end $$;
reset role;
do $$ begin
  if has_table_privilege('anon', 'public.schedule_custom_front_links', 'select')
    or has_function_privilege('authenticated',
      'public.schedule_link_custom_front(uuid,text,text,text,date,text,integer,timestamptz)','execute')
    or has_function_privilege('authenticated',
      'public.schedule_apply_custom_front_sync(uuid,text,text,date,timestamptz,text,integer,integer,jsonb)','execute')
  then raise exception 'Privilégios de RPC ou tabela incorretos'; end if;
  if (select count(*) from public.schedule_uploads) <> 1 then raise exception 'A migração importou escalas'; end if;
end $$;

set role service_role;
do $$
declare
  admin_id uuid := '00000000-0000-0000-0000-000000000001';
  supervisor_id uuid := '00000000-0000-0000-0000-000000000002';
  controller_id uuid := '00000000-0000-0000-0000-000000000003';
  first_revision timestamptz;
  current_revision timestamptz;
  workbook text := 'ID_SINTETICO_ESCALAS_RN';
  roster jsonb := '{"dates":["2027-01-01"],"people":[{"name":"Pessoa teste","jobTitle":"","assignments":{"2027-01-01":"Folga"}}],"codes":["Folga"]}';
begin
  begin
    perform public.schedule_link_custom_front(supervisor_id,'apoio','Apoio','natal','2027-01-01',workbook,91,null);
    raise exception 'Supervisor conseguiu cadastrar frente';
  exception when insufficient_privilege then null; end;

  perform public.schedule_link_custom_front(admin_id,'apoio','Apoio','natal','2027-01-01',workbook,91,null);
  select updated_at into strict first_revision from public.schedule_custom_front_links
  where sector = 'apoio' and city = 'natal' and schedule_month = '2027-01-01';
  begin
    perform public.schedule_link_custom_front(admin_id,'apoio','Apoio','mossoro','2027-01-01',workbook,91,null);
    raise exception 'Vinculou a mesma aba em duas cidades';
  exception when unique_violation then null; end;
  begin
    perform public.schedule_link_custom_front(admin_id,'apoio','Apoio','natal','2027-01-01',workbook,92,null);
    raise exception 'Trocou fonte sem validar revisão';
  exception when serialization_failure then null; end;
  perform public.schedule_link_custom_front(admin_id,'apoio','Apoio','natal','2027-01-01',workbook,92,first_revision);
  select updated_at into strict current_revision from public.schedule_custom_front_links
  where sector = 'apoio' and city = 'natal' and schedule_month = '2027-01-01';
  begin
    perform public.schedule_apply_custom_front_sync(supervisor_id,'apoio','natal','2027-01-01',
      first_revision,'Apoio Janeiro',1,1,roster);
    raise exception 'Sincronizou com o vínculo antigo';
  exception when serialization_failure then null; end;
  begin
    perform public.schedule_apply_custom_front_sync(controller_id,'apoio','natal','2027-01-01',
      current_revision,'Apoio Janeiro',1,1,roster);
    raise exception 'Controlador conseguiu gravar escala';
  exception when insufficient_privilege then null; end;
  perform public.schedule_apply_custom_front_sync(supervisor_id,'apoio','natal','2027-01-01',
    current_revision,'Apoio Janeiro',1,1,roster);
  perform public.schedule_apply_custom_front_sync(supervisor_id,'apoio','natal','2027-01-01',
    current_revision,'Apoio Janeiro',1,1,roster);
  if (select count(*) from public.schedule_uploads) <> 2
     or not exists (select 1 from public.schedule_uploads where sector='apoio'
                    and city='natal' and schedule_month='2027-01-01' and payload=roster)
     or not exists (select 1 from public.schedule_uploads where sector='adesao-servico'
                    and city='natal' and schedule_month='2026-11-01' and source_sheet='Legado')
  then raise exception 'Atualização misturou ou alterou escopo de outra escala'; end if;

  -- O Estoque segue o mesmo contrato, inclusive com duas abas distintas no arquivo RN.
  perform public.schedule_link_custom_front(admin_id,'estoque','Estoque','natal','2027-01-01',
    workbook,101,null);
  perform public.schedule_link_custom_front(admin_id,'estoque','Estoque','mossoro','2027-01-01',
    workbook,102,null);
  perform public.schedule_link_custom_front(admin_id,'estoque','Estoque','fortaleza','2027-01-01',
    'ID_SINTETICO_ESCALAS_CE',103,null);
  perform public.schedule_link_custom_front(admin_id,'estoque','Estoque','recife','2027-01-01',
    'ID_SINTETICO_ESCALAS_PE',104,null);
  if (select count(*) from public.schedule_custom_front_links
      where sector='estoque' and schedule_month='2027-01-01') <> 4
     or (select count(*) from public.schedule_uploads where sector='estoque') <> 0
  then raise exception 'Criar os quatro vínculos misturou as cidades ou importou dados'; end if;
  select updated_at into strict current_revision from public.schedule_custom_front_links
  where sector='estoque' and city='mossoro' and schedule_month='2027-01-01';
  perform public.schedule_apply_custom_front_sync(admin_id,'estoque','mossoro','2027-01-01',
    current_revision,'Janeiro 27 Estoque Mossoró',1,1,roster);
  if not exists (select 1 from public.schedule_uploads where sector='estoque'
                 and city='mossoro' and schedule_month='2027-01-01' and payload=roster)
     or exists (select 1 from public.schedule_uploads where sector='estoque' and city<>'mossoro')
  then raise exception 'O Estoque de Mossoró alterou a escala de outra cidade'; end if;
end $$;
reset role;

-- Usa a RPC real com duas revisões e o vínculo criado anteriormente em Recife.
with plan as (
  select jsonb_build_object('dates',jsonb_agg(to_char(day,'YYYY-MM-DD') order by day),
    'codes',jsonb_build_array('Folga'),'people',jsonb_build_array(jsonb_build_object(
      'name','Pessoa teste','jobTitle','Estoque',
      'assignments',jsonb_object_agg(to_char(day,'YYYY-MM-DD'),'Folga')))) payload
  from generate_series('2027-01-01'::timestamp,'2027-01-31'::timestamp,interval '1 day') day
)
insert into public.schedule_generation_drafts(city,sector,schedule_month,revision,payload,warnings,created_by)
select 'recife','estoque','2027-01-01',n,payload,
  case when n=2 then '[{"level":"blocking"}]'::jsonb else '[]'::jsonb end,
  '00000000-0000-0000-0000-000000000001'
from plan cross join generate_series(1,2) n;

do $$ begin
  if has_function_privilege('anon','public.schedule_estoque_publish(uuid,uuid,timestamptz,timestamptz,text)','execute')
     or has_function_privilege('authenticated','public.schedule_estoque_publish(uuid,uuid,timestamptz,timestamptz,text)','execute')
  then raise exception 'A aprovação de Estoque está exposta ao navegador'; end if;
end $$;
set role service_role;
do $$
declare
  admin_id uuid := '00000000-0000-0000-0000-000000000001';
  supervisor_id uuid := '00000000-0000-0000-0000-000000000002';
  clean public.schedule_generation_drafts%rowtype;
  blocked public.schedule_generation_drafts%rowtype;
  link_at timestamptz;
  official_id uuid;
begin
  select * into strict clean from public.schedule_generation_drafts where revision=1;
  select * into strict blocked from public.schedule_generation_drafts where revision=2;
  select updated_at into strict link_at from public.schedule_custom_front_links
  where city='recife' and sector='estoque' and schedule_month='2027-01-01';
  begin
    perform public.schedule_estoque_publish(clean.id,supervisor_id,clean.updated_at,link_at,'Janeiro 27 Estoque Recife');
    raise exception 'Supervisor conseguiu aprovar';
  exception when insufficient_privilege then null; end;
  begin
    perform public.schedule_estoque_publish(clean.id,admin_id,clean.updated_at,link_at+interval '1 second','Janeiro 27 Estoque Recife');
    raise exception 'Aprovou com vínculo divergente';
  exception when serialization_failure then null; end;
  begin
    perform public.schedule_estoque_publish(blocked.id,admin_id,blocked.updated_at,link_at,'Janeiro 27 Estoque Recife');
    raise exception 'Aprovou versão com pendência';
  exception when object_not_in_prerequisite_state then null; end;
  if exists (select 1 from public.schedule_uploads where city='recife' and sector='estoque')
  then raise exception 'Uma aprovação negada importou dados'; end if;

  official_id := public.schedule_estoque_publish(clean.id,admin_id,clean.updated_at,link_at,'Janeiro 27 Estoque Recife');
  if not exists (select 1 from public.schedule_uploads where id=official_id and payload=clean.payload
      and source_sheet='Janeiro 27 Estoque Recife' and city='recife')
    or not exists (select 1 from public.schedule_generation_drafts where id=clean.id and status='approved'
      and reviewed_by=admin_id and policy_snapshot->>'officialScheduleId'=official_id::text)
    or (select count(*) from public.schedule_generation_events where draft_id=clean.id and action='approved') <> 1
  then raise exception 'Aprovação sem importação e registro atômicos'; end if;
end $$;
reset role;
select 'OK: acesso, vínculos, revisão e importação por cidade, frente e mês' as teste;
rollback;
`;

if (pglite) {
  const { PGlite } = createRequire(resolve(pglite, "package.json"))("@electric-sql/pglite");
  const db = new PGlite();
  try {
    await db.exec(sql);
    console.log("OK: vínculos, permissões e importação do Estoque por cidade no PostgreSQL local.");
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
