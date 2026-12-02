-- Etapa 10.09S.3B — Agenda CRM local e estruturas preparatórias de sync.
-- PREPARAÇÃO LOCAL: não aplicar sem revisão/validação RLS e autorização.
-- O rascunho 001 acoplado ao Gmail foi arquivado fora de supabase/migrations/.
-- Esta migration é a única base preparada para a agenda independente Contatos.
begin;

do $$
begin
  if to_regclass('public.crm_companies') is null
     or to_regclass('public.crm_company_members') is null
     or to_regclass('public.people') is null
     or to_regclass('public.customers') is null
     or to_regclass('public.leads') is null
     or to_regclass('public.accountants') is null
     or to_regprocedure('public.current_crm_company_id()') is null
     or to_regprocedure('public.is_crm_admin()') is null then
    raise exception 'Schema multiempresa/CRM necessário para Contatos ausente.';
  end if;
  if exists (select 1 from (values
    ('people','company_id'),('customers','company_id'),('leads','company_id'),('accountants','company_id')
  ) required(table_name,column_name)
  where not exists (select 1 from information_schema.columns c
    where c.table_schema='public' and c.table_name=required.table_name
      and c.column_name=required.column_name)) then
    raise exception 'Colunas company_id necessárias ao isolamento de Contatos ausentes.';
  end if;
end
$$;

-- Composite keys support tenant-safe FKs without changing existing CRM rows.
create unique index if not exists people_id_company_contacts_uq on public.people(id,company_id);
create unique index if not exists customers_id_company_contacts_uq on public.customers(id,company_id);
create unique index if not exists leads_id_company_contacts_uq on public.leads(id,company_id);
create unique index if not exists accountants_id_company_contacts_uq on public.accountants(id,company_id);

create table public.crm_contact_categories (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.crm_companies(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 60),
  normalized_name text not null check (length(normalized_name) between 1 and 60),
  is_system boolean not null default false,
  is_active boolean not null default true,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint crm_contact_category_tenant_name_uq unique(company_id,normalized_name),
  constraint crm_contact_category_id_company_uq unique(id,company_id)
);

create table public.crm_contacts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.crm_companies(id) on delete cascade,
  created_by uuid not null references auth.users(id),
  category_id uuid not null,
  display_name text not null check (length(btrim(display_name)) between 1 and 180),
  organization_name text check (organization_name is null or length(organization_name) <= 180),
  responsible_name text check (responsible_name is null or length(responsible_name) <= 180),
  job_title text check (job_title is null or length(job_title) <= 120),
  department text check (department is null or length(department) <= 120),
  notes text check (notes is null or length(notes) <= 10000),
  is_favorite boolean not null default false,
  visibility text not null default 'private' check (visibility in ('private','company')),
  source text not null default 'crm' check (source in ('crm','google','import')),
  sync_preference text not null default 'local_only' check (sync_preference in ('local_only','bidirectional')),
  sync_status text not null default 'local_only' check (sync_status in ('local_only','pending','synced','conflict','error')),
  version bigint not null default 1 check (version > 0),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint crm_contacts_id_company_uq unique(id,company_id),
  constraint crm_contacts_category_company_fk foreign key(category_id,company_id)
    references public.crm_contact_categories(id,company_id)
);

create table public.crm_contact_methods (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.crm_companies(id) on delete cascade,
  contact_id uuid not null,
  kind text not null check (kind in ('phone','email')),
  value text not null check (length(btrim(value)) between 1 and 254),
  normalized_value text not null check (length(normalized_value) between 1 and 254),
  label text not null default '' check (length(label) <= 40),
  is_primary boolean not null default false,
  is_whatsapp boolean not null default false,
  is_google_managed boolean not null default false,
  position smallint not null default 0 check (position between 0 and 50),
  created_at timestamptz not null default now(),
  constraint crm_contact_methods_contact_company_fk foreign key(contact_id,company_id)
    references public.crm_contacts(id,company_id) on delete cascade,
  constraint crm_contact_methods_unique_value unique(contact_id,kind,normalized_value),
  constraint crm_contact_methods_email_check check (kind <> 'email' or
    (is_whatsapp = false and normalized_value ~ '^[^[:space:]@<>]+@[^[:space:]@<>]+[.][^[:space:]@<>]+$')),
  constraint crm_contact_methods_phone_check check (kind <> 'phone' or
    (normalized_value ~ '^[0-9]{7,15}$'))
);
create unique index crm_contact_methods_one_primary_uq
  on public.crm_contact_methods(contact_id,kind) where is_primary;
create index crm_contact_methods_search_idx
  on public.crm_contact_methods(company_id,kind,normalized_value,contact_id);

create table public.crm_contact_tags (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.crm_companies(id) on delete cascade,
  name text not null check(length(btrim(name)) between 1 and 40),
  normalized_name text not null check(length(normalized_name) between 1 and 40),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  constraint crm_contact_tags_company_name_uq unique(company_id,normalized_name),
  constraint crm_contact_tags_id_company_uq unique(id,company_id)
);

