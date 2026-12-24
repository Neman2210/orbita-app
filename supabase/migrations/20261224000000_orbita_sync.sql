-- Синхронизация «Орбиты». Можно выполнить повторно: существующие данные не меняются.
-- Договор: docs/CONTRACTS.md, «Для sync», и src/sync/protocol.ts.

-- Текущая версия каждой записи. record хранится как json, а не jsonb: jsonb переставляет ключи,
-- и приложение приняло бы тот же текст заметки за другой.
create table if not exists public.orbita_records (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  table_name text collate "C" not null,
  id uuid not null,
  updated_at bigint not null,
  device_id text collate "C" not null,
  -- Место в ленте изменений владельца.
  seq bigint not null,
  record json not null,
  primary key (user_id, table_name, id)
);
create unique index if not exists orbita_records_feed on public.orbita_records (user_id, seq);

-- Все версии, которые сервер принимал. По ним повтор отправки отличается от конфликта.
create table if not exists public.orbita_versions (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  table_name text collate "C" not null,
  id uuid not null,
  updated_at bigint not null,
  device_id text collate "C" not null,
  primary key (user_id, table_name, id, updated_at, device_id)
);

-- Последнее выданное место в ленте. Строка блокируется на время приёма пачки, поэтому места
-- становятся видны строго по порядку и курсор клиента ничего не перескакивает.
create table if not exists public.orbita_cursors (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  seq bigint not null default 0
);

alter table public.orbita_records enable row level security;
alter table public.orbita_versions enable row level security;
alter table public.orbita_cursors enable row level security;

drop policy if exists "Только свои записи" on public.orbita_records;
create policy "Только свои записи" on public.orbita_records for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "Только свои версии" on public.orbita_versions;
create policy "Только свои версии" on public.orbita_versions for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "Только свой курсор" on public.orbita_cursors;
create policy "Только свой курсор" on public.orbita_cursors for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

revoke all on public.orbita_records, public.orbita_versions, public.orbita_cursors from public, anon, authenticated;
grant select, insert, update on public.orbita_records, public.orbita_cursors to authenticated;
grant select, insert on public.orbita_versions to authenticated;

-- Приём пачки: [{"table": "notes", "record": {…}}]. Ответ: по одному объекту на строку, в том же порядке.
--   accepted  версия записана
--   seen      эту версию сервер уже принимал
--   conflict  правка сделана не поверх хранимой версии; current: хранимая запись, ничего не записано
--   rejected  запись негодная; остальные приняты как обычно
-- Функция работает с правами вызвавшего: чужие строки закрывает RLS.
-- Аргумент text, а не json: так текст записи доходит до таблицы дословно.
create or replace function public.orbita_push(p_items text) returns json
language plpgsql security invoker set search_path = '' as $$
declare
  me uuid := auth.uid();
  items json;
  item json;
  incoming json;
  answers json[] := '{}';
  answer json;
  stored public.orbita_records%rowtype;
  next_seq bigint;
  v_table text;
  v_id uuid;
  v_updated bigint;
  v_device text;
  v_base_updated bigint;
  v_base_device text;
begin
  if me is null then
    raise exception 'orbita: not signed in' using errcode = '42501';
  end if;
  if octet_length(p_items) > 6000000 then
    raise exception 'orbita: batch too large' using errcode = '54000';
  end if;
  items := p_items::json;
  if json_typeof(items) <> 'array' or json_array_length(items) > 200 then
    raise exception 'orbita: bad batch' using errcode = '54000';
  end if;

  insert into public.orbita_cursors (user_id, seq) values (me, 0) on conflict do nothing;
  select seq into next_seq from public.orbita_cursors where user_id = me for update;

  for item in select value from json_array_elements(items) loop
    begin
      incoming := item -> 'record';
      v_table := item ->> 'table';
      if v_table is null or v_table !~ '^[A-Za-z][A-Za-z0-9]{0,49}$' or json_typeof(incoming) is distinct from 'object' then
        raise data_exception;
      end if;
      if octet_length(incoming::text) > 1000000 then
        raise program_limit_exceeded;
      end if;
      v_id := (incoming ->> 'id')::uuid;
      v_updated := (incoming ->> 'updatedAt')::bigint;
      v_device := incoming ->> 'deviceId';
      v_base_updated := (incoming #>> '{base,updatedAt}')::bigint;
      v_base_device := incoming #>> '{base,deviceId}';
      if v_id is null or v_updated is null or v_updated < 0 or v_device is null or length(v_device) not between 1 and 100 then
        raise data_exception;
      end if;

      select * into stored from public.orbita_records r
        where r.user_id = me and r.table_name = v_table and r.id = v_id;

      if exists (
        select 1 from public.orbita_versions v
        where v.user_id = me and v.table_name = v_table and v.id = v_id
          and v.updated_at = v_updated and v.device_id = v_device
      ) then
        answer := json_build_object('status', 'seen');
      elsif stored.id is not null and not (
        (v_updated, v_device collate "C") > (stored.updated_at, stored.device_id)
        and (
          -- Правки одного устройства идут друг за другом.
          stored.device_id = v_device
          or coalesce((stored.updated_at, stored.device_id) <= (v_base_updated, v_base_device collate "C"), false)
        )
      ) then
        answer := json_build_object('status', 'conflict', 'current', stored.record);
      else
        insert into public.orbita_versions (user_id, table_name, id, updated_at, device_id)
          values (me, v_table, v_id, v_updated, v_device);
        insert into public.orbita_records (user_id, table_name, id, updated_at, device_id, seq, record)
          values (me, v_table, v_id, v_updated, v_device, next_seq + 1, incoming)
          on conflict (user_id, table_name, id) do update set
            updated_at = excluded.updated_at, device_id = excluded.device_id,
            seq = excluded.seq, record = excluded.record;
        next_seq := next_seq + 1;
        answer := json_build_object('status', 'accepted');
      end if;
    exception
      when program_limit_exceeded then
        answer := json_build_object('status', 'rejected', 'reason', 'too-large');
      when data_exception or integrity_constraint_violation then
        answer := json_build_object('status', 'rejected', 'reason', 'invalid');
    end;
    answers := answers || answer;
  end loop;

  update public.orbita_cursors set seq = next_seq where user_id = me;
  return array_to_json(answers);
end
$$;

-- Изменения после курсора, по порядку, до 200 записей и примерно до 4 МБ за раз.
create or replace function public.orbita_pull(p_after bigint) returns json
language sql stable security invoker set search_path = '' as $$
  with page as (
    select r.seq, r.table_name, r.record from public.orbita_records r
    where r.user_id = (select auth.uid()) and r.seq > p_after
    order by r.seq limit 200
  ), sized as (
    select p.*, sum(octet_length(p.record::text)) over (order by p.seq) - octet_length(p.record::text) as before
    from page p
  ), kept as (
    select * from sized where before < 4000000
  ), last as (
    select coalesce(max(seq), p_after) as seq from kept
  )
  select json_build_object(
    'cursor', (select seq from last),
    'more', exists (
      select 1 from public.orbita_records r where r.user_id = (select auth.uid()) and r.seq > (select seq from last)
    ),
    'items', coalesce(
      (select json_agg(json_build_object('table', k.table_name, 'record', k.record) order by k.seq) from kept k),
      '[]'::json
    )
  )
$$;

revoke all on function public.orbita_push(text), public.orbita_pull(bigint) from public, anon;
grant execute on function public.orbita_push(text), public.orbita_pull(bigint) to authenticated;
