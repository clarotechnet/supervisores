-- Aceita o novo título exato da competência; preserva todas as demais
-- verificações da exclusão auditada. Não renomeia nem deleta abas existentes.
begin;

create or replace function public.schedule_month_display_title(p_city text, p_sector text, p_month date)
returns text language sql immutable strict security invoker set search_path = '' as $$
  select (array[
    'Janeiro','Fevereiro','Março','Abril','Maio','Junho',
    'Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'
  ])[extract(month from p_month)::int]
    || ' ' || lpad((extract(year from p_month)::int % 100)::text, 2, '0')
    || ' ' || case p_city || '/' || p_sector
      when 'natal/adesao-servico' then 'Adesão-Serviço'
      when 'natal/mdu' then 'MDU'
      when 'natal/vt' then 'VT'
      when 'natal/construcao' then 'Construção'
      when 'natal/desconexao' then 'Desconexão'
      when 'natal/controle-operacional' then 'Controle'
      when 'mossoro/mossoro' then 'Mossoró'
      when 'fortaleza/instalacao' then 'Instalação'
      when 'fortaleza/manutencao' then 'Manutenção'
      when 'fortaleza/desconexao' then 'Desconexão'
      when 'fortaleza/supervisao' then 'Supervisão'
      when 'recife/instalacao' then 'Instalação'
      when 'recife/desconexao' then 'Desconexão'
    end
  where p_month >= date '2000-01-01' and p_month < date '2100-01-01'
    and extract(day from p_month) = 1;
$$;
revoke all on function public.schedule_month_display_title(text,text,date) from public,anon,authenticated;
grant execute on function public.schedule_month_display_title(text,text,date) to service_role;

do $guard$
declare
  original text := pg_get_functiondef(
    to_regprocedure('public.schedule_month_begin_delete(uuid,uuid,uuid,integer,text,jsonb)')
  );
  prev constant text := $prev$if v_sheet.sheet_tab='ATUALIZADA' or v_sheet.sheet_tab !~ ' - 5X2$' then$prev$;
  next constant text := $next$if v_sheet.sheet_tab='ATUALIZADA' or (
    v_sheet.sheet_tab !~ ' - 5X2$' and
    v_sheet.sheet_tab is distinct from public.schedule_month_display_title(
      v_sheet.city,v_sheet.sector,v_sheet.schedule_month
    )
  ) then$next$;
begin
  if strpos(original, next) > 0 then return; end if;
  if original is null or cardinality(string_to_array(original, prev)) <> 2 then
    raise exception 'A versão da proteção de exclusão não corresponde à esperada; nenhuma mudança foi aplicada.';
  end if;
  execute replace(original, prev, next);
end
$guard$;
notify pgrst,'reload schema';
commit;
