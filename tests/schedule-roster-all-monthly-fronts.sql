-- Isolated contract: exercises the production RPC as service_role, without Google or production data.
begin;
create or replace function pg_temp.assert(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAIL: %',label; end if;
raise notice 'PASS: %',label; end $$;
create or replace function pg_temp.expect_error(statement text,expected text) returns void language plpgsql as $$
declare received text;
begin begin execute statement; exception when others then get stacked diagnostics received=MESSAGE_TEXT; end;
if received is null or received !~* expected then raise exception 'FAIL: expected %, got %',expected,received; end if;
raise notice 'PASS: rejected %',expected; end $$;

select pg_temp.assert(not has_function_privilege('authenticated',
 'public.schedule_operational_sync_month_roster(uuid,timestamptz,uuid,jsonb,jsonb,text[],boolean)','EXECUTE')
 and not has_function_privilege('anon',
 'public.schedule_operational_sync_month_roster(uuid,timestamptz,uuid,jsonb,jsonb,text[],boolean)','EXECUTE'),
 'new roster RPC is not callable from a browser role');
insert into profiles (id,role,status) values
 ('00000000-0000-0000-0000-000000000001','admin','active'),
 ('00000000-0000-0000-0000-000000000002','supervisor','active'),
 ('00000000-0000-0000-0000-000000000003','supervisor','inactive');

create temp table cases as
select label,city,sector,book,tab,competence,
 gen_random_uuid() draft_id,gen_random_uuid() sheet_id,gen_random_uuid() upload_id,
 jsonb_build_object('dates',jsonb_build_array(competence::text,(competence+1)::text),'codes','["M. 1","Folga"]'::jsonb,
  'people',jsonb_build_array(
  jsonb_build_object('name','PESSOA DESLIGADA','login','Z001','jobTitle','Técnico','assignments',jsonb_build_object(competence::text,'M. 1',(competence+1)::text,'Folga')),
  jsonb_build_object('name','PESSOA QUE FICA','login','Z002','jobTitle','Técnico','assignments',jsonb_build_object(competence::text,'Folga',(competence+1)::text,'M. 1')))) original
from (values
 ('ce-current','fortaleza','instalacao','ce','Instalação atual','0 month'::interval),
 ('ce-past','fortaleza','instalacao','ce','Instalação encerrada','-1 month'),
 ('pe-future','recife','instalacao','pe','Instalação futura','1 month'),
 ('rn-adesao','natal','adesao-servico','1Gtd3PA9MFrMLlDrdqC4T-CraDKiYL95efaTvbtEcVDg','Adesão mensal','0 month'),
 ('rn-mossoro','mossoro','mossoro','rn','Mossoró mensal','0 month'),
 ('control','natal','controle-operacional','1fRg2brUmUBFV0EX7jNDZebEJ7AssI87AYC3gS1AgJ64','Controle mensal','0 month'),
 ('legacy','recife','desconexao','pe','ATUALIZADA','0 month')
) c(label,city,sector,book,tab,offset_month)
cross join lateral (select (date_trunc('month',timezone('America/Sao_Paulo',clock_timestamp()))+offset_month)::date competence) x;

insert into schedule_uploads(id,city,sector,schedule_month,source_file,source_sheet,employee_count,entry_count,payload,imported_by)
select upload_id,city,sector,competence,'Google Sheets - Escala operacional oficial',tab,
 2,4,original,'00000000-0000-0000-0000-000000000001' from cases;
insert into schedule_generation_drafts(id,city,sector,schedule_month,revision,payload,created_by,status,policy_snapshot)
select draft_id,city,sector,competence,1,original,'00000000-0000-0000-0000-000000000001','approved',
 jsonb_build_object('published',true,'officialScheduleId',upload_id) from cases;
insert into schedule_operational_sheets(id,draft_id,city,sector,schedule_month,spreadsheet_id,spreadsheet_url,sheet_tab,
 planned_payload,current_payload,created_by)
select sheet_id,draft_id,city,sector,competence,book,'https://example.invalid/test',tab,
 original,original,'00000000-0000-0000-0000-000000000001' from cases;

create temp table replacements as
select c.*,s.updated_at as original_updated_at,
 jsonb_set(original,'{people}',jsonb_build_array(original->'people'->1,
  jsonb_build_object('name','PESSOA NOVA','login','Z003','jobTitle','Técnico',
   'assignments',jsonb_build_object(competence::text,'M. 1',(competence+1)::text,'Folga')))) replacement
from cases c join schedule_operational_sheets s on s.id=c.sheet_id;
grant select on replacements to service_role;

create function pg_temp.change_team(which text, names text[] default array['PESSOA DESLIGADA'],
 actor uuid default '00000000-0000-0000-0000-000000000002', audit jsonb default '[]')
returns void language sql as $$
 select schedule_operational_sync_month_roster(s.id,s.updated_at,actor,r.replacement,audit,names,true)
 from replacements r join schedule_operational_sheets s on s.id=r.sheet_id where r.label=which
$$;
select pg_temp.expect_error($$select pg_temp.change_team('ce-past')$$,'competência encerrada');
select pg_temp.expect_error($$select pg_temp.change_team('legacy')$$,'aba mensal oficial vinculada');
select pg_temp.expect_error($$select pg_temp.change_team('control')$$,'sem permissão');
select pg_temp.expect_error($$select pg_temp.change_team('ce-current',array['PESSOA QUE FICA'])$$,'saídas não correspondem');
select pg_temp.expect_error($$select pg_temp.change_team('ce-current',array['PESSOA DESLIGADA'],
 '00000000-0000-0000-0000-000000000003')$$,'sem permissão');
select pg_temp.expect_error($$select pg_temp.change_team('pe-future',array['PESSOA DESLIGADA'],
 '00000000-0000-0000-0000-000000000002','[{"duty_date":"invalid-date"}]')$$,'invalid-date');
select pg_temp.assert((select bool_and(s.current_payload=r.original and u.payload=r.original)
 from replacements r join schedule_operational_sheets s on s.id=r.sheet_id join schedule_uploads u on u.id=r.upload_id),
 'a failed sync leaves both the linked sheet and official schedule unchanged');

set local role service_role;
select pg_temp.change_team('ce-current');
select pg_temp.change_team('pe-future');
select pg_temp.change_team('rn-adesao');
select pg_temp.change_team('rn-mossoro');
select pg_temp.change_team('control',array['PESSOA DESLIGADA'],'00000000-0000-0000-0000-000000000001');
reset role;

select pg_temp.assert((select bool_and(s.current_payload=r.replacement and u.payload=r.replacement
 and u.employee_count=2 and r.original=s.planned_payload and d.payload=r.original
 and s.removed_roster_names=array['PESSOA DESLIGADA'])
 from replacements r join schedule_operational_sheets s on s.id=r.sheet_id
 join schedule_uploads u on u.id=r.upload_id join schedule_generation_drafts d on d.id=r.draft_id
 where r.label not in ('ce-past','legacy')), 'CE, PE, RN and Controle all accept the same change without editing original plans');
select pg_temp.assert((select bool_and(s.current_payload=r.original and u.payload=r.original)
 from replacements r join schedule_operational_sheets s on s.id=r.sheet_id join schedule_uploads u on u.id=r.upload_id
 where r.label in ('ce-past','legacy')), 'finished month and links outside the monthly workflow are untouched');
select pg_temp.assert((select count(*)=5 and bool_and(e.changes->'employees'->0=r.original->'people'->0)
 from schedule_generation_events e join replacements r on r.draft_id=e.draft_id
 where e.changes->>'kind' in ('employees_removed_from_future_sheet','employees_removed_from_current_sheet')),
 'departures keep the exact previous identity and schedule in history');
select pg_temp.assert((select count(*)=5 from schedule_generation_events where changes->>'kind'='employees_added_from_sheets'),
 'every arrival is recorded once');
select pg_temp.expect_error($$select schedule_operational_sync_month_roster(r.sheet_id,r.original_updated_at,
 '00000000-0000-0000-0000-000000000002',r.replacement,'[]',array['PESSOA DESLIGADA'],true)
 from replacements r where label='ce-current'$$,'Conflito');
select schedule_operational_apply_sync(s.id,s.updated_at,'00000000-0000-0000-0000-000000000002',s.current_payload,'[]')
 from replacements r join schedule_operational_sheets s on s.id=r.sheet_id where r.label='ce-current';
select pg_temp.assert((select count(*)=5 from schedule_generation_events where changes->>'kind'='employees_added_from_sheets'),
 'ordinary sync after replacement neither revives a departed employee nor duplicates the audit');
rollback;