create table public.crm_contact_tag_links (
  company_id uuid not null references public.crm_companies(id) on delete cascade,
  contact_id uuid not null,
  tag_id uuid not null,
  created_at timestamptz not null default now(),
  primary key(contact_id,tag_id),
  constraint crm_contact_tag_contact_company_fk foreign key(contact_id,company_id)
    references public.crm_contacts(id,company_id) on delete cascade,
  constraint crm_contact_tag_tag_company_fk foreign key(tag_id,company_id)
    references public.crm_contact_tags(id,company_id) on delete cascade
);

create table public.crm_contact_links (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.crm_companies(id) on delete cascade,
  contact_id uuid not null,
  customer_id uuid,
  lead_id uuid,
  accountant_id uuid,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  constraint crm_contact_links_one_target check (
    (customer_id is not null)::integer + (lead_id is not null)::integer + (accountant_id is not null)::integer = 1
  ),
  constraint crm_contact_links_contact_company_fk foreign key(contact_id,company_id)
    references public.crm_contacts(id,company_id) on delete cascade,
  constraint crm_contact_links_customer_company_fk foreign key(customer_id,company_id)
    references public.customers(id,company_id) on delete cascade,
  constraint crm_contact_links_lead_company_fk foreign key(lead_id,company_id)
    references public.leads(id,company_id) on delete cascade,
  constraint crm_contact_links_accountant_company_fk foreign key(accountant_id,company_id)
    references public.accountants(id,company_id) on delete cascade
);
create unique index crm_contact_links_customer_uq on public.crm_contact_links(contact_id,customer_id) where customer_id is not null;
create unique index crm_contact_links_lead_uq on public.crm_contact_links(contact_id,lead_id) where lead_id is not null;
create unique index crm_contact_links_accountant_uq on public.crm_contact_links(contact_id,accountant_id) where accountant_id is not null;

create or replace function public.guard_crm_contact_owner_fields()
returns trigger language plpgsql set search_path=pg_catalog,public
as $$
begin
  if new.company_id is distinct from old.company_id or new.created_by is distinct from old.created_by then
    raise exception 'contact ownership is immutable';
  end if;
  return new;
end
$$;
create trigger crm_contacts_owner_fields_immutable
  before update on public.crm_contacts
  for each row execute function public.guard_crm_contact_owner_fields();

-- Google account credentials are read/written only by server-side service-role code.
create table public.google_contacts_accounts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.crm_companies(id) on delete cascade,
  connected_by uuid not null references auth.users(id) on delete cascade,
  google_subject text not null,
  google_email text not null check(length(btrim(google_email)) between 3 and 254),
  status text not null default 'not_connected' check(status in ('not_connected','connected','partial','reauthorization_required','error')),
  is_active boolean not null default true,
  granted_scopes text[] not null default '{}',
  access_token_encrypted text,
  refresh_token_encrypted text,
  access_token_expires_at timestamptz,
  authorized_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint google_contacts_account_subject_uq unique(company_id,connected_by,google_subject),
  constraint google_contacts_accounts_id_company_uq unique(id,company_id)
);

create table public.google_contact_mappings (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.crm_companies(id) on delete cascade,
  google_account_id uuid not null,
  contact_id uuid,
  source text not null check(source in ('contacts','other_contacts')),
  resource_name text not null check(length(resource_name) between 1 and 512),
  remote_etag text,
  remote_update_time timestamptz,
  base_snapshot jsonb not null default '{}'::jsonb,
  last_seen_at timestamptz,
  last_synced_local_version bigint,
  sync_enabled boolean not null default true,
  suppressed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint google_contact_mapping_account_company_fk foreign key(google_account_id,company_id)
    references public.google_contacts_accounts(id,company_id) on delete cascade,
  constraint google_contact_mapping_contact_company_fk foreign key(contact_id,company_id)
    references public.crm_contacts(id,company_id) on delete restrict,
  constraint google_contact_mapping_resource_uq unique(google_account_id,source,resource_name),
  constraint google_contact_mapping_id_company_uq unique(id,company_id)
);
create unique index google_contact_mapping_active_contact_uq
  on public.google_contact_mappings(google_account_id,contact_id) where contact_id is not null and sync_enabled and not suppressed;
create index google_contact_mapping_sync_idx
  on public.google_contact_mappings(company_id,google_account_id,source,sync_enabled,suppressed);

create table public.google_contact_sync_states (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.crm_companies(id) on delete cascade,
  google_account_id uuid not null,
  source text not null check(source in ('contacts','other_contacts')),
  sync_token_encrypted text,
  status text not null default 'pending' check(status in ('pending','syncing','ready','partial','error','expired')),
  active_snapshot_id uuid,
  lease_id uuid,
  lease_expires_at timestamptz,
  last_full_sync_at timestamptz,
  last_incremental_sync_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint google_contact_sync_state_account_fk foreign key(google_account_id,company_id)
    references public.google_contacts_accounts(id,company_id) on delete cascade,
  constraint google_contact_sync_state_unique unique(google_account_id,source)
);

