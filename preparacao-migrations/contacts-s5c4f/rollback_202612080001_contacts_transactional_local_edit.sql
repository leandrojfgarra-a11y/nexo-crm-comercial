-- Rollback não destrutivo: restaura exatamente a função anterior da migration 202611300002.
-- Use somente após reverter a aplicação ao código que mantém o preflight anterior.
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
  v_remote_source text;
begin
  if v_user is null or not public.is_crm_admin() or v_company is null then raise exception 'not authorized'; end if;
  if length(btrim(coalesce(p_display_name,''))) not between 1 and 180 then raise exception 'invalid contact name'; end if;
  if length(coalesce(p_notes,'')) > 10000 or length(coalesce(p_organization_name,'')) > 180
     or length(coalesce(p_responsible_name,'')) > 180 or length(coalesce(p_job_title,'')) > 120
     or length(coalesce(p_department,'')) > 120 then raise exception 'contact field too long'; end if;
  if p_visibility not in ('private','company') or p_sync_preference not in ('local_only','bidirectional') then raise exception 'invalid contact option'; end if;
  if not exists(select 1 from public.crm_contact_categories c where c.id=p_category_id and c.company_id=v_company and c.is_active) then raise exception 'invalid contact category'; end if;
  if p_sync_preference='bidirectional' then
    select a.id into v_google_account from public.google_contacts_accounts a
      where a.company_id=v_company and a.connected_by=v_user and a.is_active and a.status in ('connected','partial')
        and 'https://www.googleapis.com/auth/contacts'=any(a.granted_scopes) order by a.authorized_at desc limit 1;
    if v_google_account is null then raise exception 'contacts_write_authorization_required'; end if;
    if p_contact_id is not null then
      select m.source into v_remote_source from public.google_contact_mappings m
        where m.company_id=v_company and m.google_account_id=v_google_account and m.contact_id=p_contact_id
          and m.sync_enabled and not m.suppressed limit 1;
      if exists(select 1 from public.google_contact_mappings m where m.company_id=v_company and m.contact_id=p_contact_id and m.source='other_contacts') then raise exception 'other_contacts_are_read_only'; end if;
    end if;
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
    if p_link_type='customer' and not exists(select 1 from public.customers where id=p_link_id and company_id=v_company) then raise exception 'invalid customer link'; end if;
    if p_link_type='lead' and not exists(select 1 from public.leads where id=p_link_id and company_id=v_company) then raise exception 'invalid lead link'; end if;
    if p_link_type='accountant' and not exists(select 1 from public.accountants where id=p_link_id and company_id=v_company) then raise exception 'invalid accountant link'; end if;
    if p_link_type not in ('customer','lead','accountant') then raise exception 'invalid commercial link'; end if;
  elsif p_link_type is not null or p_link_id is not null then raise exception 'incomplete commercial link'; end if;

  if p_contact_id is null then
    insert into public.crm_contacts(company_id,created_by,category_id,display_name,organization_name,responsible_name,job_title,department,notes,is_favorite,visibility,sync_preference,sync_status)
    values(v_company,v_user,p_category_id,btrim(p_display_name),nullif(btrim(p_organization_name),''),nullif(btrim(p_responsible_name),''),nullif(btrim(p_job_title),''),nullif(btrim(p_department),''),nullif(btrim(p_notes),''),coalesce(p_is_favorite,false),p_visibility,p_sync_preference,case when p_sync_preference='bidirectional' then 'pending' else 'local_only' end)
    returning id into v_contact;
  else
    if exists(select 1 from public.google_contact_sync_queue q where q.company_id=v_company and q.contact_id=p_contact_id and q.status='processing') then raise exception 'contact_sync_in_progress'; end if;
    update public.crm_contacts set category_id=p_category_id,display_name=btrim(p_display_name),
      organization_name=nullif(btrim(p_organization_name),''),responsible_name=nullif(btrim(p_responsible_name),''),
      job_title=nullif(btrim(p_job_title),''),department=nullif(btrim(p_department),''),notes=nullif(btrim(p_notes),''),
      is_favorite=coalesce(p_is_favorite,false),visibility=p_visibility,sync_preference=p_sync_preference,
      sync_status=case when p_sync_preference='bidirectional' then 'pending' else 'local_only' end,
      version=version+1,updated_at=now()
    where id=p_contact_id and company_id=v_company and deleted_at is null
      and (created_by=v_user or visibility='company') returning id into v_contact;
    if v_contact is null then raise exception 'contact not found'; end if;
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
  else
    update public.google_contact_sync_queue set status='cancelled',processing_lease_id=null,processing_lease_expires_at=null,updated_at=now()
      where contact_id=v_contact and company_id=v_company and status in ('pending','reconcile','failed');
    update public.google_contact_mappings set contact_id=null,suppressed=true,sync_enabled=false,updated_at=now()
      where contact_id=v_contact and company_id=v_company and source='contacts';
  end if;
  return v_contact;
end
$$;
revoke all on function public.save_crm_contact_bundle(uuid,text,text,text,text,text,text,uuid,boolean,text,text,jsonb,text[],text,uuid) from public,anon;
grant execute on function public.save_crm_contact_bundle(uuid,text,text,text,text,text,text,uuid,boolean,text,text,jsonb,text[],text,uuid) to authenticated;

commit;
