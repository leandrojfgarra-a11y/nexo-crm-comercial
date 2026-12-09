-- Etapa 10.09S.5C.4F: substitui a RPC de edição com validação transacional do histórico Google.
-- Não altera tabelas, políticas ou grants de dados; não aplicar em produção sem autorização separada.
begin;

create or replace function public.save_crm_contact_bundle(
  p_contact_id uuid, p_display_name text, p_organization_name text, p_responsible_name text,
  p_job_title text, p_department text, p_notes text, p_category_id uuid,
  p_is_favorite boolean, p_visibility text, p_sync_preference text,
  p_methods jsonb, p_tags text[], p_link_type text, p_link_id uuid
) returns uuid
language plpgsql security definer set search_path=pg_catalog,public,auth
as $$
declare
  v_company uuid := public.current_crm_company_id();
  v_user uuid := auth.uid();
  v_contact uuid;
  v_method jsonb;
  v_tag text;
  v_tag_id uuid;
  v_kind text;
  v_value text;
  v_normalized text;
  v_primary_count integer := 0;
  v_method_count integer := 0;
  v_google_account uuid;
  v_existing public.crm_contacts%rowtype;
begin
  if v_user is null or v_company is null or not coalesce(public.is_crm_admin(),false) then
    raise exception 'not authorized' using errcode='42501';
  end if;
  if not exists (
    select 1
      from public.crm_company_members m
      join public.crm_companies c on c.id=m.company_id and c.active
      join auth.users u on u.id=m.user_id
     where m.user_id=v_user and m.company_id=v_company and m.active
       and m.role in ('owner','admin')
       and coalesce(u.raw_app_meta_data->>'crm_admin','false')='true'
  ) then raise exception 'not authorized' using errcode='42501'; end if;
  -- Serialize with membership/company deactivation so authorization remains valid through commit.
  perform 1
    from public.crm_company_members m
    join public.crm_companies c on c.id=m.company_id and c.active
   where m.user_id=v_user and m.company_id=v_company and m.active and m.role in ('owner','admin')
   for share of m,c;
  if not found then raise exception 'not authorized' using errcode='42501'; end if;
  -- A SECURITY DEFINER owner subject to user-scoped RLS cannot prove company-wide history absence.
  if to_regclass('public.google_contact_mappings') is null
     or to_regclass('public.google_contact_sync_queue') is null
     or to_regclass('public.crm_contact_methods') is null
     or not has_table_privilege(current_user,'public.google_contact_mappings','SELECT')
     or not has_table_privilege(current_user,'public.google_contact_sync_queue','SELECT')
     or not has_table_privilege(current_user,'public.crm_contact_methods','SELECT')
     or not exists (
       select 1 from pg_catalog.pg_roles r
        where r.rolname=current_user
          and (r.rolsuper or r.rolbypassrls or not exists (
            select 1 from pg_catalog.pg_class c
            join pg_catalog.pg_namespace n on n.oid=c.relnamespace
             where n.nspname='public'
               and c.relname=any(array['google_contact_mappings','google_contact_sync_queue','crm_contact_methods'])
               and (c.relowner<>r.oid or c.relforcerowsecurity)
          ))
     ) then
    raise exception 'contacts_history_unavailable' using errcode='P0C06';
  end if;
  if length(btrim(coalesce(p_display_name,''))) not between 1 and 180 then raise exception 'invalid contact name'; end if;
  if length(coalesce(p_notes,'')) > 10000 or length(coalesce(p_organization_name,'')) > 180
     or length(coalesce(p_responsible_name,'')) > 180 or length(coalesce(p_job_title,'')) > 120
     or length(coalesce(p_department,'')) > 120 then raise exception 'contact field too long'; end if;
  if p_visibility not in ('private','company') or p_sync_preference not in ('local_only','bidirectional') then raise exception 'invalid contact option'; end if;
  if not exists(select 1 from public.crm_contact_categories c where c.id=p_category_id and c.company_id=v_company and c.is_active) then raise exception 'invalid contact category' using errcode='P0C05'; end if;
  if p_sync_preference='bidirectional' then
    select a.id into v_google_account from public.google_contacts_accounts a
      where a.company_id=v_company and a.connected_by=v_user and a.is_active and a.status in ('connected','partial')
        and 'https://www.googleapis.com/auth/contacts'=any(a.granted_scopes) order by a.authorized_at desc limit 1;
    if v_google_account is null then raise exception 'contacts_write_authorization_required'; end if;
    
  end if;
  if jsonb_typeof(coalesce(p_methods,'[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_methods,'[]'::jsonb)) > 40 then raise exception 'invalid contact methods'; end if;
  if cardinality(coalesce(p_tags,'{}'::text[])) > 20 then raise exception 'too many contact tags'; end if;

  for v_method in select value from jsonb_array_elements(coalesce(p_methods,'[]'::jsonb)) loop
    v_kind := v_method->>'kind'; v_value := btrim(coalesce(v_method->>'value',''));
    if v_value = '' then continue; end if;
    v_method_count := v_method_count + 1;
    if v_kind not in ('phone','email') or length(v_value)>254 then raise exception 'invalid contact method'; end if;
    if v_kind='email' then
      v_normalized := lower(v_value);
      if v_normalized !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' then raise exception 'invalid email'; end if;
      if coalesce((v_method->>'is_whatsapp')::boolean,false) then raise exception 'whatsapp requires a phone'; end if;
    else
      v_normalized := regexp_replace(v_value,'[^0-9]','','g');
      if length(v_normalized) not between 7 and 15 then raise exception 'invalid phone'; end if;
    end if;
    if coalesce((v_method->>'is_primary')::boolean,false) then v_primary_count := v_primary_count + 1; end if;
    if coalesce((v_method->>'label'),'') <> '' and length(v_method->>'label')>40 then raise exception 'invalid method label'; end if;
  end loop;
  if v_primary_count > 2 then raise exception 'too many primary methods'; end if;

  if p_link_type is not null and p_link_id is not null then
    if p_link_type='customer' and not exists(select 1 from public.customers where id=p_link_id and company_id=v_company) then raise exception 'invalid customer link' using errcode='P0C05'; end if;
    if p_link_type='lead' and not exists(select 1 from public.leads where id=p_link_id and company_id=v_company) then raise exception 'invalid lead link' using errcode='P0C05'; end if;
    if p_link_type='accountant' and not exists(select 1 from public.accountants where id=p_link_id and company_id=v_company) then raise exception 'invalid accountant link' using errcode='P0C05'; end if;
    if p_link_type not in ('customer','lead','accountant') then raise exception 'invalid commercial link' using errcode='P0C05'; end if;
  elsif p_link_type is not null or p_link_id is not null then raise exception 'incomplete commercial link' using errcode='P0C05'; end if;

  if p_contact_id is null then
    insert into public.crm_contacts(company_id,created_by,category_id,display_name,organization_name,responsible_name,job_title,department,notes,is_favorite,visibility,sync_preference,sync_status)
    values(v_company,v_user,p_category_id,btrim(p_display_name),nullif(btrim(p_organization_name),''),nullif(btrim(p_responsible_name),''),nullif(btrim(p_job_title),''),nullif(btrim(p_department),''),nullif(btrim(p_notes),''),coalesce(p_is_favorite,false),p_visibility,p_sync_preference,case when p_sync_preference='bidirectional' then 'pending' else 'local_only' end)
    returning id into v_contact;
  else
    -- Lock the tenant-scoped contact first. Its composite FK row lock blocks new mapping/queue references until commit.
    select c.* into v_existing
      from public.crm_contacts c
     where c.id=p_contact_id and c.company_id=v_company and c.deleted_at is null
       and (c.created_by=v_user or c.visibility='company')
     for update;
    if not found then raise exception 'contact not found' using errcode='P0C04'; end if;

    -- Lock linked Google rows in stable order. Queue claims or worker updates serialize on these rows.
    perform m.id from public.google_contact_mappings m
     where m.company_id=v_company and m.contact_id=p_contact_id order by m.id for update;
    perform q.id from public.google_contact_sync_queue q
     where q.company_id=v_company and q.contact_id=p_contact_id order by q.id for update;
    if exists(select 1 from public.google_contact_sync_queue q
       where q.company_id=v_company and q.contact_id=p_contact_id and q.status='processing') then
      raise exception 'contact_sync_in_progress' using errcode='P0C02';
    end if;

    if p_sync_preference='local_only' then
      if v_existing.sync_preference<>'local_only' or v_existing.source='google'
         or exists(select 1 from public.google_contact_mappings m where m.company_id=v_company and m.contact_id=p_contact_id)
         or exists(select 1 from public.google_contact_sync_queue q where q.company_id=v_company and q.contact_id=p_contact_id)
         or exists(select 1 from public.crm_contact_methods cm where cm.company_id=v_company and cm.contact_id=p_contact_id and cm.is_google_managed) then
        raise exception 'contact_google_history_conflict' using errcode='P0C01';
      end if;
    else
      if exists(select 1 from public.google_contact_mappings m
        where m.company_id=v_company and m.contact_id=p_contact_id and m.source='other_contacts') then
        raise exception 'contact_google_read_only' using errcode='P0C03';
      end if;
      if exists(select 1 from public.google_contact_mappings m
        where m.company_id=v_company and m.contact_id=p_contact_id and m.google_account_id<>v_google_account) then
        raise exception 'contact_google_history_conflict' using errcode='P0C01';
      end if;
      if exists(select 1 from public.google_contact_mappings m
        where m.company_id=v_company and m.contact_id=p_contact_id and m.google_account_id=v_google_account
          and (m.source<>'contacts' or not m.sync_enabled or m.suppressed)) then
        raise exception 'contact_google_history_conflict' using errcode='P0C01';
      end if;
      if v_existing.source='google' and not exists(select 1 from public.google_contact_mappings m
        where m.company_id=v_company and m.contact_id=p_contact_id and m.google_account_id=v_google_account
          and m.source='contacts' and m.sync_enabled and not m.suppressed) then
        raise exception 'contact_google_history_conflict' using errcode='P0C01';
      end if;
    end if;

    update public.crm_contacts set category_id=p_category_id,display_name=btrim(p_display_name),
      organization_name=nullif(btrim(p_organization_name),''),responsible_name=nullif(btrim(p_responsible_name),''),
      job_title=nullif(btrim(p_job_title),''),department=nullif(btrim(p_department),''),notes=nullif(btrim(p_notes),''),
      is_favorite=coalesce(p_is_favorite,false),visibility=p_visibility,sync_preference=p_sync_preference,
      sync_status=case when p_sync_preference='bidirectional' then 'pending' else 'local_only' end,
      version=version+1,updated_at=clock_timestamp()
    where id=p_contact_id and company_id=v_company and deleted_at is null
      and (created_by=v_user or visibility='company') returning id into v_contact;
    if v_contact is null then raise exception 'contact not found' using errcode='P0C04'; end if;
  end if;

  delete from public.crm_contact_methods where contact_id=v_contact and company_id=v_company;
  for v_method in select value from jsonb_array_elements(coalesce(p_methods,'[]'::jsonb)) loop
    v_kind := v_method->>'kind'; v_value := btrim(coalesce(v_method->>'value',''));
    if v_value='' then continue; end if;
    v_normalized := case when v_kind='email' then lower(v_value) else regexp_replace(v_value,'[^0-9]','','g') end;
    insert into public.crm_contact_methods(company_id,contact_id,kind,value,normalized_value,label,is_primary,is_whatsapp,is_google_managed,position)
    values(v_company,v_contact,v_kind,v_value,v_normalized,left(coalesce(v_method->>'label',''),40),coalesce((v_method->>'is_primary')::boolean,false),coalesce((v_method->>'is_whatsapp')::boolean,false),p_sync_preference='bidirectional',greatest(0,least(coalesce((v_method->>'position')::integer,0),50)));
  end loop;

  delete from public.crm_contact_tag_links where contact_id=v_contact and company_id=v_company;
  foreach v_tag in array coalesce(p_tags,'{}'::text[]) loop
    v_tag := btrim(v_tag);
    if v_tag='' then continue; end if;
    if length(v_tag)>40 then raise exception 'tag too long'; end if;
    insert into public.crm_contact_tags(company_id,name,normalized_name,created_by)
      values(v_company,v_tag,lower(v_tag),v_user)
      on conflict(company_id,normalized_name) do nothing
      returning id into v_tag_id;
    if v_tag_id is null then
      select id into v_tag_id from public.crm_contact_tags where company_id=v_company and normalized_name=lower(v_tag);
    end if;
    insert into public.crm_contact_tag_links(company_id,contact_id,tag_id) values(v_company,v_contact,v_tag_id)
      on conflict(contact_id,tag_id) do nothing;
  end loop;

  delete from public.crm_contact_links where contact_id=v_contact and company_id=v_company;
  if p_link_type='customer' then insert into public.crm_contact_links(company_id,contact_id,customer_id,created_by) values(v_company,v_contact,p_link_id,v_user); end if;
  if p_link_type='lead' then insert into public.crm_contact_links(company_id,contact_id,lead_id,created_by) values(v_company,v_contact,p_link_id,v_user); end if;
  if p_link_type='accountant' then insert into public.crm_contact_links(company_id,contact_id,accountant_id,created_by) values(v_company,v_contact,p_link_id,v_user); end if;

  if p_sync_preference='bidirectional' then
    insert into public.google_contact_sync_queue(company_id,google_account_id,contact_id,operation,local_version,created_by)
      values(v_company,v_google_account,v_contact,case when p_contact_id is null then 'create' else 'update' end,
        (select version from public.crm_contacts where id=v_contact and company_id=v_company),v_user)
      on conflict(google_account_id,contact_id,operation) where contact_id is not null and status in ('pending','processing','reconcile','failed')
      do update set local_version=excluded.local_version,status='pending',attempts=0,next_attempt_at=now(),processing_lease_id=null,processing_lease_expires_at=null,updated_at=now()
      where public.google_contact_sync_queue.status<>'processing';
    end if;
  return v_contact;
end
$$;
revoke all on function public.save_crm_contact_bundle(uuid,text,text,text,text,text,text,uuid,boolean,text,text,jsonb,text[],text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.save_crm_contact_bundle(uuid,text,text,text,text,text,text,uuid,boolean,text,text,jsonb,text[],text,uuid) to authenticated;

commit;
