-- Somente no banco descartável do runner; nenhum Google real é consultado.
begin;
create function pg_temp.check_month_title(ok boolean, label text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'FAIL: %',label; end if;
  raise notice 'PASS: %',label;
end $$;
select pg_temp.check_month_title(
  schedule_month_display_title('natal','controle-operacional','2027-01-01') = 'Janeiro 27 Controle'
  and schedule_month_display_title('mossoro','mossoro','2027-02-01') = 'Fevereiro 27 Mossoró'
  and schedule_month_display_title('recife','instalacao','2027-03-01') = 'Março 27 Instalação',
  'month labels match Edge Functions in pt-BR');
select pg_temp.check_month_title(
  schedule_month_display_title('mossoro','vt','2027-01-01') is null
  and schedule_month_display_title('natal','estoque','2027-01-01') is null
  and not has_function_privilege('authenticated','schedule_month_display_title(text,text,date)','EXECUTE'),
  'month naming preserves managed scope and server-only access');

insert into profiles(id,role,status)
values ('00000000-0000-0000-0000-000000000001','admin','active');
with fixture as (
  select jsonb_build_object(
    'dates',jsonb_agg(to_char(day,'YYYY-MM-DD') order by day),
    'codes',jsonb_build_array('M. 1'),
    'people',jsonb_build_array(jsonb_build_object(
      'name','Fixture','jobTitle','CONTROLE',
      'assignments',jsonb_object_agg(to_char(day,'YYYY-MM-DD'),'M. 1')
    ))
  ) payload
  from generate_series('2027-01-01'::timestamp,'2027-01-31'::timestamp,'1 day') day
)
insert into schedule_generation_drafts(id,city,sector,schedule_month,payload,created_by)
select '20000000-0000-0000-0000-000000000001','natal','controle-operacional','2027-01-01',
  payload,'00000000-0000-0000-0000-000000000001' from fixture;
insert into schedule_operational_sheets(
  id,draft_id,city,sector,schedule_month,spreadsheet_id,sheet_tab,spreadsheet_url,
  planned_payload,current_payload,created_by
)
select '30000000-0000-0000-0000-000000000001',id,city,sector,schedule_month,
  '1fRg2brUmUBFV0EX7jNDZebEJ7AssI87AYC3gS1AgJ64','Janeiro 27 Controle',
  'https://docs.google.com/spreadsheets/d/1fRg2brUmUBFV0EX7jNDZebEJ7AssI87AYC3gS1AgJ64/edit#gid=99',
  payload,payload,created_by from schedule_generation_drafts;
set local role service_role;
select schedule_operational_publish(id,'00000000-0000-0000-0000-000000000001',updated_at,current_payload,'[]')
from schedule_operational_sheets;
reset role;

-- Mesmo que alguém conseguisse deixar um título inesperado no vínculo,
-- o banco não permitiria preparar exclusão de outro mês ou frente.
update schedule_operational_sheets set sheet_tab='Fevereiro 27 Controle';
do $test$
begin
  perform schedule_month_begin_delete(
    '30000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001',
    (select id from schedule_uploads),99,'EXCLUIR 2027-01','{}');
  raise exception 'FAIL: wrong title accepted';
exception when others then
  if sqlerrm <> 'Somente abas mensais 5x2 gerenciadas podem ser excluídas' then raise; end if;
  raise notice 'PASS: rejects display name of another month';
end $test$;
update schedule_operational_sheets set sheet_tab='Janeiro 27 Controle';
set local role service_role;
select schedule_month_begin_delete('30000000-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-000000000001',id,99,'EXCLUIR 2027-01','{"values":[]}')
from schedule_uploads;
reset role;
select pg_temp.check_month_title(
  (select status='pending' and sheet_tab='Janeiro 27 Controle' from schedule_month_deletions)
  and (select count(*)=1 from schedule_uploads),
  'new title follows existing audited deletion protocol without removing the schedule');
rollback;
