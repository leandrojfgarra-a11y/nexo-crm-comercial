\set ON_ERROR_STOP on
create table public.google_contacts_import_test_metrics(volume integer,batch_size integer,processed integer,rpc_calls integer,duration_ms bigint);

do $$
declare
  v_total integer; v_batch integer; v_case integer:=0; v_session uuid; v_lease uuid:='60000000-0000-4000-8000-000000000001';
  v_claim jsonb; v_result jsonb; v_people jsonb; v_offset integer; v_last integer; v_done boolean;
  v_started timestamptz; v_calls integer; v_status text; v_count integer;
begin
  for v_total,v_batch in select * from (values (100,25),(1000,25),(5000,25),(8880,25),(10000,25),(1000,50),(1000,100)) as sizes(total,batch)
  loop
    v_case:=v_case+1; v_session:=gen_random_uuid();
    insert into public.google_contact_import_sessions(id,company_id,google_account_id,actor_id,source,status,phase,batch_size)
    values(v_session,'30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001',
      '10000000-0000-4000-8000-000000000001','contacts','queued','snapshot',v_batch);
    for v_offset in 0..v_total-1 by 500 loop
      v_last:=least(v_total,v_offset+500); v_done:=v_last=v_total;
      select public.claim_google_contacts_import_session(v_session,'30000000-0000-4000-8000-000000000001',
        '10000000-0000-4000-8000-000000000001',v_lease,45) into v_claim;
      if v_claim->>'claimed'<>'true' then raise exception 'snapshot claim failed'; end if;
      select coalesce(jsonb_agg(jsonb_build_object(
        'resource_name',format('people/bench-%s-%s',v_case,n),
        'display_name',case when n%29=0 then '' else format('Synthetic %s %s',v_case,n) end,
        'organization_name','Synthetic Lab','responsible_name','','job_title','','department','',
        'emails',jsonb_build_array(format('synthetic-%s-%s@example.invalid',v_case,n)),
        'has_name',n%29<>0,
        'phones',jsonb_build_array('+5511'||lpad(((v_case*10000+n)%10000000)::text,7,'0')),
        'etag','synthetic-etag','source_updated_at',null,'removed',false)), '[]'::jsonb)
      into v_people from generate_series(v_offset+1,v_last) as gs(n);
      perform public.checkpoint_google_contacts_import_page(v_session,'30000000-0000-4000-8000-000000000001',
        '10000000-0000-4000-8000-000000000001',v_lease,v_people,case when v_done then null else 'encrypted-page-cursor' end,
        case when v_done then 'encrypted-sync-cursor' else null end,v_done,v_last-v_offset,0,0,v_total);
    end loop;
    perform public.set_google_contacts_import_selection(v_session,'30000000-0000-4000-8000-000000000001',
      '10000000-0000-4000-8000-000000000001','all',null,'{}'::jsonb);
    perform public.confirm_google_contacts_import_session(v_session,'30000000-0000-4000-8000-000000000001',
      '10000000-0000-4000-8000-000000000001');
    v_started:=clock_timestamp(); v_calls:=0;
    loop
      select public.claim_google_contacts_import_session(v_session,'30000000-0000-4000-8000-000000000001',
        '10000000-0000-4000-8000-000000000001',v_lease,45) into v_claim;
      if v_claim->>'claimed'<>'true' then raise exception 'import claim failed: %',v_claim; end if;
      select public.process_google_contacts_import_batch(v_session,'30000000-0000-4000-8000-000000000001',
        '10000000-0000-4000-8000-000000000001',v_lease,'20000000-0000-4000-8000-000000000001',v_batch) into v_result;
      v_calls:=v_calls+1;
      select status into v_status from public.google_contact_import_sessions where id=v_session;
      exit when v_status in ('completed','partial','failed');
      if v_calls>ceil(v_total::numeric/v_batch)+5 then raise exception 'batch processing did not converge'; end if;
    end loop;
    select count(*) into v_count from public.google_contact_import_items where session_id=v_session and status in ('imported','conflict');
    if v_status<>'completed' or v_count<>v_total then raise exception 'volume %/batch % failed: status %, persisted %',v_total,v_batch,v_status,v_count; end if;
    insert into public.google_contacts_import_test_metrics values(v_total,v_batch,v_count,v_calls,
      (extract(epoch from clock_timestamp()-v_started)*1000)::bigint);
    raise notice 'volume=%, batch=%, processed=%, process_rpc_calls=%, elapsed_ms=%',v_total,v_batch,v_count,v_calls,
      (extract(epoch from clock_timestamp()-v_started)*1000)::bigint;
  end loop;
end $$;

\echo 'IMPORT VOLUME TESTS PASS'