create table public.google_contact_sync_queue (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.crm_companies(id) on delete cascade,
  google_account_id uuid not null,
  contact_id uuid,
  operation text not null check(operation in ('create','update','delete','copy_other','unlink')),
  local_version bigint,
  idempotency_key uuid not null default gen_random_uuid(),
  status text not null default 'pending' check(status in ('pending','processing','reconcile','conflict','done','failed','cancelled')),
  attempts smallint not null default 0 check(attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  error_code text check(error_code is null or length(error_code) <= 80),
  processing_lease_id uuid,
  processing_lease_expires_at timestamptz,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint google_contact_queue_account_fk foreign key(google_account_id,company_id)
    references public.google_contacts_accounts(id,company_id) on delete cascade,
  constraint google_contact_queue_contact_fk foreign key(contact_id,company_id)
    references public.crm_contacts(id,company_id) on delete restrict,
  constraint google_contact_queue_idempotency_uq unique(google_account_id,idempotency_key)
);
create index google_contact_queue_ready_idx on public.google_contact_sync_queue(google_account_id,next_attempt_at,created_at,processing_lease_expires_at) where status in ('pending','reconcile','failed','processing');
create unique index google_contact_queue_one_open_operation_uq
  on public.google_contact_sync_queue(google_account_id,contact_id,operation)
  where contact_id is not null and status in ('pending','processing','reconcile','failed');

create table public.google_contacts_rate_limits (
  google_account_id uuid not null,
  company_id uuid not null references public.crm_companies(id) on delete cascade,
  bucket text not null check(bucket in ('read','write')),
  next_allowed_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key(google_account_id,bucket),
  constraint google_contacts_rate_account_fk foreign key(google_account_id,company_id)
    references public.google_contacts_accounts(id,company_id) on delete cascade
);

create table public.google_contact_conflicts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.crm_companies(id) on delete cascade,
  google_account_id uuid not null,
  contact_id uuid not null,
  changed_fields text[] not null default '{}',
  local_version bigint not null,
  remote_etag text,
  status text not null default 'open' check(status in ('open','resolved_local','resolved_google','merged','dismissed')),
  resolved_by uuid references auth.users(id),
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  constraint google_contact_conflict_account_fk foreign key(google_account_id,company_id)
    references public.google_contacts_accounts(id,company_id) on delete cascade,
  constraint google_contact_conflict_contact_fk foreign key(contact_id,company_id)
    references public.crm_contacts(id,company_id) on delete cascade
);
create index google_contact_conflicts_open_idx on public.google_contact_conflicts(company_id,google_account_id,status,created_at);

create table public.google_contact_sync_runs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.crm_companies(id) on delete cascade,
  google_account_id uuid not null,
  actor_id uuid not null references auth.users(id),
  source text check(source is null or source in ('contacts','other_contacts')),
  operation text not null check(operation in ('full','incremental','push','copy','reconcile')),
  status text not null check(status in ('running','ready','partial','error','cancelled')),
  created_count integer not null default 0 check(created_count >= 0),
  updated_count integer not null default 0 check(updated_count >= 0),
  removed_count integer not null default 0 check(removed_count >= 0),
  error_code text check(error_code is null or length(error_code) <= 80),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint google_contact_sync_run_account_fk foreign key(google_account_id,company_id)
    references public.google_contacts_accounts(id,company_id) on delete cascade
);

create index crm_contacts_visible_page_idx on public.crm_contacts(company_id,visibility,created_by,display_name,id) where deleted_at is null;
create index crm_contacts_category_idx on public.crm_contacts(company_id,category_id,display_name) where deleted_at is null;
create index crm_contacts_sync_idx on public.crm_contacts(company_id,sync_status,sync_preference) where deleted_at is null;
create index crm_contact_links_customer_idx on public.crm_contact_links(company_id,customer_id) where customer_id is not null;
create index crm_contact_links_lead_idx on public.crm_contact_links(company_id,lead_id) where lead_id is not null;
create index crm_contact_links_accountant_idx on public.crm_contact_links(company_id,accountant_id) where accountant_id is not null;

alter table public.crm_contact_categories enable row level security;
alter table public.crm_contacts enable row level security;
alter table public.crm_contact_methods enable row level security;
alter table public.crm_contact_tags enable row level security;
alter table public.crm_contact_tag_links enable row level security;
alter table public.crm_contact_links enable row level security;
alter table public.google_contacts_accounts enable row level security;
alter table public.google_contact_mappings enable row level security;
alter table public.google_contact_sync_states enable row level security;
alter table public.google_contact_sync_queue enable row level security;
alter table public.google_contact_conflicts enable row level security;
alter table public.google_contact_sync_runs enable row level security;
alter table public.google_contacts_rate_limits enable row level security;

create policy crm_contact_categories_company_admin on public.crm_contact_categories for all to authenticated
  using(public.is_crm_admin() and company_id=public.current_crm_company_id())
  with check(public.is_crm_admin() and company_id=public.current_crm_company_id() and created_by=auth.uid() and not is_system);
create policy crm_contacts_private_or_shared on public.crm_contacts for select to authenticated
  using(public.is_crm_admin() and company_id=public.current_crm_company_id() and deleted_at is null
    and (created_by=auth.uid() or visibility='company'));
create policy crm_contacts_insert_owner on public.crm_contacts for insert to authenticated
  with check(public.is_crm_admin() and company_id=public.current_crm_company_id()
    and created_by=auth.uid() and visibility in ('private','company') and source='crm'
    and sync_preference='local_only' and sync_status='local_only');
