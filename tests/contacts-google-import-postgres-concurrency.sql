\set ON_ERROR_STOP on
create or replace function public.google_contacts_import_test_sleep_on_claim() returns trigger language plpgsql as $$
begin
  if new.google_account_id='40000000-0000-4000-8000-000000000001' and new.status='syncing' and new.lease_id is not null then
    perform pg_sleep(1);
  end if;
  return new;
end $$;
create trigger google_contacts_import_test_sleep_on_claim before update on public.google_contact_sync_states
for each row execute function public.google_contacts_import_test_sleep_on_claim();
insert into public.google_contact_import_sessions(id,company_id,google_account_id,actor_id,source,status,phase)
values('80000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','contacts','queued','snapshot');
