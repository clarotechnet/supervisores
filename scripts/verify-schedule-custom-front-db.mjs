// Contract test with synthetic users and an empty local database. Rolls back.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const url = process.env.SCHEDULE_FRONT_TEST_URL;
if (!url) throw Error("Informe SCHEDULE_FRONT_TEST_URL para um PostgreSQL local vazio (_test).");
const target = new URL(url);
if (
  !["postgres:", "postgresql:"].includes(target.protocol) ||
  !["127.0.0.1", "localhost", "[::1]"].includes(target.hostname) ||
  target.search ||
  !target.pathname.endsWith("_test")
)
  throw Error("Banco de teste precisa ser local, sem parâmetros, e terminar em _test.");

const migration = (name) => readFileSync("supabase/migrations/" + name, "utf8");
const uploads = migration("20260922124401_create_schedule_uploads.sql");
const authz = migration(
  "20260922141345_restrict_schedule_mutations_to_managers_and_supervisors.sql",
);
const scope = migration("20261028170001_control_schedule_access.sql");
const custom = migration("20261201193329_schedule_custom_front_links.sql")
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
end $$;
reset role;
select 'OK: acesso, vínculos, revisão e importação por cidade, frente e mês' as teste;
rollback;
`;

const run = spawnSync("psql", [url, "-X", "--no-password", "-v", "ON_ERROR_STOP=1"], {
  input: sql,
  encoding: "utf8",
  env: { ...process.env, PGCLIENTENCODING: "UTF8" },
});
if (run.error) throw run.error;
if (run.status !== 0) throw Error(run.stderr || run.stdout);
console.log(run.stdout);
