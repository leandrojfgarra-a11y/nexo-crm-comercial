\set ON_ERROR_STOP on
do $$
declare
  v_id uuid:=gen_random_uuid(); v_lease uuid:='60000000-0000-4000-8000-000000000011'; v_claim jsonb; v_out jsonb;
begin
  insert into public.google_contact_import_sessions(id,company_id,google_account_id,actor_id,source,status,phase)
  values(v_id,'30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001','contacts','queued','snapshot');
  select public.claim_google_contacts_import_session(v_id,'30000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000002',gen_random_uuid(),45) into v_claim;
  if v_claim->>'reason'<>'not_found' then raise exception 'cross-user claim not denied'; end if;
  select public.claim_google_contacts_import_session(v_id,'30000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001',v_lease,45) into v_claim;
  if v_claim->>'claimed'<>'true' then raise exception 'initial lease not acquired'; end if;
  select public.claim_google_contacts_import_session(v_id,'30000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001',gen_random_uuid(),45) into v_claim;
  if v_claim->>'reason'<>'busy' then raise exception 'duplicate execution not blocked'; end if;
  update public.google_contact_import_sessions set lease_expires_at=now()-interval '1 second' where id=v_id;
  update public.google_contact_sync_states set lease_expires_at=now()-interval '1 second'
    where google_account_id='40000000-0000-4000-8000-000000000001' and source='contacts';
  select public.claim_google_contacts_import_session(v_id,'30000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001',v_lease,45) into v_claim;
  if v_claim->>'claimed'<>'true' then raise exception 'expired lease recovery failed'; end if;
  select public.control_google_contacts_import_session(v_id,'30000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001','pause') into v_out;
  if v_out->>'status'<>'paused' then raise exception 'pause failed'; end if;
  select public.control_google_contacts_import_session(v_id,'30000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001','resume') into v_out;
  if v_out->>'status'<>'queued' then raise exception 'resume failed'; end if;
  select public.control_google_contacts_import_session(v_id,'30000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001','cancel') into v_out;
  if v_out->>'status'<>'cancelled' then raise exception 'cancel failed'; end if;
end $$;

do $$
declare v_id uuid:=gen_random_uuid(); v_lease uuid:='60000000-0000-4000-8000-000000000017'; v_claim jsonb;
begin
  insert into public.google_contact_import_sessions(id,company_id,google_account_id,actor_id,source,status,phase)
  values(v_id,'30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001','contacts','queued','snapshot');
  update public.google_contact_sync_states set lease_id=gen_random_uuid(),lease_expires_at=now()+interval '1 minute',status='syncing'
    where company_id='30000000-0000-4000-8000-000000000001' and google_account_id='40000000-0000-4000-8000-000000000001' and source='contacts';
  select public.claim_google_contacts_import_session(v_id,'30000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001',v_lease,45) into v_claim;
  if v_claim->>'reason'<>'sync_busy' then raise exception 'import overlapped an active sync lease'; end if;
  update public.google_contact_sync_states set lease_id=null,lease_expires_at=null,status='pending'
    where company_id='30000000-0000-4000-8000-000000000001' and google_account_id='40000000-0000-4000-8000-000000000001' and source='contacts';
  perform public.control_google_contacts_import_session(v_id,'30000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001','cancel');
end $$;

do $$
declare
  v_id uuid:=gen_random_uuid(); v_lease uuid:='60000000-0000-4000-8000-000000000012'; v_claim jsonb; v_out jsonb; v_i integer;
begin
  insert into public.google_contact_import_sessions(id,company_id,google_account_id,actor_id,source,status,phase)
  values(v_id,'30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001','contacts','queued','snapshot');
  for v_i in 1..5 loop
    select public.claim_google_contacts_import_session(v_id,'30000000-0000-4000-8000-000000000001',
      '10000000-0000-4000-8000-000000000001',v_lease,45) into v_claim;
    select public.record_google_contacts_import_failure(v_id,'30000000-0000-4000-8000-000000000001',
      '10000000-0000-4000-8000-000000000001',v_lease,
      case when v_i=1 then 'google_quota_limited' else 'google_temporary_failure' end,15,false) into v_out;
    if v_i<5 and v_out->>'status'<>'queued' then raise exception '429/503 retry stopped early'; end if;
    if v_i=5 and v_out->>'status'<>'failed' then raise exception 'retry limit not enforced'; end if;
    update public.google_contact_import_sessions set next_attempt_at=now() where id=v_id;
  end loop;
end $$;

do $$
declare
  v_id uuid:=gen_random_uuid(); v_lease uuid:='60000000-0000-4000-8000-000000000013'; v_claim jsonb;
