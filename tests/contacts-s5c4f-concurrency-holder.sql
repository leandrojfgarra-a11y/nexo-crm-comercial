set application_name='contacts_s5c4f_lock_holder';
set role authenticated;
select set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000001',false);
select set_config('request.jwt.claims','{"sub":"20000000-0000-4000-8000-000000000001","app_metadata":{"crm_admin":"true"}}',false);
begin;
select public.save_crm_contact_bundle('70000000-0000-4000-8000-000000000001','Concurrent Contact Edited',null,null,null,null,'Lock held',
 '30000000-0000-4000-8000-000000000001',false,'private','bidirectional','[]'::jsonb,'{}',null,null);
select pg_sleep(4);
commit;
