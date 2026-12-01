-- New fronts are registered separately from the built-in operational scopes.
-- Applying this migration only registers the three December links, not schedules.
begin;

create table public.schedule_custom_fronts (
  sector text primary key check (
    sector ~ '^[a-z0-9][a-z0-9-]{1,79}$'
    and sector not in ('adesao-servico','mdu','vt','construcao','mossoro','desconexao',
      'controle-operacional','controle','instalacao','manutencao','supervisao','adesao','servico')
  ),
  label text not null check (label = btrim(label) and length(label) between 2 and 80)
);

create table public.schedule_custom_front_links (
  sector text not null references public.schedule_custom_fronts(sector),
  city text not null check (city in ('natal','mossoro','fortaleza','recife')),
  schedule_month date not null check (
    extract(day from schedule_month) = 1
    and schedule_month >= date '2000-01-01' and schedule_month < date '2100-01-01'
  ),
  spreadsheet_id text not null check (spreadsheet_id ~ '^[A-Za-z0-9_-]{20,128}$'),
  sheet_id integer not null check (sheet_id >= 0),
  updated_at timestamptz not null default clock_timestamp(),
  updated_by uuid references public.profiles(id) on delete set null,
  primary key (sector, city, schedule_month),
  unique (spreadsheet_id, sheet_id)
);
create index schedule_custom_front_links_updated_by_idx
  on public.schedule_custom_front_links(updated_by) where updated_by is not null;

alter table public.schedule_custom_fronts enable row level security;
alter table public.schedule_custom_front_links enable row level security;
revoke all on public.schedule_custom_fronts, public.schedule_custom_front_links
  from public, anon, authenticated, service_role;
grant select on public.schedule_custom_fronts, public.schedule_custom_front_links to authenticated;
grant select, insert on public.schedule_custom_fronts to service_role;
grant select, insert, update on public.schedule_custom_front_links to service_role;

create policy schedule_custom_fronts_read on public.schedule_custom_fronts
  for select to authenticated using ((select public.can_access_schedules((select auth.uid()))));
create policy schedule_custom_front_links_read on public.schedule_custom_front_links
  for select to authenticated using (
    public.schedule_can_read_scope((select auth.uid()), city, sector)
  );

-- The Edge Function checks the selected tab in the configured regional workbook
-- before calling this service-only RPC. Registration and linking are atomic.
create function public.schedule_link_custom_front(
  p_actor uuid, p_sector text, p_label text, p_city text, p_month date,
  p_spreadsheet_id text, p_sheet_id integer, p_expected_updated_at timestamptz
)
returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if (select public.is_admin(p_actor) and public.can_manage_schedules(p_actor)) is not true then
    raise exception 'Somente administradores ativos podem cadastrar frentes.' using errcode = '42501';
  end if;

  insert into public.schedule_custom_fronts (sector, label)
  values (p_sector, p_label) on conflict (sector) do nothing;
  if not exists (
    select 1 from public.schedule_custom_fronts
    where sector = p_sector and label = p_label
  ) then
    raise exception 'Já existe uma frente com esse nome. Selecione a frente cadastrada.'
      using errcode = '22023';
  end if;

  -- One tab per scope and one scope per tab. Ignore duplicate saves of the
  -- same tab, and reject replacing a link that another administrator changed.
  insert into public.schedule_custom_front_links as link
    (sector, city, schedule_month, spreadsheet_id, sheet_id, updated_by)
  values (p_sector, p_city, p_month, p_spreadsheet_id, p_sheet_id, p_actor)
  on conflict (sector, city, schedule_month) do update set
    spreadsheet_id = excluded.spreadsheet_id,
    sheet_id = excluded.sheet_id,
    updated_at = clock_timestamp(),
    updated_by = p_actor
  where link.updated_at = p_expected_updated_at;
  if not found and not exists (
    select 1 from public.schedule_custom_front_links
    where sector = p_sector and city = p_city and schedule_month = p_month
      and spreadsheet_id = p_spreadsheet_id and sheet_id = p_sheet_id
  ) then
    raise exception 'O vínculo mudou. Atualize a página e confira a aba antes de trocar.'
      using errcode = '40001';
  end if;
end;
$$;

-- Fetching Google data happens before the transaction. Guard against saving an
-- old tab if a rebind occurred during the read; never publish or edit the Sheet.
create function public.schedule_apply_custom_front_sync(
  p_actor uuid, p_sector text, p_city text, p_month date, p_expected_updated_at timestamptz,
  p_sheet_title text, p_employee_count integer, p_entry_count integer, p_payload jsonb
)
returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if public.schedule_can_manage_scope(p_actor, p_city, p_sector) is not true then
    raise exception 'Sem permissão para atualizar esta escala.' using errcode = '42501';
  end if;

  perform 1 from public.schedule_custom_front_links
  where sector = p_sector and city = p_city and schedule_month = p_month
    and updated_at = p_expected_updated_at
  for share;
  if not found then
    raise exception 'A aba vinculada mudou durante a atualização. Tente novamente.'
      using errcode = '40001';
  end if;

  insert into public.schedule_uploads as upload
    (sector, city, schedule_month, source_file, source_sheet, employee_count, entry_count,
      payload, imported_by, imported_at)
  values (p_sector, p_city, p_month, 'Google Sheets · Frente cadastrada', p_sheet_title,
    p_employee_count, p_entry_count, p_payload, p_actor, now())
  on conflict (city, sector, schedule_month) do update set
    source_file = excluded.source_file, source_sheet = excluded.source_sheet,
    employee_count = excluded.employee_count, entry_count = excluded.entry_count,
    payload = excluded.payload, imported_by = excluded.imported_by, imported_at = excluded.imported_at
  where upload.source_file <> 'Google Sheets - Escala operacional oficial';
  if not found then
    raise exception 'Existe uma escala operacional oficial neste período. Confira sua origem.'
      using errcode = '55000';
  end if;
end;
$$;

revoke all on function public.schedule_link_custom_front(
    uuid,text,text,text,date,text,integer,timestamptz),
  public.schedule_apply_custom_front_sync(uuid,text,text,date,timestamptz,text,integer,integer,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.schedule_link_custom_front(
    uuid,text,text,text,date,text,integer,timestamptz),
  public.schedule_apply_custom_front_sync(uuid,text,text,date,timestamptz,text,integer,integer,jsonb)
  to service_role;

insert into public.schedule_custom_fronts (sector, label) values ('estoque', 'Estoque');
insert into public.schedule_custom_front_links (sector, city, schedule_month, spreadsheet_id, sheet_id)
values
  ('estoque', 'natal', date '2026-12-01', '1Gtd3PA9MFrMLlDrdqC4T-CraDKiYL95efaTvbtEcVDg', 1078069312),
  ('estoque', 'fortaleza', date '2026-12-01', '1eSp0Ga6FXvctS2XnhHO6DXyCswtv5tsZaBQA1a1LhsY', 473076521),
  ('estoque', 'recife', date '2026-12-01', '1cAVMsd4txL9sUMLtmwryadRrdXFKARm0KHAuhUL-Pgo', 2019081172);

notify pgrst, 'reload schema';
commit;