begin
  insert into public.google_contact_import_sessions(id,company_id,google_account_id,actor_id,source,status,phase)
  values(v_id,'30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001','contacts','queued','snapshot');
  select public.claim_google_contacts_import_session(v_id,'30000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001',v_lease,45) into v_claim;
  begin
    perform public.checkpoint_google_contacts_import_page(v_id,'30000000-0000-4000-8000-000000000001',
      '10000000-0000-4000-8000-000000000001',v_lease,
      '[{"resource_name":"people/email-only","display_name":"Synthetic","emails":["email@example.invalid"],"phones":[]}]'::jsonb,
      null,null,false,1,1,0,4);
    raise exception 'email-only contact was accepted into the snapshot';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform public.checkpoint_google_contacts_import_page(v_id,'30000000-0000-4000-8000-000000000001',
      '10000000-0000-4000-8000-000000000001',v_lease,
      '[{"resource_name":"people/invalid-phone","display_name":"Synthetic","emails":[],"phones":["123"]}]'::jsonb,
      null,null,false,1,0,1,4);
    raise exception 'invalid phone was accepted into the snapshot';
  exception when sqlstate '22023' then null;
  end;
  perform public.checkpoint_google_contacts_import_page(v_id,'30000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001',v_lease,
    '[{"resource_name":"people/token-expiry","display_name":"Synthetic","has_name":true,"emails":[],"phones":["+14155550199"]}]'::jsonb,
    'encrypted-page-cursor',null,false,1,0,0,1);
  select public.claim_google_contacts_import_session(v_id,'30000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001',v_lease,45) into v_claim;
  if not public.reset_google_contacts_import_snapshot(v_id,'30000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001',v_lease) then raise exception 'expired page token reset failed'; end if;
  if exists(select 1 from public.google_contact_import_items where session_id=v_id) then raise exception 'expired snapshot rows remain'; end if;
  if (select scanned_count from public.google_contact_import_sessions where id=v_id)<>0 then raise exception 'expired snapshot counters remain'; end if;
  perform public.control_google_contacts_import_session(v_id,'30000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001','cancel');
end $$;

create sequence public.google_contacts_import_fail_once_seq;
create function public.google_contacts_import_test_mapping_failure() returns trigger language plpgsql as $$
  begin
    if new.resource_name='people/fail-atomic' and nextval('public.google_contacts_import_fail_once_seq')=1 then
      raise exception using errcode='40001',message='synthetic injected database failure';
    end if;
    return new;
  end $$;
create trigger google_contacts_import_test_mapping_failure before insert on public.google_contact_mappings
  for each row execute function public.google_contacts_import_test_mapping_failure();

do $$
declare
  v_id uuid:=gen_random_uuid(); v_lease uuid:='60000000-0000-4000-8000-000000000014'; v_claim jsonb; v_result jsonb; v_count integer;
begin
  insert into public.google_contact_import_sessions(id,company_id,google_account_id,actor_id,source,status,phase,batch_size,selected_count,pending_count)
  values(v_id,'30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001','contacts','queued','import',25,1,1);
  insert into public.google_contact_import_items(session_id,company_id,google_account_id,source,resource_name,person_snapshot)
  values(v_id,'30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','contacts','people/fail-atomic',
    '{"resource_name":"people/fail-atomic","display_name":"Synthetic atomic","emails":["atomic@example.invalid"],"phones":["+5511999991234"],"removed":false}'::jsonb);
  update public.google_contact_import_items set selected=true where session_id=v_id;
  select public.claim_google_contacts_import_session(v_id,'30000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001',v_lease,45) into v_claim;
  select public.process_google_contacts_import_batch(v_id,'30000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001',v_lease,'20000000-0000-4000-8000-000000000001',25) into v_result;
  select count(*) into v_count from public.crm_contacts where display_name='Synthetic atomic';
  if v_count<>0 then raise exception 'failed transaction left an orphan contact'; end if;
  if (select status from public.google_contact_import_items where session_id=v_id)<>'retry' then raise exception 'failure was not retryable'; end if;
  update public.google_contact_import_items set next_attempt_at=now() where session_id=v_id;
  update public.google_contact_import_sessions set next_attempt_at=now() where id=v_id;
  select public.claim_google_contacts_import_session(v_id,'30000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001',v_lease,45) into v_claim;
  select public.process_google_contacts_import_batch(v_id,'30000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001',v_lease,'20000000-0000-4000-8000-000000000001',25) into v_result;
  select count(*) into v_count from public.crm_contacts where display_name='Synthetic atomic';
  if v_count<>1 then raise exception 'retry did not persist one contact'; end if;
  drop trigger google_contacts_import_test_mapping_failure on public.google_contact_mappings;
  drop function public.google_contacts_import_test_mapping_failure();
  drop sequence public.google_contacts_import_fail_once_seq;
end $$;

