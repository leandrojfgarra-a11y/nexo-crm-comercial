-- Minimal PostgreSQL 17 fixture matching the applied Contacts/tenant contracts.
-- Run only in an isolated disposable cluster; contains fictional data only.
create schema auth;
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
create table auth.users (
  id uuid primary key, aud text not null, role text not null, email text not null,
  raw_app_meta_data jsonb not null default '{}', raw_user_meta_data jsonb not null default '{}'
);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb
$$;
create extension if not exists pgcrypto;
grant usage on schema public,auth to authenticated,anon;
grant execute on function auth.uid(),auth.jwt() to authenticated,anon;

create table public.crm_companies(id uuid primary key,name text not null,active boolean not null default true);
create table public.crm_company_members(
  user_id uuid primary key references auth.users(id), company_id uuid not null references public.crm_companies(id),
  role text not null check(role in ('owner','admin','seller')), active boolean not null default true
);
create function public.is_crm_admin() returns boolean language sql stable as $$
  select coalesce(auth.jwt()->'app_metadata'->>'crm_admin','false')='true'
$$;
create function public.current_crm_company_id() returns uuid language sql stable security definer
  set search_path=pg_catalog,public,auth as $$
  select m.company_id from public.crm_company_members m where m.user_id=auth.uid() and m.active limit 1
$$;
revoke all on function public.is_crm_admin(),public.current_crm_company_id() from public,anon;
grant execute on function public.is_crm_admin(),public.current_crm_company_id() to authenticated;

create table public.customers(id uuid primary key,company_id uuid not null,unique(id,company_id));
create table public.leads(id uuid primary key,company_id uuid not null,unique(id,company_id));
create table public.accountants(id uuid primary key,company_id uuid not null,unique(id,company_id));
create table public.crm_contact_categories(
 id uuid primary key,company_id uuid not null references public.crm_companies(id),name text not null,
 normalized_name text not null,is_system boolean not null default false,is_active boolean not null default true,
 created_by uuid not null references auth.users(id),unique(id,company_id)
);
create table public.crm_contacts(
 id uuid primary key default gen_random_uuid(),company_id uuid not null references public.crm_companies(id),
 created_by uuid not null references auth.users(id),category_id uuid not null,
 display_name text not null,organization_name text,responsible_name text,job_title text,department text,notes text,
 is_favorite boolean not null default false,visibility text not null default 'private',source text not null default 'crm',
 sync_preference text not null default 'local_only',sync_status text not null default 'local_only',version bigint not null default 1,
 deleted_at timestamptz,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 unique(id,company_id),foreign key(category_id,company_id) references public.crm_contact_categories(id,company_id)
);
create function public.guard_crm_contact_owner_fields() returns trigger language plpgsql set search_path=pg_catalog,public as $$
begin
 if new.company_id is distinct from old.company_id or new.created_by is distinct from old.created_by then
   raise exception 'contact ownership is immutable';
 end if;
 return new;
