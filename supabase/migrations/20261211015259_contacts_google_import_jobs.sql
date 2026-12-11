-- Persisted, resumable Google Contacts import jobs. Apply only after the
-- application snapshot containing the matching RPC contract has been reviewed.
begin;

create table public.google_contact_import_sessions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  google_account_id uuid not null,
  actor_id uuid not null references auth.users(id),
  source text not null check (source = 'contacts'),
  status text not null default 'queued' check (status in ('queued','running','paused','awaiting_selection','completed','partial','failed','cancelled')),
  phase text not null default 'snapshot' check (phase in ('snapshot','selection','import')),
  selection_filter jsonb not null default '{}'::jsonb,
  page_token_encrypted text,
  next_sync_token_encrypted text,
  batch_size smallint not null default 25 check (batch_size in (25,50,100)),
  scanned_count integer not null default 0 check (scanned_count >= 0),
  google_total_count integer check (google_total_count is null or google_total_count >= 0),
  eligible_count integer not null default 0 check (eligible_count >= 0),
  no_phone_count integer not null default 0 check (no_phone_count >= 0),
  invalid_phone_count integer not null default 0 check (invalid_phone_count >= 0),
  selected_count integer not null default 0 check (selected_count >= 0),
  imported_count integer not null default 0 check (imported_count >= 0),
  linked_count integer not null default 0 check (linked_count >= 0),
  ignored_count integer not null default 0 check (ignored_count >= 0),
  conflict_count integer not null default 0 check (conflict_count >= 0),
  pending_count integer not null default 0 check (pending_count >= 0),
  error_count integer not null default 0 check (error_count >= 0),
  attempt_count smallint not null default 0 check (attempt_count >= 0),
  next_attempt_at timestamptz not null default now(),
  error_code text check (error_code is null or error_code in ('google_quota_limited','google_temporary_failure','google_page_expired','google_permission_required','reauthorization_required','google_snapshot_failed')),
  lease_id uuid,
  lease_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint google_contact_import_session_account_fk foreign key (google_account_id,company_id)
    references public.google_contacts_accounts(id,company_id) on delete cascade,
  constraint google_contact_import_session_id_company_uq unique (id,company_id)
);

