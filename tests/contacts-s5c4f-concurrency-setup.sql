insert into public.crm_contacts(id,company_id,created_by,category_id,display_name,source,sync_preference,sync_status)
values('70000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','Concurrent Contact','crm','bidirectional','pending');
insert into public.google_contact_sync_queue(company_id,google_account_id,contact_id,operation,status,local_version,created_by)
values('10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','70000000-0000-4000-8000-000000000001','update','pending',1,'20000000-0000-4000-8000-000000000001');