end $$;
create trigger crm_contacts_owner_fields_immutable before update on public.crm_contacts
for each row execute function public.guard_crm_contact_owner_fields();
create table public.crm_contact_methods(
 id uuid primary key default gen_random_uuid(),company_id uuid not null,contact_id uuid not null,
 kind text not null,value text not null,normalized_value text not null,label text not null default '',
 is_primary boolean not null default false,is_whatsapp boolean not null default false,
 is_google_managed boolean not null default false,position smallint not null default 0,
 unique(contact_id,kind,normalized_value),foreign key(contact_id,company_id) references public.crm_contacts(id,company_id)
);
create table public.crm_contact_tags(
 id uuid primary key default gen_random_uuid(),company_id uuid not null,name text not null,normalized_name text not null,
 created_by uuid not null,unique(company_id,normalized_name),unique(id,company_id)
);
create table public.crm_contact_tag_links(
 company_id uuid not null,contact_id uuid not null,tag_id uuid not null,primary key(contact_id,tag_id),
 foreign key(contact_id,company_id) references public.crm_contacts(id,company_id),
 foreign key(tag_id,company_id) references public.crm_contact_tags(id,company_id)
);
create table public.crm_contact_links(
 id uuid primary key default gen_random_uuid(),company_id uuid not null,contact_id uuid not null,
 customer_id uuid,lead_id uuid,accountant_id uuid,created_by uuid not null,
 check((customer_id is not null)::int+(lead_id is not null)::int+(accountant_id is not null)::int=1),
 foreign key(contact_id,company_id) references public.crm_contacts(id,company_id),
 foreign key(customer_id,company_id) references public.customers(id,company_id),
 foreign key(lead_id,company_id) references public.leads(id,company_id),
 foreign key(accountant_id,company_id) references public.accountants(id,company_id)
);
create table public.google_contacts_accounts(
 id uuid primary key,company_id uuid not null,connected_by uuid not null,google_subject text not null,google_email text not null,
 status text not null default 'connected',is_active boolean not null default true,granted_scopes text[] not null default '{}',
 access_token_encrypted text,refresh_token_encrypted text,authorized_at timestamptz not null default now(),
 unique(id,company_id),foreign key(connected_by) references auth.users(id)
);
create table public.google_contact_mappings(
 id uuid primary key default gen_random_uuid(),company_id uuid not null,google_account_id uuid not null,contact_id uuid,
 source text not null,resource_name text not null,remote_etag text,remote_update_time timestamptz,
 base_snapshot jsonb not null default '{}',last_seen_at timestamptz,last_synced_local_version bigint,
 sync_enabled boolean not null default true,suppressed boolean not null default false,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 foreign key(google_account_id,company_id) references public.google_contacts_accounts(id,company_id),
 foreign key(contact_id,company_id) references public.crm_contacts(id,company_id) on delete restrict
);
create table public.google_contact_sync_queue(
 id uuid primary key default gen_random_uuid(),company_id uuid not null,google_account_id uuid not null,contact_id uuid,
 operation text not null,status text not null default 'pending',local_version bigint,idempotency_key uuid not null default gen_random_uuid(),
 attempts smallint not null default 0,next_attempt_at timestamptz not null default now(),error_code text,
 processing_lease_id uuid,processing_lease_expires_at timestamptz,created_by uuid not null,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 foreign key(google_account_id,company_id) references public.google_contacts_accounts(id,company_id),
 foreign key(contact_id,company_id) references public.crm_contacts(id,company_id) on delete restrict,
 unique(google_account_id,idempotency_key)
);
create unique index google_contact_queue_one_open_operation_uq on public.google_contact_sync_queue(google_account_id,contact_id,operation)
where contact_id is not null and status in ('pending','processing','reconcile','failed');

alter table public.crm_contact_categories enable row level security;
alter table public.crm_contacts enable row level security;
alter table public.crm_contact_methods enable row level security;
alter table public.crm_contact_tags enable row level security;
alter table public.crm_contact_tag_links enable row level security;
alter table public.crm_contact_links enable row level security;
alter table public.google_contacts_accounts enable row level security;
alter table public.google_contact_mappings enable row level security;
alter table public.google_contact_sync_queue enable row level security;
create policy crm_contact_categories_company_admin on public.crm_contact_categories for all to authenticated
 using(public.is_crm_admin() and company_id=public.current_crm_company_id())
 with check(public.is_crm_admin() and company_id=public.current_crm_company_id() and created_by=auth.uid() and not is_system);
create policy crm_contacts_private_or_shared on public.crm_contacts for select to authenticated
 using(public.is_crm_admin() and company_id=public.current_crm_company_id() and deleted_at is null and (created_by=auth.uid() or visibility='company'));
create policy crm_contacts_insert_owner on public.crm_contacts for insert to authenticated
 with check(public.is_crm_admin() and company_id=public.current_crm_company_id() and created_by=auth.uid() and visibility in ('private','company') and source='crm' and sync_preference='local_only' and sync_status='local_only');