create table public.google_contact_import_items (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  company_id uuid not null,
  google_account_id uuid not null,
  source text not null check (source = 'contacts'),
  resource_name text not null check (resource_name ~ '^people/[A-Za-z0-9_-]{1,200}$'),
  person_snapshot jsonb not null,
  search_text text not null default '',
  situation text not null default 'new' check (situation in ('new','linked','ignored','possible_duplicate')),
  selected boolean not null default false,
  status text not null default 'pending' check (status in ('pending','retry','imported','linked','ignored','conflict','error','cancelled')),
  attempts smallint not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  error_code text check (error_code is null or error_code in ('database_temporary','database_rejected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint google_contact_import_item_session_fk foreign key (session_id,company_id)
    references public.google_contact_import_sessions(id,company_id) on delete cascade,
  constraint google_contact_import_item_resource_uq unique (session_id,resource_name)
);

create index google_contact_import_sessions_owner_idx
  on public.google_contact_import_sessions(company_id,google_account_id,actor_id,created_at desc);
create unique index google_contact_import_one_active_account_uq
  on public.google_contact_import_sessions(google_account_id)
  where status in ('queued','running','paused','awaiting_selection');
create index google_contact_import_items_ready_idx
  on public.google_contact_import_items(session_id,status,next_attempt_at,created_at)
  where status in ('pending','retry');

alter table public.google_contact_import_sessions enable row level security;
alter table public.google_contact_import_items enable row level security;
revoke all on public.google_contact_import_sessions,public.google_contact_import_items from anon,authenticated;
grant select,insert,update,delete on public.google_contact_import_sessions,public.google_contact_import_items to service_role;

create or replace function public.claim_google_contacts_import_session(
  p_session_id uuid,p_company_id uuid,p_actor_id uuid,p_lease_id uuid,p_lease_seconds integer default 30
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_session public.google_contact_import_sessions%rowtype; v_state public.google_contact_sync_states%rowtype;
begin
  select s.* into v_session from public.google_contact_import_sessions s
  join public.google_contacts_accounts a on a.id=s.google_account_id and a.company_id=s.company_id
  where s.id=p_session_id and s.company_id=p_company_id and s.actor_id=p_actor_id and a.connected_by=p_actor_id and a.is_active
    and a.status in ('connected','partial')
  for update of s;
  if not found then return jsonb_build_object('claimed',false,'reason','not_found'); end if;
  if v_session.status='paused' then return jsonb_build_object('claimed',false,'reason','paused'); end if;
  if v_session.status not in ('queued','running') then return jsonb_build_object('claimed',false,'reason','not_runnable'); end if;
  if v_session.next_attempt_at > now() then return jsonb_build_object('claimed',false,'reason','backoff','retryAt',v_session.next_attempt_at); end if;
  if v_session.lease_id is not null and v_session.lease_expires_at > now() then
    return jsonb_build_object('claimed',false,'reason','busy');
  end if;
  select st.* into v_state from public.google_contact_sync_states st
  where st.company_id=p_company_id and st.google_account_id=v_session.google_account_id and st.source=v_session.source
  for update;
  if not found then return jsonb_build_object('claimed',false,'reason','sync_state_missing'); end if;
  if v_state.lease_id is not null and v_state.lease_expires_at > now() then
    return jsonb_build_object('claimed',false,'reason','sync_busy');
  end if;
  update public.google_contact_sync_states set status='syncing',lease_id=p_lease_id,
    lease_expires_at=now()+make_interval(secs=>greatest(10,least(p_lease_seconds,90))),updated_at=now()
  where id=v_state.id;
  update public.google_contact_import_sessions set status='running',lease_id=p_lease_id,
    lease_expires_at=now()+make_interval(secs=>greatest(10,least(p_lease_seconds,90))),updated_at=now()
  where id=v_session.id;
  return jsonb_build_object('claimed',true,'phase',v_session.phase,'source',v_session.source,
    'pageTokenEncrypted',v_session.page_token_encrypted,'batchSize',v_session.batch_size);
end $$;

create or replace function public.checkpoint_google_contacts_import_page(
  p_session_id uuid,p_company_id uuid,p_actor_id uuid,p_lease_id uuid,p_people jsonb,
  p_next_page_token_encrypted text,p_next_sync_token_encrypted text,p_done boolean,
  p_found_count integer,p_no_phone_count integer,p_invalid_phone_count integer,p_total_found_count integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_session public.google_contact_import_sessions%rowtype; v_person jsonb; v_resource text; v_inserted integer:=0; v_rows integer:=0;
  v_situation text; v_has_duplicate boolean; v_search text; v_emails text[]; v_phones text[];
begin
  select s.* into v_session from public.google_contact_import_sessions s
  join public.google_contacts_accounts a on a.id=s.google_account_id and a.company_id=s.company_id
  where s.id=p_session_id and s.company_id=p_company_id and s.actor_id=p_actor_id and a.connected_by=p_actor_id and a.is_active
    and s.status='running' and s.lease_id=p_lease_id and s.lease_expires_at>now()
  for update;
  if not found then raise exception using errcode='40001',message='import lease lost'; end if;
  if v_session.source<>'contacts' then raise exception using errcode='42501',message='main contacts only'; end if;
  if p_people is null or jsonb_typeof(p_people) is distinct from 'array' or jsonb_array_length(p_people)>500 or
    p_found_count is null or p_found_count<jsonb_array_length(p_people) or p_found_count>500 or
    coalesce(p_no_phone_count,0)<0 or coalesce(p_invalid_phone_count,0)<0 then raise exception using errcode='22023',message='invalid import page'; end if;
  if p_total_found_count is not null and p_total_found_count<0 then raise exception using errcode='22023',message='invalid total'; end if;
  for v_person in select value from jsonb_array_elements(p_people) loop
    v_resource:=v_person->>'resource_name';
    if v_resource !~ '^people/[A-Za-z0-9_-]{1,200}$' then raise exception using errcode='22023',message='invalid resource'; end if;
    if jsonb_typeof(v_person->'phones') is distinct from 'array' or not exists(
      select 1 from jsonb_array_elements_text(coalesce(v_person->'phones','[]'::jsonb)) as ph(value)
      where length(regexp_replace(ph.value,'\D','','g')) between 7 and 15
    ) then raise exception using errcode='22023',message='eligible contacts require a valid phone'; end if;
    v_emails:=array(select lower(btrim(e.value)) from jsonb_array_elements_text(coalesce(v_person->'emails','[]'::jsonb)) as e(value));
    v_phones:=array(select regexp_replace(p.value,'\D','','g') from jsonb_array_elements_text(coalesce(v_person->'phones','[]'::jsonb)) as p(value)
      where length(regexp_replace(p.value,'\D','','g')) between 7 and 15);
    v_has_duplicate:=exists(select 1 from public.crm_contact_methods m where m.company_id=p_company_id
      and m.kind='email' and m.normalized_value=any(v_emails))
      or exists(select 1 from public.crm_contact_methods m where m.company_id=p_company_id
      and m.kind='phone' and m.normalized_value=any(v_phones));
    v_situation:=case when exists(select 1 from public.google_contact_mappings m where m.company_id=p_company_id
      and m.google_account_id=v_session.google_account_id and m.source='contacts' and m.resource_name=v_resource and m.suppressed) then 'ignored'
      when exists(select 1 from public.google_contact_mappings m where m.company_id=p_company_id
      and m.google_account_id=v_session.google_account_id and m.source='contacts' and m.resource_name=v_resource and m.contact_id is not null) then 'linked'
      when v_has_duplicate then 'possible_duplicate' else 'new' end;
    v_search:=lower(concat_ws(' ',v_person->>'display_name',
      (select string_agg(e.value,' ') from jsonb_array_elements_text(coalesce(v_person->'emails','[]'::jsonb)) as e(value)),
      (select string_agg(p.value,' ') from jsonb_array_elements_text(coalesce(v_person->'phones','[]'::jsonb)) as p(value))));
    insert into public.google_contact_import_items(session_id,company_id,google_account_id,source,resource_name,person_snapshot,search_text,situation)
    values(v_session.id,v_session.company_id,v_session.google_account_id,'contacts',v_resource,v_person,v_search,v_situation)
    on conflict(session_id,resource_name) do nothing;
    get diagnostics v_rows=row_count;
    v_inserted:=v_inserted+v_rows;
  end loop;
  update public.google_contact_import_sessions set
    scanned_count=scanned_count+p_found_count,google_total_count=coalesce(google_total_count,p_total_found_count),
    eligible_count=eligible_count+v_inserted,no_phone_count=no_phone_count+coalesce(p_no_phone_count,0),
    invalid_phone_count=invalid_phone_count+coalesce(p_invalid_phone_count,0),
    page_token_encrypted=case when p_done then null else p_next_page_token_encrypted end,
    next_sync_token_encrypted=case when p_done then p_next_sync_token_encrypted else next_sync_token_encrypted end,
    phase=case when p_done then 'selection' else 'snapshot' end,
    status=case when p_done then 'awaiting_selection' else 'queued' end,
    lease_id=null,lease_expires_at=null,error_code=null,attempt_count=0,next_attempt_at=now(),updated_at=now()
  where id=v_session.id;
  update public.google_contact_sync_states set status=case when sync_token_encrypted is null then 'pending' else 'ready' end,
    lease_id=null,lease_expires_at=null,updated_at=now()
  where company_id=p_company_id and google_account_id=v_session.google_account_id and source='contacts' and lease_id=p_lease_id;
  return jsonb_build_object('scanned',p_found_count,'eligible',v_inserted,'noPhone',coalesce(p_no_phone_count,0),
    'invalidPhone',coalesce(p_invalid_phone_count,0),'done',p_done);
end $$;

create or replace function public.set_google_contacts_import_selection(
  p_session_id uuid,p_company_id uuid,p_actor_id uuid,p_operation text,p_resource_names text[],p_filter jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_session public.google_contact_import_sessions%rowtype; v_count integer:=0; v_query text; v_filter jsonb;
begin
  select s.* into v_session from public.google_contact_import_sessions s join public.google_contacts_accounts a
    on a.id=s.google_account_id and a.company_id=s.company_id
  where s.id=p_session_id and s.company_id=p_company_id and s.actor_id=p_actor_id and a.connected_by=p_actor_id
    and a.is_active and s.source='contacts' and s.status='awaiting_selection' and s.phase='selection'
  for update of s;
  if not found then raise exception using errcode='42501',message='selection unavailable'; end if;
  if p_operation not in ('page','filtered','all','clear') then raise exception using errcode='22023',message='invalid selection operation'; end if;
  if p_operation='page' then
    if p_resource_names is null or cardinality(p_resource_names)>100 or exists(
      select 1 from unnest(p_resource_names) as names(value) where names.value !~ '^people/[A-Za-z0-9_-]{1,200}$'
    ) then raise exception using errcode='22023',message='invalid page selection'; end if;
    if coalesce((p_filter->>'selected')::boolean,false) then
      update public.google_contact_import_items set selected=true,updated_at=now()
      where session_id=v_session.id and resource_name=any(p_resource_names) and situation<>'ignored';
    else
      update public.google_contact_import_items set selected=false,updated_at=now()
      where session_id=v_session.id and resource_name=any(p_resource_names);
    end if;
  elsif p_operation='filtered' or p_operation='all' then
    v_filter:=case when p_operation='all' then '{}'::jsonb else coalesce(p_filter,'{}'::jsonb) end;
    v_query:=left(lower(btrim(coalesce(v_filter->>'query',''))),120);
    update public.google_contact_import_items i set selected=true,updated_at=now()
    where i.session_id=v_session.id and i.situation<>'ignored'
      and (v_query='' or i.search_text like '%'||v_query||'%')
      and (not (v_filter ? 'hasPhone') or (jsonb_array_length(coalesce(i.person_snapshot->'phones','[]'::jsonb))>0)=((v_filter->>'hasPhone')::boolean))
      and (not (v_filter ? 'hasEmail') or (jsonb_array_length(coalesce(i.person_snapshot->'emails','[]'::jsonb))>0)=((v_filter->>'hasEmail')::boolean))
      and (not coalesce((v_filter->>'noName')::boolean,false) or coalesce((i.person_snapshot->>'has_name')::boolean,false)=false)
      and (not (v_filter ? 'situation') or i.situation=v_filter->>'situation');
    if v_filter is not null then update public.google_contact_import_sessions set selection_filter=v_filter where id=v_session.id; end if;
  elsif p_operation='clear' then
    update public.google_contact_import_items set selected=false,updated_at=now() where session_id=v_session.id;
    update public.google_contact_import_sessions set selection_filter='{}'::jsonb where id=v_session.id;
  end if;
  select count(*) into v_count from public.google_contact_import_items where session_id=v_session.id and selected;
  update public.google_contact_import_sessions set selected_count=v_count,updated_at=now() where id=v_session.id;
  return jsonb_build_object('selected',v_count);
end $$;

create or replace function public.confirm_google_contacts_import_session(
  p_session_id uuid,p_company_id uuid,p_actor_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.google_contact_import_sessions%rowtype; v_count integer;
begin
  select s.* into v from public.google_contact_import_sessions s join public.google_contacts_accounts a
    on a.id=s.google_account_id and a.company_id=s.company_id
  where s.id=p_session_id and s.company_id=p_company_id and s.actor_id=p_actor_id and a.connected_by=p_actor_id
    and a.is_active and s.source='contacts' and s.status='awaiting_selection' and s.phase='selection'
  for update of s;
  if not found then raise exception using errcode='42501',message='selection unavailable'; end if;
  select count(*) into v_count from public.google_contact_import_items i where i.session_id=v.id and i.selected and i.situation<>'ignored';
  if v_count=0 then raise exception using errcode='22023',message='no eligible selected contacts'; end if;
  update public.google_contact_import_sessions set phase='import',status='queued',selected_count=v_count,pending_count=v_count,
    next_attempt_at=now(),updated_at=now() where id=v.id;
  return jsonb_build_object('confirmed',true,'selected',v_count,'status','queued');
end $$;

create or replace function public.list_google_contacts_import_preview(
  p_session_id uuid,p_company_id uuid,p_actor_id uuid,p_filter jsonb,p_limit integer,p_offset integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.google_contact_import_sessions%rowtype; v_query text; v_total bigint; v_rows jsonb;
begin
  if p_limit not in (25,50,100) or p_offset<0 or p_offset>10000000 then raise exception using errcode='22023',message='invalid preview page'; end if;
  select s.* into v from public.google_contact_import_sessions s join public.google_contacts_accounts a
    on a.id=s.google_account_id and a.company_id=s.company_id
  where s.id=p_session_id and s.company_id=p_company_id and s.actor_id=p_actor_id and a.connected_by=p_actor_id
    and a.is_active and s.source='contacts'
  for share of s;
  if not found then raise exception using errcode='42501',message='preview unavailable'; end if;
  if v.phase='snapshot' then raise exception using errcode='55000',message='snapshot is not ready'; end if;
  v_query:=left(lower(btrim(coalesce(p_filter->>'query',''))),120);
  select count(*) into v_total from public.google_contact_import_items i where i.session_id=v.id
    and (v_query='' or i.search_text like '%'||v_query||'%')
    and (not (p_filter ? 'hasPhone') or (jsonb_array_length(coalesce(i.person_snapshot->'phones','[]'::jsonb))>0)=((p_filter->>'hasPhone')::boolean))
    and (not (p_filter ? 'hasEmail') or (jsonb_array_length(coalesce(i.person_snapshot->'emails','[]'::jsonb))>0)=((p_filter->>'hasEmail')::boolean))
    and (not coalesce((p_filter->>'noName')::boolean,false) or coalesce((i.person_snapshot->>'has_name')::boolean,false)=false)
    and (not (p_filter ? 'situation') or i.situation=p_filter->>'situation');
  select coalesce(jsonb_agg(jsonb_build_object('resourceName',i.resource_name,'name',i.person_snapshot->>'display_name',
    'phones',i.person_snapshot->'phones','emails',i.person_snapshot->'emails','hasName',coalesce((i.person_snapshot->>'has_name')::boolean,false),
    'situation',i.situation,'selected',i.selected) order by i.created_at,i.id),'[]'::jsonb) into v_rows
  from (select * from public.google_contact_import_items i where i.session_id=v.id
      and (v_query='' or i.search_text like '%'||v_query||'%')
      and (not (p_filter ? 'hasPhone') or (jsonb_array_length(coalesce(i.person_snapshot->'phones','[]'::jsonb))>0)=((p_filter->>'hasPhone')::boolean))
      and (not (p_filter ? 'hasEmail') or (jsonb_array_length(coalesce(i.person_snapshot->'emails','[]'::jsonb))>0)=((p_filter->>'hasEmail')::boolean))
      and (not coalesce((p_filter->>'noName')::boolean,false) or coalesce((i.person_snapshot->>'has_name')::boolean,false)=false)
      and (not (p_filter ? 'situation') or i.situation=p_filter->>'situation')
      order by i.created_at,i.id limit p_limit offset p_offset) i;
  return jsonb_build_object('session',jsonb_build_object('id',v.id,'source',v.source,'status',v.status,'phase',v.phase,'scanned',v.scanned_count,
    'totalFound',v.google_total_count,'eligible',v.eligible_count,'noPhone',v.no_phone_count,'invalidPhone',v.invalid_phone_count,
    'selected',v.selected_count,'imported',v.imported_count,'linked',v.linked_count,'ignored',v.ignored_count,
    'conflicts',v.conflict_count,'pending',v.pending_count,'errors',v.error_count,'startedAt',v.created_at,'finishedAt',v.finished_at,
    'alreadyLinked',(select count(*) from public.google_contact_import_items where session_id=v.id and situation='linked'),
    'possibleDuplicates',(select count(*) from public.google_contact_import_items where session_id=v.id and situation='possible_duplicate')),
    'filteredCount',v_total,'rows',v_rows,'pageSize',p_limit,'offset',p_offset);
end $$;

create or replace function public.process_google_contacts_import_batch(
  p_session_id uuid,p_company_id uuid,p_actor_id uuid,p_lease_id uuid,p_category_id uuid,p_limit integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_session public.google_contact_import_sessions%rowtype; v_item public.google_contact_import_items%rowtype;
  v_mapping public.google_contact_mappings%rowtype; v_contact_id uuid; v_name text; v_email text; v_phone text; v_pos integer;
  v_result text; v_dup boolean; v_sqlstate text; v_started timestamptz; v_count integer:=0; v_imported integer:=0; v_linked integer:=0;
  v_ignored integer:=0; v_conflicts integer:=0; v_errors integer:=0; v_pending integer; v_next timestamptz;
begin
  if p_limit not in (25,50,100) then raise exception using errcode='22023',message='invalid batch size'; end if;
  select s.* into v_session from public.google_contact_import_sessions s
  join public.google_contacts_accounts a on a.id=s.google_account_id and a.company_id=s.company_id
  where s.id=p_session_id and s.company_id=p_company_id and s.actor_id=p_actor_id and a.connected_by=p_actor_id and a.is_active
    and s.status='running' and s.phase='import' and s.lease_id=p_lease_id and s.lease_expires_at>now()
  for update;
  if not found then raise exception using errcode='40001',message='import lease lost'; end if;
  if not exists(select 1 from public.google_contacts_accounts a where a.id=v_session.google_account_id
    and a.company_id=p_company_id and a.connected_by=p_actor_id and a.is_active
    and case when v_session.source='contacts' then 'https://www.googleapis.com/auth/contacts'=any(a.granted_scopes)
      else 'https://www.googleapis.com/auth/contacts.other.readonly'=any(a.granted_scopes) end) then
    raise exception using errcode='42501',message='Google Contacts permission unavailable';
  end if;
  if not exists(select 1 from public.crm_contact_categories c where c.id=p_category_id and c.company_id=p_company_id and c.is_active) then
    raise exception using errcode='23503',message='category unavailable';
  end if;
  v_started:=clock_timestamp();
  for v_item in select i.* from public.google_contact_import_items i
    where i.session_id=v_session.id and i.company_id=p_company_id and i.selected and i.status in ('pending','retry') and i.next_attempt_at<=now()
    order by i.created_at,i.id for update skip locked limit p_limit
  loop
    v_count:=v_count+1; update public.google_contact_import_items set status='pending',attempts=attempts+1,updated_at=now() where id=v_item.id;
    begin
      select m.* into v_mapping from public.google_contact_mappings m
      where m.company_id=p_company_id and m.google_account_id=v_session.google_account_id and m.source=v_session.source and m.resource_name=v_item.resource_name
      for update;
      if found and v_mapping.suppressed then
        v_result:='ignored';
      elsif found and v_mapping.contact_id is not null then
        update public.google_contact_mappings set last_seen_at=now(),updated_at=now() where id=v_mapping.id;
        v_result:='linked';
      elsif coalesce((v_item.person_snapshot->>'removed')::boolean,false) then
        v_result:='ignored';
      elsif not exists(select 1 from jsonb_array_elements_text(coalesce(v_item.person_snapshot->'phones','[]'::jsonb)) as ph(value)
        where length(regexp_replace(ph.value,'\D','','g')) between 7 and 15) then
        v_result:='ignored';
      else
        v_name:=left(coalesce(nullif(btrim(v_item.person_snapshot->>'display_name'),''),nullif(v_item.person_snapshot->'emails'->>0,''),'Contato sem nome'),180);
        v_dup:=false;
        for v_email in select jsonb_array_elements_text(coalesce(v_item.person_snapshot->'emails','[]'::jsonb)) loop
          if exists(select 1 from public.crm_contact_methods m where m.company_id=p_company_id and m.kind='email' and m.normalized_value=lower(btrim(v_email))) then v_dup:=true; end if;
        end loop;
        for v_phone in select jsonb_array_elements_text(coalesce(v_item.person_snapshot->'phones','[]'::jsonb)) loop
          if exists(select 1 from public.crm_contact_methods m where m.company_id=p_company_id and m.kind='phone' and m.normalized_value=regexp_replace(v_phone,'\D','','g')) then v_dup:=true; end if;
        end loop;
        insert into public.crm_contacts(company_id,created_by,category_id,display_name,organization_name,responsible_name,job_title,department,
          visibility,source,sync_preference,sync_status,version,updated_at)
        values(p_company_id,p_actor_id,p_category_id,v_name,nullif(left(v_item.person_snapshot->>'organization_name',180),''),
          nullif(left(v_item.person_snapshot->>'responsible_name',180),''),nullif(left(v_item.person_snapshot->>'job_title',120),''),
          nullif(left(v_item.person_snapshot->>'department',120),''),'private','google','local_only','local_only',1,now())
        returning id into v_contact_id;
        v_pos:=0;
        for v_email in select jsonb_array_elements_text(coalesce(v_item.person_snapshot->'emails','[]'::jsonb)) loop
          insert into public.crm_contact_methods(company_id,contact_id,kind,value,normalized_value,label,is_primary,is_whatsapp,is_google_managed,position)
          values(p_company_id,v_contact_id,'email',left(v_email,254),lower(btrim(v_email)),'',v_pos=0,false,true,v_pos);
          v_pos:=v_pos+1;
        end loop;
        v_pos:=0;
        for v_phone in select jsonb_array_elements_text(coalesce(v_item.person_snapshot->'phones','[]'::jsonb)) loop
          insert into public.crm_contact_methods(company_id,contact_id,kind,value,normalized_value,label,is_primary,is_whatsapp,is_google_managed,position)
          values(p_company_id,v_contact_id,'phone',left(v_phone,80),regexp_replace(v_phone,'\D','','g'),'',v_pos=0,false,true,v_pos);
          v_pos:=v_pos+1;
        end loop;
        insert into public.google_contact_mappings(company_id,google_account_id,contact_id,source,resource_name,remote_etag,remote_update_time,
          base_snapshot,last_seen_at,last_synced_local_version,sync_enabled,suppressed,updated_at)
        values(p_company_id,v_session.google_account_id,v_contact_id,v_session.source,v_item.resource_name,
          nullif(v_item.person_snapshot->>'etag',''),nullif(v_item.person_snapshot->>'source_updated_at','')::timestamptz,
          v_item.person_snapshot,now(),1,false,false,now())
        on conflict(google_account_id,source,resource_name) do update set contact_id=excluded.contact_id,last_seen_at=excluded.last_seen_at,
          updated_at=excluded.updated_at where public.google_contact_mappings.contact_id is null and not public.google_contact_mappings.suppressed;
        if not found then raise exception using errcode='40001',message='mapping race'; end if;
        v_result:=case when v_dup then 'conflict' else 'imported' end;
      end if;
      update public.google_contact_import_items set status=v_result,error_code=null,updated_at=now() where id=v_item.id;
      if v_result='imported' then v_imported:=v_imported+1;
      elsif v_result='conflict' then v_imported:=v_imported+1;v_conflicts:=v_conflicts+1;
      elsif v_result='linked' then v_linked:=v_linked+1;
      else v_ignored:=v_ignored+1; end if;
    exception when others then
      get stacked diagnostics v_sqlstate=returned_sqlstate;
      if v_sqlstate like '08%' or v_sqlstate in ('40001','40P01','53300','55P03','57P01','57P02','57P03') then
        update public.google_contact_import_items set status=case when attempts<5 then 'retry' else 'error' end,
          error_code=case when attempts<5 then 'database_temporary' else 'database_rejected' end,
          next_attempt_at=now()+make_interval(secs=>least(300,(2::integer^least(attempts,8))*5)),updated_at=now() where id=v_item.id returning status into v_result;
      else
        update public.google_contact_import_items set status='error',error_code='database_rejected',updated_at=now() where id=v_item.id;
        v_result:='error';
      end if;
      if v_result='error' then v_errors:=v_errors+1; end if;
    end;
    exit when clock_timestamp()>v_started+interval '15 seconds';
  end loop;
  update public.google_contact_import_sessions set imported_count=imported_count+v_imported,linked_count=linked_count+v_linked,
    ignored_count=ignored_count+v_ignored,conflict_count=conflict_count+v_conflicts,error_count=error_count+v_errors,
    pending_count=greatest(0,pending_count-v_imported-v_linked-v_ignored-v_conflicts-v_errors),updated_at=now()
  where id=v_session.id;
  select count(*),min(i.next_attempt_at) into v_pending,v_next from public.google_contact_import_items i
  where i.session_id=v_session.id and i.selected and i.status in ('pending','retry');
  if v_pending=0 then
    update public.google_contact_import_sessions set status=case when error_count+v_errors>0 or conflict_count+v_conflicts>0 then 'partial' else 'completed' end,
      pending_count=0,lease_id=null,lease_expires_at=null,finished_at=now(),updated_at=now() where id=v_session.id;
  else
    update public.google_contact_import_sessions set status='queued',pending_count=v_pending,next_attempt_at=coalesce(v_next,now()),
      lease_id=null,lease_expires_at=null,updated_at=now() where id=v_session.id;
  end if;
  update public.google_contact_sync_states set status=case when sync_token_encrypted is null then 'pending' else 'ready' end,
    lease_id=null,lease_expires_at=null,updated_at=now()
  where company_id=p_company_id and google_account_id=v_session.google_account_id and source=v_session.source and lease_id=p_lease_id;
  return jsonb_build_object('processed',v_count,'imported',v_imported,'linked',v_linked,'ignored',v_ignored,
    'conflicts',v_conflicts,'errors',v_errors,'pending',v_pending,'retryAt',v_next,
    'durationMs',greatest(0,round(extract(epoch from clock_timestamp()-v_started)*1000)::integer));
end $$;

create or replace function public.record_google_contacts_import_failure(
  p_session_id uuid,p_company_id uuid,p_actor_id uuid,p_lease_id uuid,p_code text,p_retry_seconds integer,p_permanent boolean default false
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.google_contact_import_sessions%rowtype; v_status text;
begin
  select s.* into v from public.google_contact_import_sessions s join public.google_contacts_accounts a
    on a.id=s.google_account_id and a.company_id=s.company_id
  where s.id=p_session_id and s.company_id=p_company_id and s.actor_id=p_actor_id and a.connected_by=p_actor_id
    and s.status='running' and s.lease_id=p_lease_id for update of s;
  if not found then raise exception using errcode='40001',message='import lease lost'; end if;
  v_status:=case when p_permanent or v.attempt_count>=4 then 'failed' else 'queued' end;
  update public.google_contact_import_sessions set status=v_status,attempt_count=attempt_count+1,
    error_code=case when p_code in ('google_quota_limited','google_temporary_failure','google_page_expired','google_permission_required','reauthorization_required') then p_code else 'google_snapshot_failed' end,
    next_attempt_at=now()+make_interval(secs=>greatest(1,least(p_retry_seconds,900))),
    lease_id=null,lease_expires_at=null,finished_at=case when v_status='failed' then now() else null end,updated_at=now()
  where id=v.id;
  update public.google_contact_sync_states set status=case when sync_token_encrypted is null then 'pending' else 'ready' end,
    lease_id=null,lease_expires_at=null,updated_at=now()
  where company_id=p_company_id and google_account_id=v.google_account_id and source=v.source and lease_id=p_lease_id;
  return jsonb_build_object('status',v_status,'attempt',v.attempt_count+1);
end $$;

create or replace function public.control_google_contacts_import_session(
  p_session_id uuid,p_company_id uuid,p_actor_id uuid,p_action text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.google_contact_import_sessions%rowtype; v_count integer:=0;
begin
  select * into v from public.google_contact_import_sessions s where s.id=p_session_id and s.company_id=p_company_id and s.actor_id=p_actor_id
    and exists(select 1 from public.google_contacts_accounts a where a.id=s.google_account_id and a.company_id=s.company_id and a.connected_by=p_actor_id)
  for update;
  if not found then return jsonb_build_object('ok',false,'reason','not_found'); end if;
  if p_action='pause' and v.status in ('queued','running') then
    update public.google_contact_import_sessions set status='paused',lease_id=null,lease_expires_at=null,updated_at=now() where id=v.id;
  elsif p_action='resume' and v.status='paused' then
    update public.google_contact_import_sessions set status='queued',next_attempt_at=now(),lease_id=null,lease_expires_at=null,updated_at=now() where id=v.id;
  elsif p_action='cancel' and v.status in ('queued','running','paused','awaiting_selection') then
    update public.google_contact_import_items set status='cancelled',updated_at=now() where session_id=v.id and status in ('pending','retry');
    update public.google_contact_import_sessions set status='cancelled',pending_count=0,lease_id=null,lease_expires_at=null,finished_at=now(),updated_at=now() where id=v.id;
  elsif p_action='retry_failures' and v.status in ('partial','failed') then
    update public.google_contact_import_items set status='pending',attempts=0,error_code=null,next_attempt_at=now(),updated_at=now()
      where session_id=v.id and selected and status='error'; get diagnostics v_count=row_count;
    update public.google_contact_import_sessions set status='queued',phase='import',pending_count=pending_count+v_count,
      error_count=greatest(0,error_count-v_count),attempt_count=0,error_code=null,next_attempt_at=now(),finished_at=null,updated_at=now() where id=v.id;
  else
    return jsonb_build_object('ok',false,'reason','invalid_transition');
  end if;
  if v.lease_id is not null then
    update public.google_contact_sync_states set status=case when sync_token_encrypted is null then 'pending' else 'ready' end,
      lease_id=null,lease_expires_at=null,updated_at=now()
    where company_id=v.company_id and google_account_id=v.google_account_id and source=v.source and lease_id=v.lease_id;
  end if;
  return jsonb_build_object('ok',true,'status',case when p_action='pause' then 'paused' when p_action='resume' or p_action='retry_failures' then 'queued' else 'cancelled' end,'requeued',v_count);
end $$;

create or replace function public.reset_google_contacts_import_snapshot(
  p_session_id uuid,p_company_id uuid,p_actor_id uuid,p_lease_id uuid
) returns boolean language plpgsql security definer set search_path = '' as $$
declare v public.google_contact_import_sessions%rowtype;
begin
  select s.* into v from public.google_contact_import_sessions s join public.google_contacts_accounts a
    on a.id=s.google_account_id and a.company_id=s.company_id
  where s.id=p_session_id and s.company_id=p_company_id and s.actor_id=p_actor_id and a.connected_by=p_actor_id
    and s.status='running' and s.phase='snapshot' and s.lease_id=p_lease_id for update of s;
  if not found then return false; end if;
  delete from public.google_contact_import_items where session_id=v.id;
  update public.google_contact_import_sessions set page_token_encrypted=null,next_sync_token_encrypted=null,
    scanned_count=0,google_total_count=null,eligible_count=0,no_phone_count=0,invalid_phone_count=0,
    selected_count=0,pending_count=0,phase='snapshot',status='queued',attempt_count=0,error_code=null,
    lease_id=null,lease_expires_at=null,updated_at=now() where id=v.id;
  update public.google_contact_sync_states set status=case when sync_token_encrypted is null then 'pending' else 'ready' end,
    lease_id=null,lease_expires_at=null,updated_at=now() where company_id=v.company_id and google_account_id=v.google_account_id and source=v.source and lease_id=p_lease_id;
  return true;
end $$;

revoke all on function public.claim_google_contacts_import_session(uuid,uuid,uuid,uuid,integer) from public,anon,authenticated;
revoke all on function public.checkpoint_google_contacts_import_page(uuid,uuid,uuid,uuid,jsonb,text,text,boolean,integer,integer,integer,integer) from public,anon,authenticated;
revoke all on function public.set_google_contacts_import_selection(uuid,uuid,uuid,text,text[],jsonb) from public,anon,authenticated;
revoke all on function public.confirm_google_contacts_import_session(uuid,uuid,uuid) from public,anon,authenticated;
revoke all on function public.list_google_contacts_import_preview(uuid,uuid,uuid,jsonb,integer,integer) from public,anon,authenticated;
revoke all on function public.process_google_contacts_import_batch(uuid,uuid,uuid,uuid,uuid,integer) from public,anon,authenticated;
revoke all on function public.record_google_contacts_import_failure(uuid,uuid,uuid,uuid,text,integer,boolean) from public,anon,authenticated;
revoke all on function public.control_google_contacts_import_session(uuid,uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.reset_google_contacts_import_snapshot(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.claim_google_contacts_import_session(uuid,uuid,uuid,uuid,integer) to service_role;
grant execute on function public.checkpoint_google_contacts_import_page(uuid,uuid,uuid,uuid,jsonb,text,text,boolean,integer,integer,integer,integer) to service_role;
grant execute on function public.set_google_contacts_import_selection(uuid,uuid,uuid,text,text[],jsonb) to service_role;
grant execute on function public.confirm_google_contacts_import_session(uuid,uuid,uuid) to service_role;
grant execute on function public.list_google_contacts_import_preview(uuid,uuid,uuid,jsonb,integer,integer) to service_role;
grant execute on function public.process_google_contacts_import_batch(uuid,uuid,uuid,uuid,uuid,integer) to service_role;
grant execute on function public.record_google_contacts_import_failure(uuid,uuid,uuid,uuid,text,integer,boolean) to service_role;
grant execute on function public.control_google_contacts_import_session(uuid,uuid,uuid,text) to service_role;
grant execute on function public.reset_google_contacts_import_snapshot(uuid,uuid,uuid,uuid) to service_role;

commit;