do $$
declare v_id uuid:=gen_random_uuid(); v_lease uuid:='60000000-0000-4000-8000-000000000015'; v_claim jsonb; v_result jsonb; v_existing uuid; v_created uuid;
begin
  insert into public.crm_contacts(id,company_id,created_by,display_name,source) values
    ('70000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001',
     '10000000-0000-4000-8000-000000000001','Existing duplicate','crm');
  insert into public.crm_contact_methods(company_id,contact_id,kind,value,normalized_value) values
    ('30000000-0000-4000-8000-000000000001','70000000-0000-4000-8000-000000000001','email','duplicate@example.invalid','duplicate@example.invalid');
  insert into public.google_contact_import_sessions(id,company_id,google_account_id,actor_id,source,status,phase,batch_size,selected_count,pending_count)
  values(v_id,'30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001','contacts','queued','import',25,1,1);
  insert into public.google_contact_import_items(session_id,company_id,google_account_id,source,resource_name,person_snapshot)
  values(v_id,'30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','contacts','people/possible-duplicate',
    '{"resource_name":"people/possible-duplicate","display_name":"Contato sem nome","has_name":false,"emails":["duplicate@example.invalid"],"phones":["+5511988881234","+5532988887777"],"removed":false}'::jsonb);
  update public.google_contact_import_items set selected=true where session_id=v_id;
  select public.claim_google_contacts_import_session(v_id,'30000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001',v_lease,45) into v_claim;
  select public.process_google_contacts_import_batch(v_id,'30000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001',v_lease,'20000000-0000-4000-8000-000000000001',25) into v_result;
  select contact_id into v_created from public.google_contact_mappings where resource_name='people/possible-duplicate';
  if v_result->>'conflicts'<>'1' then raise exception 'possible duplicate not marked for review'; end if;
  if v_created is null or v_created='70000000-0000-4000-8000-000000000001' then raise exception 'possible duplicate was merged'; end if;
  if not exists(select 1 from public.crm_contacts where id=v_created and display_name='Contato sem nome' and visibility='private') then raise exception 'name/privacy fallback failed'; end if;
  if (select count(*) from public.crm_contact_methods where contact_id=v_created and kind='phone')<>2 then raise exception 'multiple valid phones were not preserved on one contact'; end if;
end $$;

do $$
declare v_id uuid:=gen_random_uuid(); v_lease uuid:='60000000-0000-4000-8000-000000000016'; v_claim jsonb; v_preview jsonb; v_selected jsonb;
begin
  insert into public.google_contact_import_sessions(id,company_id,google_account_id,actor_id,source,status,phase)
  values(v_id,'30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001','contacts','queued','snapshot');
  select public.claim_google_contacts_import_session(v_id,'30000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001',v_lease,45) into v_claim;
  perform public.checkpoint_google_contacts_import_page(v_id,'30000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001',v_lease,
    '[{"resource_name":"people/page-one","display_name":"Maria Synthetic","has_name":true,"emails":["maria@example.invalid"],"phones":["+553233334444"]},{"resource_name":"people/page-two","display_name":"Contato sem nome","has_name":false,"emails":["other@example.invalid"],"phones":["+442079460958","+442079460959"]}]'::jsonb,
    null,'encrypted-sync-cursor',true,3,1,0,4);
  select public.list_google_contacts_import_preview(v_id,'30000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001','{"query":"maria","hasPhone":true,"hasEmail":true}'::jsonb,25,0) into v_preview;
  if (v_preview->>'filteredCount')::integer<>1 then raise exception 'global snapshot search/filter failed'; end if;
  if v_preview->'rows'->0->>'name'<>'Maria Synthetic' then raise exception 'filtered preview returned wrong row'; end if;
  select public.set_google_contacts_import_selection(v_id,'30000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001','filtered',null,'{"query":"other@example.invalid","hasPhone":true}'::jsonb) into v_selected;
  if (v_selected->>'selected')::integer<>1 then raise exception 'filtered global selection failed'; end if;
  select public.list_google_contacts_import_preview(v_id,'30000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001','{"query":"other@example.invalid"}'::jsonb,25,0) into v_preview;
  if v_preview->'rows'->0->>'selected'<>'true' then raise exception 'selection was not retained in the global snapshot'; end if;
  perform public.control_google_contacts_import_session(v_id,'30000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001','cancel');
end $$;

do $$
begin
  if has_table_privilege('authenticated','public.google_contact_import_items','SELECT') then raise exception 'authenticated can read PII snapshots'; end if;
  if has_table_privilege('anon','public.google_contact_import_items','SELECT') then raise exception 'anon can read PII snapshots'; end if;
  if has_function_privilege('authenticated','public.process_google_contacts_import_batch(uuid,uuid,uuid,uuid,uuid,integer)','EXECUTE') then raise exception 'authenticated can execute service RPC'; end if;
end $$;
\echo 'IMPORT JOB BEHAVIOR TESTS PASS'