create policy crm_contacts_update_owner_or_shared on public.crm_contacts for update to authenticated
  using(public.is_crm_admin() and company_id=public.current_crm_company_id() and deleted_at is null
    and (created_by=auth.uid() or visibility='company'))
  with check(public.is_crm_admin() and company_id=public.current_crm_company_id()
    and (created_by=auth.uid() or visibility='company') and source='crm'
    and sync_preference='local_only' and sync_status='local_only');
create policy crm_contact_methods_visible on public.crm_contact_methods for all to authenticated
  using(public.is_crm_admin() and company_id=public.current_crm_company_id() and exists(
    select 1 from public.crm_contacts c where c.id=crm_contact_methods.contact_id and c.company_id=crm_contact_methods.company_id
      and c.deleted_at is null and (c.created_by=auth.uid() or c.visibility='company')))
  with check(public.is_crm_admin() and company_id=public.current_crm_company_id() and exists(
    select 1 from public.crm_contacts c where c.id=crm_contact_methods.contact_id and c.company_id=crm_contact_methods.company_id
      and c.deleted_at is null and (c.created_by=auth.uid() or c.visibility='company')));
create policy crm_contact_tags_company_admin on public.crm_contact_tags for all to authenticated
  using(public.is_crm_admin() and company_id=public.current_crm_company_id())
  with check(public.is_crm_admin() and company_id=public.current_crm_company_id() and created_by=auth.uid());
create policy crm_contact_tag_links_visible on public.crm_contact_tag_links for all to authenticated
  using(public.is_crm_admin() and company_id=public.current_crm_company_id() and exists(
    select 1 from public.crm_contacts c where c.id=crm_contact_tag_links.contact_id and c.company_id=crm_contact_tag_links.company_id
      and c.deleted_at is null and (c.created_by=auth.uid() or c.visibility='company')))
  with check(public.is_crm_admin() and company_id=public.current_crm_company_id() and exists(
    select 1 from public.crm_contacts c where c.id=crm_contact_tag_links.contact_id and c.company_id=crm_contact_tag_links.company_id
      and c.deleted_at is null and (c.created_by=auth.uid() or c.visibility='company')));
create policy crm_contact_links_visible on public.crm_contact_links for all to authenticated
  using(public.is_crm_admin() and company_id=public.current_crm_company_id() and exists(
    select 1 from public.crm_contacts c where c.id=crm_contact_links.contact_id and c.company_id=crm_contact_links.company_id
      and c.deleted_at is null and (c.created_by=auth.uid() or c.visibility='company')))
  with check(public.is_crm_admin() and company_id=public.current_crm_company_id() and exists(
    select 1 from public.crm_contacts c where c.id=crm_contact_links.contact_id and c.company_id=crm_contact_links.company_id
      and c.deleted_at is null and (c.created_by=auth.uid() or c.visibility='company')));

create policy google_contact_accounts_owner on public.google_contacts_accounts for all to authenticated
  using(public.is_crm_admin() and company_id=public.current_crm_company_id() and connected_by=auth.uid())
  with check(public.is_crm_admin() and company_id=public.current_crm_company_id() and connected_by=auth.uid());
create policy google_contact_mappings_owner on public.google_contact_mappings for all to authenticated
  using(public.is_crm_admin() and company_id=public.current_crm_company_id() and exists(
    select 1 from public.google_contacts_accounts a where a.id=google_contact_mappings.google_account_id and a.company_id=google_contact_mappings.company_id and a.connected_by=auth.uid()))
  with check(public.is_crm_admin() and company_id=public.current_crm_company_id() and exists(
    select 1 from public.google_contacts_accounts a where a.id=google_contact_mappings.google_account_id and a.company_id=google_contact_mappings.company_id and a.connected_by=auth.uid()));
create policy google_contact_sync_states_owner on public.google_contact_sync_states for all to authenticated
  using(public.is_crm_admin() and company_id=public.current_crm_company_id() and exists(
    select 1 from public.google_contacts_accounts a where a.id=google_contact_sync_states.google_account_id and a.company_id=google_contact_sync_states.company_id and a.connected_by=auth.uid()))
  with check(public.is_crm_admin() and company_id=public.current_crm_company_id() and exists(
    select 1 from public.google_contacts_accounts a where a.id=google_contact_sync_states.google_account_id and a.company_id=google_contact_sync_states.company_id and a.connected_by=auth.uid()));
create policy google_contact_queue_owner on public.google_contact_sync_queue for all to authenticated
  using(public.is_crm_admin() and company_id=public.current_crm_company_id() and created_by=auth.uid())
  with check(public.is_crm_admin() and company_id=public.current_crm_company_id() and created_by=auth.uid()
    and exists(select 1 from public.google_contacts_accounts a where a.id=google_contact_sync_queue.google_account_id and a.company_id=google_contact_sync_queue.company_id and a.connected_by=auth.uid()));
create policy google_contact_conflicts_owner on public.google_contact_conflicts for all to authenticated
  using(public.is_crm_admin() and company_id=public.current_crm_company_id() and exists(
    select 1 from public.google_contacts_accounts a where a.id=google_contact_conflicts.google_account_id and a.company_id=google_contact_conflicts.company_id and a.connected_by=auth.uid()))
  with check(public.is_crm_admin() and company_id=public.current_crm_company_id() and exists(
    select 1 from public.google_contacts_accounts a where a.id=google_contact_conflicts.google_account_id and a.company_id=google_contact_conflicts.company_id and a.connected_by=auth.uid()));
