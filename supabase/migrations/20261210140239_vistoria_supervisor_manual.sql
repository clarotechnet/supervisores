-- A correção manual não altera o supervisor original nem é sobrescrita na importação.
begin;

alter table public.vistoria_supervisores
  add column if not exists supervisor_manual text
  check (
    supervisor_manual is null
    or (supervisor_manual = btrim(supervisor_manual) and char_length(supervisor_manual) between 1 and 240)
  );

grant update (supervisor_manual) on table public.vistoria_supervisores to authenticated;

create or replace function public.set_vistoria_supervisor(p_supervisor text, p_rows jsonb)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  manual_name text := btrim(regexp_replace(p_supervisor, '[[:space:]]+', ' ', 'g'));
  expected_count integer;
  changed integer;
begin
  if (select private.can_manage_quality()) is not true then
    raise exception 'Somente administradores podem alterar o supervisor das vistorias.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'Selecione as vistorias que deseja corrigir.' using errcode = '22023';
  end if;
  expected_count := jsonb_array_length(p_rows);
  if expected_count not between 1 and 1000 then
    raise exception 'Selecione de 1 a 1.000 vistorias por vez.' using errcode = '22023';
  end if;
  if manual_name is not null and char_length(manual_name) not between 1 and 240 then
    raise exception 'Informe um nome de supervisor válido.' using errcode = '22023';
  end if;

  update public.vistoria_supervisores as vistoria
    set supervisor_manual = manual_name
  from jsonb_to_recordset(p_rows) as target(
    city text, work_day date, contract text, installer text, supervisor text, supervisor_manual text
  )
  where (vistoria.city, vistoria.work_day, vistoria.contract) =
        (target.city, target.work_day, target.contract)
    and vistoria.installer = target.installer
    and vistoria.supervisor = target.supervisor
    and vistoria.supervisor_manual is not distinct from target.supervisor_manual
    and (target.supervisor_manual is not null or (manual_name is not null and target.supervisor = ''));
  get diagnostics changed = row_count;

  -- Um registro alterado desde a consulta invalida o lote todo.
  if changed <> expected_count then
    raise exception 'Uma ou mais vistorias mudaram. Atualize o painel antes de tentar novamente.'
      using errcode = 'P0001';
  end if;
  return changed;
end;
$$;

revoke execute on function public.set_vistoria_supervisor(text, jsonb) from public, anon, authenticated;
grant execute on function public.set_vistoria_supervisor(text, jsonb) to authenticated;

commit;