create policy crm_contacts_update_owner_or_shared on public.crm_contacts for update to authenticated
 using(public.is_crm_admin() and company_id=public.current_crm_company_id() and deleted_at is null and (created_by=auth.uid() or visibility='company'))
 with check(public.is_crm_admin() and company_id=public.current_crm_company_id() and (created_by=auth.uid() or visibility='company') and source='crm' and sync_preference='local_only' and sync_status='local_only');
create policy crm_contact_methods_visible on public.crm_contact_methods for all to authenticated
 using(public.is_crm_admin() and crm_contact_methods.company_id=public.current_crm_company_id() and exists(select 1 from public.crm_contacts c where c.id=crm_contact_methods.contact_id and c.company_id=crm_contact_methods.company_id and c.deleted_at is null and (c.created_by=auth.uid() or c.visibility='company')))
 with check(public.is_crm_admin() and crm_contact_methods.company_id=public.current_crm_company_id() and exists(select 1 from public.crm_contacts c where c.id=crm_contact_methods.contact_id and c.company_id=crm_contact_methods.company_id and c.deleted_at is null and (c.created_by=auth.uid() or c.visibility='company')));
create policy crm_contact_tags_company_admin on public.crm_contact_tags for all to authenticated
 using(public.is_crm_admin() and company_id=public.current_crm_company_id()) with check(public.is_crm_admin() and company_id=public.current_crm_company_id() and created_by=auth.uid());
create policy crm_contact_tag_links_visible on public.crm_contact_tag_links for all to authenticated
 using(public.is_crm_admin() and crm_contact_tag_links.company_id=public.current_crm_company_id() and exists(select 1 from public.crm_contacts c where c.id=crm_contact_tag_links.contact_id and c.company_id=crm_contact_tag_links.company_id and c.deleted_at is null and (c.created_by=auth.uid() or c.visibility='company')))
 with check(public.is_crm_admin() and crm_contact_tag_links.company_id=public.current_crm_company_id() and exists(select 1 from public.crm_contacts c where c.id=crm_contact_tag_links.contact_id and c.company_id=crm_contact_tag_links.company_id and c.deleted_at is null and (c.created_by=auth.uid() or c.visibility='company')));
create policy crm_contact_links_visible on public.crm_contact_links for all to authenticated
 using(public.is_crm_admin() and crm_contact_links.company_id=public.current_crm_company_id() and exists(select 1 from public.crm_contacts c where c.id=crm_contact_links.contact_id and c.company_id=crm_contact_links.company_id and c.deleted_at is null and (c.created_by=auth.uid() or c.visibility='company')))
 with check(public.is_crm_admin() and crm_contact_links.company_id=public.current_crm_company_id() and exists(select 1 from public.crm_contacts c where c.id=crm_contact_links.contact_id and c.company_id=crm_contact_links.company_id and c.deleted_at is null and (c.created_by=auth.uid() or c.visibility='company')));
create policy google_contact_accounts_owner on public.google_contacts_accounts for all to authenticated
 using(public.is_crm_admin() and company_id=public.current_crm_company_id() and connected_by=auth.uid()) with check(public.is_crm_admin() and company_id=public.current_crm_company_id() and connected_by=auth.uid());
create policy google_contact_mappings_owner on public.google_contact_mappings for all to authenticated
 using(public.is_crm_admin() and google_contact_mappings.company_id=public.current_crm_company_id() and exists(select 1 from public.google_contacts_accounts a where a.id=google_contact_mappings.google_account_id and a.company_id=google_contact_mappings.company_id and a.connected_by=auth.uid()))
 with check(public.is_crm_admin() and google_contact_mappings.company_id=public.current_crm_company_id() and exists(select 1 from public.google_contacts_accounts a where a.id=google_contact_mappings.google_account_id and a.company_id=google_contact_mappings.company_id and a.connected_by=auth.uid()));
