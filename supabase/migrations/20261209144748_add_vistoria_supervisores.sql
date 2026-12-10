-- Uma vistoria por cidade, data e contrato; sem snapshots do arquivo inteiro.
begin;

create table public.vistoria_supervisores (
  city text not null check (city in ('FORTALEZA', 'NATAL/PARNAMIRIM', 'MOSSORO', 'RECIFE')),
  work_day date not null check (work_day between date '2000-01-01' and date '2099-12-31'),
  contract text not null check (char_length(btrim(contract)) between 1 and 240 and contract = upper(btrim(contract))),
  installer text not null check (char_length(btrim(installer)) between 1 and 240),
  service text not null check (char_length(btrim(service)) between 1 and 240),
  close_code smallint not null check (close_code in (108, 110, 205, 206, 303, 305)),
  close_reason text not null default '' check (char_length(close_reason) <= 240),
  neighborhood text not null default '' check (char_length(neighborhood) <= 240),
  observation text not null default '' check (char_length(observation) <= 2000),
  supervisor text not null default '' check (char_length(supervisor) <= 240),
  updated_at timestamptz not null default now(),
  primary key (city, work_day, contract)
);

create index vistoria_supervisores_recent_idx
  on public.vistoria_supervisores(work_day desc, city, contract);

alter table public.vistoria_supervisores enable row level security;
revoke all on table public.vistoria_supervisores from public, anon, authenticated;
grant select, insert on table public.vistoria_supervisores to authenticated;
grant update (installer, service, close_code, close_reason, neighborhood, observation, supervisor, updated_at)
  on table public.vistoria_supervisores to authenticated;

create policy vistoria_supervisores_read
  on public.vistoria_supervisores for select to authenticated
  using ((select private.can_access_quality()));
create policy vistoria_supervisores_insert
  on public.vistoria_supervisores for insert to authenticated
  with check ((select private.can_manage_quality()));
create policy vistoria_supervisores_update
  on public.vistoria_supervisores for update to authenticated
  using ((select private.can_manage_quality()))
  with check ((select private.can_manage_quality()));

create function public.import_vistoria_supervisores(p_city text, p_rows jsonb)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  changed integer;
begin
  if not (select private.can_manage_quality()) then
    raise exception 'Somente administradores podem importar vistorias.' using errcode = '42501';
  end if;
  if p_city is null or p_city not in ('FORTALEZA', 'NATAL/PARNAMIRIM', 'MOSSORO', 'RECIFE')
    or jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'Cidade ou arquivo de vistorias inválido.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_rows) not between 1 and 10000 then
    raise exception 'Importe de 1 a 10 mil vistorias por arquivo.' using errcode = '22023';
  end if;

  insert into public.vistoria_supervisores as current_row
    (city, work_day, contract, installer, service, close_code, close_reason, neighborhood, observation, supervisor)
  select p_city, incoming.work_day, upper(btrim(incoming.contract)), btrim(incoming.installer), btrim(incoming.service),
    incoming.close_code, coalesce(btrim(incoming.close_reason), ''), coalesce(btrim(incoming.neighborhood), ''),
    coalesce(btrim(incoming.observation), ''), coalesce(btrim(incoming.supervisor), '')
  from jsonb_to_recordset(p_rows) as incoming(
    work_day date, contract text, installer text, service text, close_code smallint,
    close_reason text, neighborhood text, observation text, supervisor text
  )
  order by incoming.work_day, upper(btrim(incoming.contract))
  on conflict (city, work_day, contract) do update
    set installer = excluded.installer, service = excluded.service, close_code = excluded.close_code,
        close_reason = excluded.close_reason, neighborhood = excluded.neighborhood,
        observation = excluded.observation,
        supervisor = coalesce(nullif(excluded.supervisor, ''), current_row.supervisor),
        updated_at = now()
  where (current_row.installer, current_row.service, current_row.close_code, current_row.close_reason,
         current_row.neighborhood, current_row.observation, current_row.supervisor)
    is distinct from
        (excluded.installer, excluded.service, excluded.close_code, excluded.close_reason,
         excluded.neighborhood, excluded.observation,
         coalesce(nullif(excluded.supervisor, ''), current_row.supervisor));
  get diagnostics changed = row_count;
  return changed;
end;
$$;

revoke execute on function public.import_vistoria_supervisores(text, jsonb) from public, anon, authenticated;
grant execute on function public.import_vistoria_supervisores(text, jsonb) to authenticated;

commit;