create policy google_contact_sync_runs_owner on public.google_contact_sync_runs for all to authenticated
  using(public.is_crm_admin() and company_id=public.current_crm_company_id() and actor_id=auth.uid())
  with check(public.is_crm_admin() and company_id=public.current_crm_company_id() and actor_id=auth.uid()
    and exists(select 1 from public.google_contacts_accounts a where a.id=google_contact_sync_runs.google_account_id and a.company_id=google_contact_sync_runs.company_id and a.connected_by=auth.uid()));
create policy google_contacts_rate_owner on public.google_contacts_rate_limits for select to authenticated
  using(public.is_crm_admin() and company_id=public.current_crm_company_id() and exists(
    select 1 from public.google_contacts_accounts a where a.id=google_contacts_rate_limits.google_account_id
      and a.company_id=google_contacts_rate_limits.company_id and a.connected_by=auth.uid()));

grant select,insert,update,delete on public.crm_contact_categories,public.crm_contacts,
  public.crm_contact_methods,public.crm_contact_tags,public.crm_contact_tag_links,public.crm_contact_links to authenticated;
grant select,insert,update,delete on public.google_contacts_accounts,public.google_contact_mappings,
  public.google_contact_sync_states,public.google_contact_sync_queue,
  public.google_contact_conflicts,public.google_contact_sync_runs to authenticated;
revoke delete on public.crm_contacts from authenticated;
revoke delete on public.crm_contact_categories from authenticated;
revoke all on public.crm_contact_categories,public.crm_contacts,public.crm_contact_methods,
  public.crm_contact_tags,public.crm_contact_tag_links,public.crm_contact_links,
  public.google_contacts_accounts,public.google_contact_mappings,public.google_contact_sync_states,
  public.google_contact_sync_queue,public.google_contact_conflicts,public.google_contact_sync_runs from anon;
revoke all on public.google_contacts_accounts,public.google_contact_mappings,public.google_contact_sync_states,
  public.google_contact_sync_queue,public.google_contact_conflicts,public.google_contact_sync_runs,
  public.google_contacts_rate_limits from authenticated;
grant select(id,company_id,connected_by,google_subject,google_email,status,is_active,granted_scopes,authorized_at,created_at,updated_at)
  on public.google_contacts_accounts to authenticated;
grant select(id,company_id,google_account_id,contact_id,source,resource_name,remote_etag,remote_update_time,
  base_snapshot,last_seen_at,last_synced_local_version,sync_enabled,suppressed,created_at,updated_at)
  on public.google_contact_mappings to authenticated;
grant select(id,company_id,google_account_id,source,status,active_snapshot_id,lease_id,lease_expires_at,
  last_full_sync_at,last_incremental_sync_at,updated_at) on public.google_contact_sync_states to authenticated;
grant select(id,company_id,google_account_id,contact_id,operation,local_version,idempotency_key,status,attempts,
  next_attempt_at,error_code,created_by,created_at,updated_at) on public.google_contact_sync_queue to authenticated;
grant select(id,company_id,google_account_id,contact_id,changed_fields,local_version,remote_etag,status,resolved_by,resolved_at,created_at)
  on public.google_contact_conflicts to authenticated;
grant select(id,company_id,google_account_id,actor_id,source,operation,status,created_count,updated_count,removed_count,error_code,started_at,finished_at)
  on public.google_contact_sync_runs to authenticated;

-- Private contact records may be shared explicitly; they are private by default.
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

create or replace function public.delete_crm_contact(p_contact_id uuid,p_mode text default 'crm_only')
returns text language plpgsql security definer set search_path=pg_catalog,public,auth
as $$
declare
  v_company uuid:=public.current_crm_company_id(); v_user uuid:=auth.uid();
  v_mapping public.google_contact_mappings%rowtype; v_account public.google_contacts_accounts%rowtype;
