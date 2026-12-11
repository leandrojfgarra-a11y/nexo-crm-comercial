-- Safe rollback for the local-only migration. Refuses to discard import history or snapshots.
begin;
do $$
begin
  if exists(select 1 from public.google_contact_import_sessions)
     or exists(select 1 from public.google_contact_import_items) then
    raise exception 'Rollback blocked: import sessions/items exist; export or explicitly archive them first.';
  end if;
end $$;
drop function if exists public.reset_google_contacts_import_snapshot(uuid,uuid,uuid,uuid);
drop function if exists public.list_google_contacts_import_preview(uuid,uuid,uuid,jsonb,integer,integer);
drop function if exists public.confirm_google_contacts_import_session(uuid,uuid,uuid);
drop function if exists public.set_google_contacts_import_selection(uuid,uuid,uuid,text,text[],jsonb);
drop function if exists public.control_google_contacts_import_session(uuid,uuid,uuid,text);
drop function if exists public.record_google_contacts_import_failure(uuid,uuid,uuid,uuid,text,integer,boolean);
drop function if exists public.process_google_contacts_import_batch(uuid,uuid,uuid,uuid,uuid,integer);
drop function if exists public.checkpoint_google_contacts_import_page(uuid,uuid,uuid,uuid,jsonb,text,text,boolean,integer,integer,integer,integer);
drop function if exists public.claim_google_contacts_import_session(uuid,uuid,uuid,uuid,integer);
drop table public.google_contact_import_items;
drop table public.google_contact_import_sessions;
commit;
