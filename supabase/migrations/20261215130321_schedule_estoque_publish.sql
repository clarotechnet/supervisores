-- Aprova uma revisão salva usando o vínculo de Estoque já existente.
-- A Edge confere a aba com a revisão antes da RPC; a RPC não escreve no Google.
begin;

create or replace function public.schedule_estoque_publish(
  p_draft_id uuid, p_actor_id uuid, p_expected_draft_at timestamptz,
  p_expected_link_at timestamptz, p_sheet_title text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_scope record;
  v_link public.schedule_custom_front_links%rowtype;
  v_draft public.schedule_generation_drafts%rowtype;
  v_dates jsonb;
  v_people integer;
  v_official_id uuid;
  v_published_at timestamptz := clock_timestamp();
begin
  if (select public.is_admin(p_actor_id) and public.can_manage_schedules(p_actor_id)) is not true then
    raise exception 'Somente administradores ativos podem aprovar o Estoque.' using errcode = '42501';
  end if;

  select city,schedule_month into v_scope from public.schedule_generation_drafts
  where id=p_draft_id and sector='estoque'
    and city in ('natal','mossoro','fortaleza','recife')
    and schedule_month >= date '2027-01-01';
  if not found then raise exception 'Versão do Estoque inválida.' using errcode = '22023'; end if;

  -- O vínculo serializa aprovações e impede troca de aba durante a transação.
  select * into v_link from public.schedule_custom_front_links
  where city=v_scope.city and sector='estoque' and schedule_month=v_scope.schedule_month
  for update;
  if not found or v_link.updated_at is distinct from p_expected_link_at then
    raise exception 'O vínculo da aba mudou. Atualize a página antes de publicar.' using errcode = '40001';
  end if;
  select * into v_draft from public.schedule_generation_drafts
  where id=p_draft_id and city=v_link.city and sector=v_link.sector and schedule_month=v_link.schedule_month
  for update;
  if not found or v_draft.status <> 'draft' or v_draft.archived_at is not null
    or v_draft.updated_at is distinct from p_expected_draft_at then
    raise exception 'A versão mudou ou já foi revisada. Confira o histórico.' using errcode = '40001';
  end if;
  if exists (select 1 from jsonb_array_elements(v_draft.warnings) notice where notice->>'level'='blocking') then
    raise exception 'A versão tem pendências. Revise a escala e salve outra versão.' using errcode = '55000';
  end if;
  if exists (
    select 1 from public.schedule_generation_drafts d
    where d.city=v_draft.city and d.sector='estoque' and d.schedule_month=v_draft.schedule_month
      and d.status='approved' and d.archived_at is null
  ) then
    raise exception 'Já existe uma versão aprovada. Para trazer alterações da aba, use Atualizar via API.'
      using errcode = '55000';
  end if;

  select jsonb_agg(to_char(day,'YYYY-MM-DD') order by day) into v_dates
  from generate_series(
    v_draft.schedule_month::timestamp, v_draft.schedule_month::timestamp + interval '1 month' - interval '1 day',
    interval '1 day'
  ) day;
  v_people := jsonb_array_length(v_draft.payload->'people');
  if v_draft.payload->'dates' is distinct from v_dates or v_people not between 1 and 500
    or p_sheet_title is null or btrim(p_sheet_title)='' or length(p_sheet_title)>100 then
    raise exception 'Dados da versão do Estoque incompletos.' using errcode = '22023';
  end if;

  perform public.schedule_apply_custom_front_sync(
    p_actor_id,'estoque',v_draft.city,v_draft.schedule_month,v_link.updated_at,p_sheet_title,
    v_people,v_people*jsonb_array_length(v_dates),v_draft.payload
  );
  select id into strict v_official_id from public.schedule_uploads
  where city=v_draft.city and sector='estoque' and schedule_month=v_draft.schedule_month;

  update public.schedule_generation_drafts
  set status='approved',reviewed_by=p_actor_id,reviewed_at=v_published_at,
    policy_snapshot=policy_snapshot || jsonb_build_object(
      'published',true,'officialScheduleId',v_official_id,'publicationSource','custom_stock'
    )
  where id=v_draft.id;
  insert into public.schedule_generation_events(draft_id,actor_id,action,changes)
  values(v_draft.id,p_actor_id,'approved',jsonb_build_object(
    'kind','estoque_published','officialScheduleId',v_official_id,'spreadsheetId',v_link.spreadsheet_id,
    'gridId',v_link.sheet_id,'tab',p_sheet_title,'revision',v_draft.revision
  ));
  return v_official_id;
end $$;

revoke all on function public.schedule_estoque_publish(uuid,uuid,timestamptz,timestamptz,text)
from public,anon,authenticated;
grant execute on function public.schedule_estoque_publish(uuid,uuid,timestamptz,timestamptz,text)
to service_role;
notify pgrst,'reload schema';
commit;
