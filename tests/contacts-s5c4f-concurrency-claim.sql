set role authenticated;
select set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000001',false);
select set_config('request.jwt.claims','{"sub":"20000000-0000-4000-8000-000000000001","app_metadata":{"crm_admin":"true"}}',false);
select count(*) from public.claim_google_contacts_sync_queue(
 '40000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001',20
);
