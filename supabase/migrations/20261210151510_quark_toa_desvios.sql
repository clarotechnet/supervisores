-- Store comparison boundaries, not the original TOA activities or customer data.
create table public.quark_toa_windows (
  work_date date not null check (work_date between date '2000-01-01' and date '2099-12-31'),
  bucket text not null check (
    char_length(bucket) between 1 and 100 and bucket = upper(btrim(bucket))
  ),
  resource_key text not null check (char_length(btrim(resource_key)) between 1 and 240),
  technician_name text not null check (char_length(btrim(technician_name)) between 1 and 180),
  login text check (char_length(btrim(login)) between 1 and 80),
  first_minute smallint,
  last_minute smallint,
  updated_at timestamptz not null default now(),
  primary key (work_date, bucket, resource_key),
  check (
    (first_minute is null and last_minute is null)
    or (first_minute is not null and last_minute is not null
      and first_minute between 0 and 1439 and last_minute between first_minute and 1439)
  )
);

alter table public.quark_toa_windows enable row level security;
revoke all on table public.quark_toa_windows from public, anon, authenticated;
grant select, insert, update on table public.quark_toa_windows to authenticated;

create policy "Quark operators read TOA windows"
on public.quark_toa_windows for select to authenticated
using ((select public.can_manage_quark((select auth.uid()))));

create policy "Quark operators import TOA windows"
on public.quark_toa_windows for insert to authenticated
with check ((select public.can_manage_quark((select auth.uid()))));

create policy "Quark operators update TOA windows"
on public.quark_toa_windows for update to authenticated
using ((select public.can_manage_quark((select auth.uid()))))
with check ((select public.can_manage_quark((select auth.uid()))));

create function public.import_quark_toa_windows(p_bucket text, p_rows jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_bucket text := pg_catalog.upper(pg_catalog.btrim(p_bucket));
  v_changed integer;
begin
  if not coalesce(public.can_manage_quark((select auth.uid())), false) then
    raise exception 'Sem permissão para importar dados TOA no Quark.' using errcode = '42501';
  end if;
  if v_bucket is null or char_length(v_bucket) not between 1 and 100 then
    raise exception 'Informe o bucket do arquivo TOA.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'Dados TOA inválidos.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_rows) not between 1 and 5000 then
    raise exception 'Importe entre 1 e 5.000 técnico-dias por arquivo.' using errcode = '22023';
  end if;

  insert into public.quark_toa_windows as saved
    (bucket, work_date, resource_key, technician_name, login, first_minute, last_minute)
  select v_bucket, x.work_date, x.resource_key, x.technician_name,
    nullif(pg_catalog.upper(pg_catalog.btrim(x.login)), ''), x.first_minute, x.last_minute
  from pg_catalog.jsonb_to_recordset(p_rows) as x(
    work_date date, resource_key text, technician_name text, login text,
    first_minute smallint, last_minute smallint
  )
  order by x.work_date, x.resource_key
  on conflict (work_date, bucket, resource_key) do update
  set technician_name = excluded.technician_name, login = excluded.login,
    first_minute = excluded.first_minute, last_minute = excluded.last_minute,
    updated_at = now()
  where (saved.technician_name, saved.login, saved.first_minute, saved.last_minute)
    is distinct from
    (excluded.technician_name, excluded.login, excluded.first_minute, excluded.last_minute);

  get diagnostics v_changed = row_count;
  return v_changed;
end;
$$;

revoke execute on function public.import_quark_toa_windows(text, jsonb) from public, anon;
grant execute on function public.import_quark_toa_windows(text, jsonb) to authenticated;

create function public.get_quark_deviation_punch_windows(p_days jsonb)
returns table (
  unit_id bigint, collaborator_id text, work_date date,
  first_minute integer, last_minute integer, distinct_marks integer
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if not coalesce(public.can_manage_quark((select auth.uid())), false) then
    raise exception 'Sem permissão para consultar batidas no Quark.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_days) is distinct from 'array' then
    raise exception 'Dias de consulta inválidos.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_days) > 500 then
    raise exception 'A consulta aceita até 500 técnico-dias por vez.' using errcode = '22023';
  end if;

  return query
  with targets as (
    select distinct x.unit_id, x.collaborator_id, x.work_date
    from pg_catalog.jsonb_to_recordset(p_days)
      as x(unit_id bigint, collaborator_id text, work_date date)
  )
  select p.unit_id, p.collaborator_id, p.work_date,
    min(m.minute), max(m.minute), count(distinct m.minute)::integer
  from targets t
  join public.quark_punches p
    on p.unit_id = t.unit_id and p.collaborator_id = t.collaborator_id and p.work_date = t.work_date
  cross join lateral (select floor(extract(epoch from p.punch_time) / 60)::integer as minute) m
  where p.is_active and p.punch_time < time '24:00'
  group by p.unit_id, p.collaborator_id, p.work_date;
end;
$$;

revoke execute on function public.get_quark_deviation_punch_windows(jsonb) from public, anon;
grant execute on function public.get_quark_deviation_punch_windows(jsonb) to authenticated;

select pg_notify('pgrst', 'reload schema');