begin
  if v_user is null or v_company is null or not public.is_crm_admin() then raise exception 'not authorized'; end if;
  if p_mode not in ('crm_only','crm_and_google','unlink_google') then raise exception 'invalid contact deletion mode'; end if;
  if not exists(select 1 from public.crm_contacts c where c.id=p_contact_id and c.company_id=v_company and c.deleted_at is null and (c.created_by=v_user or c.visibility='company')) then return 'not_found'; end if;

  select m.* into v_mapping from public.google_contact_mappings m
    join public.google_contacts_accounts a on a.id=m.google_account_id and a.company_id=m.company_id
    where m.contact_id=p_contact_id and m.company_id=v_company and m.sync_enabled and not m.suppressed
      and a.connected_by=v_user and a.is_active order by a.authorized_at desc limit 1 for update of m;
  if exists(select 1 from public.google_contact_sync_queue q where q.company_id=v_company and q.contact_id=p_contact_id and q.status='processing') then raise exception 'contact_sync_in_progress'; end if;

  if p_mode='unlink_google' then
    update public.google_contact_mappings set contact_id=null,suppressed=true,sync_enabled=false,updated_at=now()
      where contact_id=p_contact_id and company_id=v_company;
    update public.google_contact_sync_queue set status='cancelled',processing_lease_id=null,processing_lease_expires_at=null,updated_at=now()
      where contact_id=p_contact_id and company_id=v_company and status in ('pending','processing','reconcile','failed');
    update public.crm_contacts set sync_preference='local_only',sync_status='local_only',version=version+1,updated_at=now()
      where id=p_contact_id and company_id=v_company;
    update public.crm_contact_methods set is_google_managed=false where contact_id=p_contact_id and company_id=v_company;
    return 'unlinked';
  end if;

  if p_mode='crm_and_google' and v_mapping.id is not null then
    if v_mapping.source='other_contacts' then raise exception 'other contacts are read only'; end if;
    select * into v_account from public.google_contacts_accounts a
      where a.id=v_mapping.google_account_id and a.company_id=v_company and a.connected_by=v_user and a.is_active
        and a.status in ('connected','partial') for update;
    if v_account.id is null or not ('https://www.googleapis.com/auth/contacts'=any(v_account.granted_scopes)) then raise exception 'google delete authorization unavailable'; end if;
    insert into public.google_contact_sync_queue(company_id,google_account_id,contact_id,operation,local_version,created_by)
      select v_company,v_mapping.google_account_id,p_contact_id,'delete',c.version,v_user from public.crm_contacts c where c.id=p_contact_id
      on conflict(google_account_id,contact_id,operation) where contact_id is not null and status in ('pending','processing','reconcile','failed')
      do update set local_version=excluded.local_version,status='pending',attempts=0,next_attempt_at=now(),processing_lease_id=null,processing_lease_expires_at=null,updated_at=now()
      where public.google_contact_sync_queue.status<>'processing';
    update public.crm_contacts set deleted_at=now(),sync_status='pending',updated_at=now() where id=p_contact_id and company_id=v_company;
    return 'queued';
  end if;

  update public.google_contact_mappings set contact_id=null,suppressed=true,sync_enabled=false,updated_at=now()
    where contact_id=p_contact_id and company_id=v_company;
  update public.google_contact_sync_queue set status='cancelled',processing_lease_id=null,processing_lease_expires_at=null,updated_at=now()
    where contact_id=p_contact_id and company_id=v_company and status in ('pending','processing','reconcile','failed');
  update public.google_contact_sync_queue set contact_id=null where contact_id=p_contact_id and company_id=v_company;
  delete from public.crm_contacts where id=p_contact_id and company_id=v_company;
  return case when found then 'deleted' else 'not_found' end;
end
$$;
revoke all on function public.delete_crm_contact(uuid,text) from public,anon;
grant execute on function public.delete_crm_contact(uuid,text) to authenticated;

revoke all on function public.guard_crm_contact_owner_fields() from public,anon,authenticated;

-- Distributed per-account read/write pacing (75 requests/minute budget in each bucket).
create or replace function public.reserve_google_contacts_request(p_google_account_id uuid,p_bucket text)
returns integer language plpgsql security definer set search_path=pg_catalog,public,auth
as $$
declare v_company uuid:=public.current_crm_company_id(); v_user uuid:=auth.uid(); v_next timestamptz; v_now timestamptz:=clock_timestamp(); v_wait integer;
begin
  if v_user is null or v_company is null or not public.is_crm_admin() or p_bucket not in ('read','write') then raise exception 'not authorized'; end if;
  if not exists(select 1 from public.google_contacts_accounts a where a.id=p_google_account_id and a.company_id=v_company and a.connected_by=v_user and a.is_active and a.status in ('connected','partial')
    and (p_bucket='read' or 'https://www.googleapis.com/auth/contacts'=any(a.granted_scopes))) then raise exception 'contacts account not available'; end if;
  insert into public.google_contacts_rate_limits(google_account_id,company_id,bucket,next_allowed_at)
    values(p_google_account_id,v_company,p_bucket,v_now) on conflict(google_account_id,bucket) do nothing;
  select next_allowed_at into v_next from public.google_contacts_rate_limits
    where google_account_id=p_google_account_id and company_id=v_company and bucket=p_bucket for update;
  v_wait:=greatest(0,ceil(extract(epoch from (v_next-v_now))*1000)::integer);
  update public.google_contacts_rate_limits set next_allowed_at=greatest(v_next,v_now)+interval '800 milliseconds',updated_at=v_now
    where google_account_id=p_google_account_id and company_id=v_company and bucket=p_bucket;
  return v_wait;
end
$$;
revoke all on function public.reserve_google_contacts_request(uuid,text) from public,anon;
grant execute on function public.reserve_google_contacts_request(uuid,text) to authenticated;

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

-- Authorized, lazy initializer for tenants that acquire an eligible admin after
-- this migration. It derives identity and tenant only from the authenticated
-- request, so callers cannot initialize another company's categories.
create or replace function public.ensure_crm_contact_categories()
returns integer language plpgsql security definer set search_path=pg_catalog,public,auth
as $$
declare
  v_company uuid:=public.current_crm_company_id();
  v_user uuid:=auth.uid();
  v_inserted integer:=0;
