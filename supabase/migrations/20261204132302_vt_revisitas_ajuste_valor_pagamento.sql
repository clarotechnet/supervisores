-- Valor final manual e identificação do último editor por cidade, competência e login.
-- Preserve as exclusões e os fechamentos existentes sem atribuir um autor retroativo.
begin;
set local lock_timeout = '5s';

alter table public.vt_revisita_periodos
  add column payment_adjustments jsonb not null default '{}'::jsonb
  check (jsonb_typeof(payment_adjustments) = 'object');

-- Preserve the existing private function's ACL and the public invoker RPC.
create or replace function private.vt_revisita_apply(p_city text, p_period date, p_revision integer, p_kind text, p_payload jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  base public.vt_revisita_periodos%rowtype;
  incoming jsonb;
  merged jsonb;
  file_name text;
  source_stamp jsonb;
  actor_id uuid := (select auth.uid());
  editor_name text;
  payment_login text;
  payment_mode text;
  exclusion_reason text;
  adjustment_cents numeric;
  adjustment jsonb;
begin
  if actor_id is null or (select private.can_manage_quality()) is not true then
    raise exception 'Somente administradores ativos podem alterar a competência.' using errcode = '42501';
  end if;
  if p_city is null or p_city not in ('fortaleza','natal') or p_period is null
     or extract(day from p_period) <> 1 or p_period < date '2000-01-01' or p_period >= date '2100-01-01'
     or p_revision is null or p_revision < 0 or p_kind is null
     or p_kind not in ('orders','days','entries','close','payment-exclusion','payment-adjustment')
     or jsonb_typeof(p_payload) is distinct from 'object' then
    raise exception 'Cidade, competência ou operação inválida.' using errcode = '22023';
  end if;

  -- The same city/month row serializes imports, payment exceptions and closure.
  insert into public.vt_revisita_periodos (city, period) values (p_city, p_period)
    on conflict (city, period) do nothing;
  select * into strict base from public.vt_revisita_periodos
    where city = p_city and period = p_period for update;
  if base.closed_at is not null then
    raise exception 'Este período está fechado e não aceita alterações.' using errcode = '55000';
  end if;
  if base.revision <> p_revision then
    raise exception 'A base foi atualizada. Recarregue e confira antes de continuar.' using errcode = '40001';
  end if;

  if p_kind in ('payment-exclusion','payment-adjustment') then
    payment_login := upper(btrim(p_payload->>'login'));
    if jsonb_typeof(p_payload->'login') is distinct from 'string'
       or length(payment_login) not between 1 and 100 or payment_login ~ '\s' then
      raise exception 'Login de pagamento inválido.' using errcode = '22023';
    end if;

    if p_kind = 'payment-exclusion' then
      -- Keep the previous client working during rollout.
      if coalesce(jsonb_typeof(p_payload->'reason'), '') not in ('string', 'null') then
        raise exception 'Motivo de não pagamento inválido.' using errcode = '22023';
      end if;
      payment_mode := case when p_payload->'reason' = 'null'::jsonb then 'automatic' else 'excluded' end;
    else
      payment_mode := p_payload->>'mode';
      if payment_mode is null or payment_mode not in ('amount','excluded','automatic') then
        raise exception 'Tipo de ajuste de pagamento inválido.' using errcode = '22023';
      end if;
    end if;

    if payment_mode = 'amount' then
      if jsonb_typeof(p_payload->'cents') is distinct from 'number' then
        raise exception 'Informe um valor final entre R$ 0,01 e R$ 100.000,00.' using errcode = '22023';
      end if;
      adjustment_cents := (p_payload->>'cents')::numeric;
      if adjustment_cents not between 1 and 10000000 or adjustment_cents <> trunc(adjustment_cents) then
        raise exception 'Informe um valor final entre R$ 0,01 e R$ 100.000,00, em centavos inteiros.' using errcode = '22023';
      end if;
      if jsonb_array_length(base.orders) = 0 or jsonb_array_length(base.days) = 0
         or jsonb_array_length(base.entries) = 0 then
        raise exception 'Importe as três bases antes de ajustar o valor.' using errcode = '22023';
      end if;
    elsif payment_mode = 'excluded' then
      exclusion_reason := btrim(p_payload->>'reason');
      if jsonb_typeof(p_payload->'reason') is distinct from 'string'
         or length(exclusion_reason) not between 1 and 160 or exclusion_reason ~ '[[:cntrl:]]'
         or exclusion_reason ~ '^[[:space:]]*$' then
        raise exception 'Informe um motivo de não pagamento de até 160 caracteres.' using errcode = '22023';
      end if;
    end if;

    if payment_mode <> 'automatic' then
      if not exists (
        select 1 from public.quality_technician_directory d
        cross join lateral (
          select regexp_replace(upper(regexp_replace(btrim(d.city), '[[:space:]]+', ' ', 'g')),
            '[[:space:]]*/[[:space:]]*', '/', 'g') as city
        ) normalized
        where d.login = payment_login
          and upper(btrim(regexp_replace(
            regexp_replace(normalize(d.sector, NFD), U&'[\0300-\036F]', '', 'g'),
            '[[:space:]]+', ' ', 'g'))) = 'VISITA TECNICA'
          and case when p_city = 'fortaleza'
                   then normalized.city in ('FORTALEZA','FORTALEZA/CE','FORTALEZA - CE')
                   else normalized.city in ('NATAL','PARNAMIRIM','NATAL/PARNAMIRIM','NATAL/RN','PARNAMIRIM/RN') end
      ) then
        raise exception 'O login não pertence à equipe de Visita técnica desta cidade.' using errcode = '22023';
      end if;
    elsif not (base.payment_exclusions ? payment_login)
       and (p_kind = 'payment-exclusion'
         or (base.payment_adjustments -> payment_login ->> 'mode') is distinct from 'amount') then
      -- No active adjustment to remove for this operation.
      return base.revision;
    end if;

    -- The authenticated actor is the only source of the editor's identity.
    select nullif(btrim(p.full_name), '') into editor_name
      from public.profiles p where p.id = actor_id;
    adjustment := jsonb_build_object(
      'mode', payment_mode,
      'editedBy', actor_id,
      'editorName', coalesce(editor_name, 'Perfil sem nome'),
      'editedAt', now()
    );
    if payment_mode = 'amount' then
      adjustment := adjustment || jsonb_build_object('cents', adjustment_cents::integer);
    end if;
    merged := base.payment_exclusions - payment_login;
    if payment_mode = 'excluded' then
      merged := jsonb_set(merged, array[payment_login], to_jsonb(exclusion_reason));
    end if;

    update public.vt_revisita_periodos set
      payment_exclusions = merged,
      payment_adjustments = jsonb_set(base.payment_adjustments, array[payment_login], adjustment),
      revision = base.revision + 1
      where city = p_city and period = p_period;
    return base.revision + 1;
  end if;

  if p_kind = 'close' then
    if jsonb_array_length(base.orders) = 0 or jsonb_array_length(base.days) = 0 or jsonb_array_length(base.entries) = 0
       or jsonb_typeof(p_payload->'rules') is distinct from 'object'
       or jsonb_typeof(p_payload->'payments') is distinct from 'array' then
      raise exception 'Importe as três bases e confira os pagamentos antes de fechar.' using errcode = '22023';
    end if;
    if jsonb_array_length(p_payload->'payments') not between 1 and 1000
       or exists (select 1 from jsonb_array_elements(p_payload->'payments') p(row)
         where jsonb_typeof(p.row) is distinct from 'object'
            or length(btrim(coalesce(p.row->>'technician',''))) = 0
            or jsonb_typeof(p.row->'total') is distinct from 'number'
            or case when base.payment_exclusions ? (p.row->>'login')
                    then p.row->'total' is distinct from '0'::jsonb
                      or p.row->'nonPaymentReason' is distinct from (base.payment_exclusions -> (p.row->>'login'))
                    else p.row ? 'nonPaymentReason'
                      or jsonb_typeof(p.row->'days') is distinct from 'number'
                      or jsonb_typeof(p.row->'entry') is distinct from 'number'
               end) then
      raise exception 'Há pagamentos com dados incompletos ou motivos de não pagamento divergentes.' using errcode = '22023';
    end if;
    if exists (
      select 1 from jsonb_object_keys(base.payment_exclusions) as e(login)
      where (select count(*) from jsonb_array_elements(p_payload->'payments') p(row)
        where p.row->>'login' = e.login) <> 1
    ) then
      raise exception 'Confira os técnicos marcados como sem pagamento antes de fechar.' using errcode = '22023';
    end if;
    if exists (
      select 1 from jsonb_each(base.payment_adjustments) as a(login, adjustment)
      where a.adjustment->>'mode' = 'amount' and not exists (
        select 1 from jsonb_array_elements(p_payload->'payments') p(row)
        where p.row->>'login' = a.login
        having count(*) = 1 and bool_and(p.row->'total' is not distinct from (a.adjustment->'cents'))
      )
    ) then
      raise exception 'Há valores ajustados que não conferem com o fechamento.' using errcode = '22023';
    end if;
    update public.vt_revisita_periodos
      set closed_at = now(), closed_by = actor_id, snapshot = p_payload, revision = base.revision + 1
      where city = p_city and period = p_period;
    return base.revision + 1;
  end if;

  incoming := p_payload->'rows';
  file_name := btrim(coalesce(p_payload->>'file',''));
  if jsonb_typeof(incoming) is distinct from 'array' or length(file_name) not between 1 and 240 then
    raise exception 'Arquivo ou registros inválidos.' using errcode = '22023';
  end if;
  if jsonb_array_length(incoming) not between 1 and 15000 or exists (
    select 1 from jsonb_array_elements(incoming) i(row)
    where jsonb_typeof(i.row) is distinct from 'object'
       or length(btrim(coalesce(i.row->>'id',''))) not between 1 and 180
       or length(btrim(coalesce(i.row->>'technician',''))) not between 1 and 200
  ) then raise exception 'Importação contém registros inválidos.' using errcode = '22023'; end if;

  if p_kind = 'orders' and exists (
    select 1 from jsonb_array_elements(incoming) i(row)
    where case when coalesce(i.row->>'day','') ~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$'
          then date_trunc('month', (i.row->>'day')::date)::date is distinct from p_period else true end
       or case when p_city = 'fortaleza'
             then coalesce(i.row->>'municipality','') not in ('FORTALEZA','FORTALEZA/CE','FORTALEZA - CE')
             else coalesce(i.row->>'municipality','') not in ('NATAL','PARNAMIRIM','NATAL/PARNAMIRIM','NATAL/RN','PARNAMIRIM/RN') end
       or not (coalesce(i.row->>'code','') ~ '^[0-9]{1,3}$')
       or length(private.vt_revisita_order_key(i.row)) > 180
       or (i.row->>'id') not in (
         private.vt_revisita_order_key(i.row),
         case when coalesce(i.row->>'os','') <> '' then 'OS:' || (i.row->>'os') else 'WO:' || (i.row->>'wo') end
       )
       or (coalesce(i.row->>'os','') = '' and coalesce(i.row->>'wo','') = '')
       or length(btrim(coalesce(i.row->>'contract',''))) = 0
  ) then raise exception 'Há ordens incompatíveis com a cidade, competência ou formato selecionado.' using errcode = '22023'; end if;

  if p_kind in ('days','entries') and exists (
    select 1 from jsonb_array_elements(incoming) i(row)
    where case when jsonb_typeof(i.row->'value') = 'number' then
      (i.row->>'value')::numeric not between 0 and (case when p_kind = 'days' then 31 else 86399 end)
      or (p_kind = 'entries' and (i.row->>'value')::numeric <> trunc((i.row->>'value')::numeric))
    else true end
  ) then raise exception 'Dias ou horários importados estão fora dos limites.' using errcode = '22023'; end if;

  -- Re-key open O.S. only on an order import. A legacy O.S.-only ID must
  -- match the same attendance, not overwrite a later attendance of that O.S.
  select jsonb_agg(
    case when p_kind = 'orders' then jsonb_set(m.row, '{id}', to_jsonb(m.record_key))
         else m.row end
    order by m.record_key
  ) into merged from (
    select distinct on (record_key) record_key, row
    from (
      select row, priority, position,
        case when p_kind = 'orders' then private.vt_revisita_order_key(row)
             else row->>'id' end as record_key
      from (
        select row, 0 as priority, position from jsonb_array_elements(
          case p_kind when 'orders' then base.orders when 'days' then base.days else base.entries end
        ) with ordinality as o(row, position)
        union all
        select row, 1, position from jsonb_array_elements(incoming) with ordinality as i(row, position)
      ) changes
    ) keyed
    order by record_key, priority desc, position desc
  ) m;
  if jsonb_array_length(merged) > 25000 then
    raise exception 'A competência ultrapassou o limite de 25.000 registros.' using errcode = '22023';
  end if;
  source_stamp := jsonb_build_object('file', file_name, 'count', jsonb_array_length(incoming), 'at', now());
  update public.vt_revisita_periodos set
    orders = case when p_kind = 'orders' then merged else base.orders end,
    days = case when p_kind = 'days' then merged else base.days end,
    entries = case when p_kind = 'entries' then merged else base.entries end,
    revision = base.revision + 1,
    sources = base.sources || jsonb_build_object(p_kind, source_stamp)
  where city = p_city and period = p_period;
  return base.revision + 1;
end;
$$;

commit;