create policy google_contact_queue_owner on public.google_contact_sync_queue for all to authenticated
 using(public.is_crm_admin() and google_contact_sync_queue.company_id=public.current_crm_company_id() and created_by=auth.uid())
 with check(public.is_crm_admin() and google_contact_sync_queue.company_id=public.current_crm_company_id() and created_by=auth.uid() and exists(select 1 from public.google_contacts_accounts a where a.id=google_contact_sync_queue.google_account_id and a.company_id=google_contact_sync_queue.company_id and a.connected_by=auth.uid()));

grant select,insert,update,delete on public.crm_contact_categories,public.crm_contacts,public.crm_contact_methods,public.crm_contact_tags,public.crm_contact_tag_links,public.crm_contact_links to authenticated;
grant select on public.google_contacts_accounts to authenticated;
grant select(id,company_id,google_account_id,contact_id,source,resource_name,remote_etag,remote_update_time,base_snapshot,last_seen_at,last_synced_local_version,sync_enabled,suppressed,created_at,updated_at) on public.google_contact_mappings to authenticated;
grant select(id,company_id,google_account_id,contact_id,operation,local_version,idempotency_key,status,attempts,next_attempt_at,error_code,created_by,created_at,updated_at) on public.google_contact_sync_queue to authenticated;
revoke all on public.google_contacts_accounts,public.google_contact_mappings,public.google_contact_sync_queue from anon;
revoke all on public.google_contacts_accounts,public.google_contact_mappings,public.google_contact_sync_queue from authenticated;
grant select(id,company_id,connected_by,google_subject,google_email,status,is_active,granted_scopes,authorized_at) on public.google_contacts_accounts to authenticated;
grant select(id,company_id,google_account_id,contact_id,source,resource_name,remote_etag,remote_update_time,base_snapshot,last_seen_at,last_synced_local_version,sync_enabled,suppressed,created_at,updated_at) on public.google_contact_mappings to authenticated;
grant select(id,company_id,google_account_id,contact_id,operation,local_version,idempotency_key,status,attempts,next_attempt_at,error_code,created_by,created_at,updated_at) on public.google_contact_sync_queue to authenticated;
grant usage,select on all sequences in schema public to authenticated;

-- Exact claim protocol from the applied Contacts migration, used only to exercise row locking.
create or replace function public.claim_google_contacts_sync_queue(p_google_account_id uuid,p_lease_id uuid,p_limit integer default 20)
returns setof public.google_contact_sync_queue language plpgsql security definer set search_path=pg_catalog,public,auth
as $$
declare v_company uuid:=public.current_crm_company_id(); v_user uuid:=auth.uid();
begin
  if v_user is null or v_company is null or not public.is_crm_admin() then raise exception 'not authorized'; end if;
  if not exists(select 1 from public.google_contacts_accounts a where a.id=p_google_account_id and a.company_id=v_company and a.connected_by=v_user and a.is_active and a.status in ('connected','partial')) then raise exception 'contacts account not available'; end if;
  update public.google_contact_sync_queue q set status='failed',error_code='attempt_limit',processing_lease_id=null,processing_lease_expires_at=null,updated_at=now()
    where q.company_id=v_company and q.google_account_id=p_google_account_id and q.status='processing'
      and q.processing_lease_expires_at < now() and q.attempts>=8;
  return query
    with candidates as (
      select q.id from public.google_contact_sync_queue q
      where q.company_id=v_company and q.google_account_id=p_google_account_id and q.attempts<8
        and ((q.status in ('pending','reconcile','failed') and q.next_attempt_at<=now())
          or (q.status='processing' and q.processing_lease_expires_at<now()))
      order by q.created_at,q.id for update skip locked limit greatest(1,least(coalesce(p_limit,20),50))
    )
    update public.google_contact_sync_queue q set status='processing',processing_lease_id=p_lease_id,
      processing_lease_expires_at=now()+interval '5 minutes',attempts=q.attempts+1,updated_at=now()
    from candidates c where q.id=c.id returning q.*;
end
$$;
revoke all on function public.claim_google_contacts_sync_queue(uuid,uuid,integer) from public,anon;
grant execute on function public.claim_google_contacts_sync_queue(uuid,uuid,integer) to authenticated;