begin
  if v_user is null or v_company is null or not coalesce(public.is_crm_admin(),false) then
    raise exception 'not authorized';
  end if;
  if not exists (
    select 1 from public.crm_companies c
    join public.crm_company_members m on m.company_id=c.id
    join auth.users u on u.id=m.user_id
    where c.id=v_company and c.active and m.user_id=v_user and m.active
      and m.role in ('owner','admin')
      and coalesce(u.raw_app_meta_data->>'crm_admin','false')='true'
  ) then raise exception 'not authorized'; end if;

  insert into public.crm_contact_categories(company_id,name,normalized_name,is_system,created_by)
  select v_company,v.name,v.normalized_name,true,v_user
  from (values
    ('Clientes','clientes'),('Potenciais clientes','potenciais clientes'),('Contadores','contadores'),
    ('Fornecedores','fornecedores'),('Parceiros','parceiros'),('Pessoais','pessoais'),('Outros','outros')
  ) v(name,normalized_name)
  on conflict(company_id,normalized_name) do nothing;
  get diagnostics v_inserted = row_count;
  return v_inserted;
end
$$;
revoke all on function public.ensure_crm_contact_categories() from public,anon;
grant execute on function public.ensure_crm_contact_categories() to authenticated;

-- Seed the standard categories only for active companies with an active,
-- authorized owner/admin. Companies without one remain valid and are skipped.
-- Owners win; UUID ordering makes selection deterministic within each role.
insert into public.crm_contact_categories(company_id,name,normalized_name,is_system,created_by)
select c.id,v.name,v.normalized_name,true,m.user_id
from public.crm_companies c
join lateral (
  select m.user_id from public.crm_company_members m
  join auth.users u on u.id=m.user_id
  where m.company_id=c.id and m.active and m.role in ('owner','admin')
    and coalesce(u.raw_app_meta_data->>'crm_admin','false')='true'
  order by case when m.role='owner' then 0 else 1 end,m.user_id
  limit 1
) m on true
cross join (values
  ('Clientes','clientes'),('Potenciais clientes','potenciais clientes'),('Contadores','contadores'),
  ('Fornecedores','fornecedores'),('Parceiros','parceiros'),('Pessoais','pessoais'),('Outros','outros')
) v(name,normalized_name)
where c.active
on conflict(company_id,normalized_name) do nothing;

-- S.3E: idempotency ledger and atomic row import; the migration remains unapplied.
create table public.crm_contact_import_rows (
  company_id uuid not null references public.crm_companies(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  run_id uuid not null,
  row_number integer not null check(row_number between 1 and 2000),
  payload_hash text not null check(payload_hash ~ '^[a-f0-9]{64}$'),
  contact_id uuid,
  result text not null check(result in ('imported','updated')),
  created_at timestamptz not null default now(),
  primary key(company_id,user_id,run_id,row_number)
);
alter table public.crm_contact_import_rows enable row level security;
create policy crm_contact_import_rows_admin_select on public.crm_contact_import_rows for select to authenticated
  using(company_id=public.current_crm_company_id() and public.is_crm_admin() and user_id=auth.uid());
revoke all on public.crm_contact_import_rows from anon,authenticated;
grant select on public.crm_contact_import_rows to authenticated;

create or replace function public.import_crm_contact_row(
  p_run_id uuid,p_row_number integer,p_payload_hash text,p_category_id uuid,p_contact jsonb,p_update_contact_id uuid default null
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public,auth
as $$
declare
  v_company uuid:=public.current_crm_company_id(); v_user uuid:=auth.uid(); v_contact uuid; v_existing_hash text;
  v_method jsonb; v_tag text; v_tag_id uuid; v_kind text; v_value text; v_normalized text; v_position integer:=0;
  v_result text; v_visibility text;
begin
  if v_user is null or v_company is null or not public.is_crm_admin() then raise exception 'not authorized'; end if;
  if p_run_id is null or p_row_number not between 1 and 2000 or p_payload_hash !~ '^[a-f0-9]{64}$' then raise exception 'invalid import idempotency key'; end if;
  if jsonb_typeof(p_contact)<>'object' or jsonb_typeof(coalesce(p_contact->'methods','[]'::jsonb))<>'array'
     or jsonb_array_length(coalesce(p_contact->'methods','[]'::jsonb))>40
     or jsonb_typeof(coalesce(p_contact->'tags','[]'::jsonb))<>'array'
     or jsonb_array_length(coalesce(p_contact->'tags','[]'::jsonb))>20 then raise exception 'invalid import record'; end if;
  if length(btrim(coalesce(p_contact->>'displayName',''))) not between 1 and 180
     or length(coalesce(p_contact->>'notes',''))>10000 then raise exception 'invalid contact fields'; end if;
  if not exists(select 1 from public.crm_contact_categories where id=p_category_id and company_id=v_company and is_active) then raise exception 'invalid contact category'; end if;

  perform pg_advisory_xact_lock(hashtextextended(v_company::text||v_user::text||p_run_id::text||p_row_number::text,0));
  select payload_hash,contact_id,result into v_existing_hash,v_contact,v_result from public.crm_contact_import_rows
    where company_id=v_company and user_id=v_user and run_id=p_run_id and row_number=p_row_number;
  if found then
    if v_existing_hash<>p_payload_hash then raise exception 'import operation payload mismatch'; end if;
    return jsonb_build_object('status',v_result,'contactId',v_contact,'replayed',true);
  end if;

  if p_update_contact_id is not null then
    select id into v_contact from public.crm_contacts where id=p_update_contact_id and company_id=v_company
      and deleted_at is null and (created_by=v_user or visibility='company') for update;
    if v_contact is null then raise exception 'duplicate contact is unavailable'; end if;
    update public.crm_contacts set
      display_name=coalesce(nullif(btrim(p_contact->>'displayName'),''),display_name),
      organization_name=coalesce(nullif(btrim(p_contact->>'organizationName'),''),organization_name),
      responsible_name=coalesce(nullif(btrim(p_contact->>'responsibleName'),''),responsible_name),
      job_title=coalesce(nullif(btrim(p_contact->>'jobTitle'),''),job_title),
      department=coalesce(nullif(btrim(p_contact->>'department'),''),department),
      notes=coalesce(nullif(btrim(p_contact->>'notes'),''),notes),
      is_favorite=is_favorite or coalesce((p_contact->>'favorite')::boolean,false),
      sync_status=case when exists(select 1 from public.google_contact_mappings m where m.company_id=v_company and m.contact_id=v_contact and not m.suppressed) then 'conflict' else sync_status end,
      updated_at=now(),version=version+1
      where id=v_contact and company_id=v_company;
    v_result:='updated';
  else
    insert into public.crm_contacts(company_id,created_by,category_id,display_name,organization_name,responsible_name,job_title,department,notes,is_favorite,visibility,source,sync_preference,sync_status)
    values(v_company,v_user,p_category_id,btrim(p_contact->>'displayName'),nullif(btrim(p_contact->>'organizationName'),''),
      nullif(btrim(p_contact->>'responsibleName'),''),nullif(btrim(p_contact->>'jobTitle'),''),nullif(btrim(p_contact->>'department'),''),
      nullif(btrim(p_contact->>'notes'),''),coalesce((p_contact->>'favorite')::boolean,false),'private','import',
      case when p_contact->>'syncPreference'='bidirectional' then 'bidirectional' else 'local_only' end,
      case when p_contact->>'syncPreference'='bidirectional' then 'pending' else 'local_only' end)
      returning id into v_contact;
    v_result:='imported';
  end if;

  for v_method in select value from jsonb_array_elements(coalesce(p_contact->'methods','[]'::jsonb)) loop
    v_kind:=v_method->>'kind'; v_value:=btrim(coalesce(v_method->>'value',''));
    if v_value='' then continue; end if;
    if v_kind not in ('email','phone') or length(v_value)>254 then raise exception 'invalid contact method'; end if;
    v_normalized:=case when v_kind='email' then lower(v_value) else regexp_replace(v_value,'[^0-9]','','g') end;
    if (v_kind='email' and v_normalized !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+[.][^[:space:]@<>]+$')
       or (v_kind='phone' and length(v_normalized) not between 7 and 15) then raise exception 'invalid contact method'; end if;
    insert into public.crm_contact_methods(company_id,contact_id,kind,value,normalized_value,label,is_primary,is_whatsapp,is_google_managed,position)
      values(v_company,v_contact,v_kind,v_value,v_normalized,left(coalesce(v_method->>'label',''),40),
        coalesce((v_method->>'primary')::boolean,false) and not exists(select 1 from public.crm_contact_methods m where m.contact_id=v_contact and m.company_id=v_company and m.kind=v_kind and m.is_primary),
        v_kind='phone' and coalesce((v_method->>'whatsapp')::boolean,false),false,least(v_position,50))
      on conflict(contact_id,kind,normalized_value) do nothing;
    v_position:=v_position+1;
  end loop;
  foreach v_tag in array (select coalesce(array_agg(value),'{}'::text[]) from jsonb_array_elements_text(coalesce(p_contact->'tags','[]'::jsonb)) as tag_values(value)) loop
    v_tag:=left(btrim(v_tag),40); if v_tag='' then continue; end if;
    insert into public.crm_contact_tags(company_id,name,normalized_name,created_by) values(v_company,v_tag,lower(v_tag),v_user)
      on conflict(company_id,normalized_name) do nothing returning id into v_tag_id;
    if v_tag_id is null then select id into v_tag_id from public.crm_contact_tags where company_id=v_company and normalized_name=lower(v_tag); end if;
    insert into public.crm_contact_tag_links(company_id,contact_id,tag_id) values(v_company,v_contact,v_tag_id) on conflict do nothing;
    v_tag_id:=null;
  end loop;
  insert into public.crm_contact_import_rows(company_id,user_id,run_id,row_number,payload_hash,contact_id,result)
    values(v_company,v_user,p_run_id,p_row_number,p_payload_hash,v_contact,v_result);
  return jsonb_build_object('status',v_result,'contactId',v_contact,'replayed',false);
end
$$;
revoke all on function public.import_crm_contact_row(uuid,integer,text,uuid,jsonb,uuid) from public,anon;
grant execute on function public.import_crm_contact_row(uuid,integer,text,uuid,jsonb,uuid) to authenticated;

commit;
