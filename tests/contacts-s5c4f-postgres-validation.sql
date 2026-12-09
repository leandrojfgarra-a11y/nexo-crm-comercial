-- Functional/security tests executed as authenticated roles against an isolated PG17 fixture.
insert into public.crm_companies(id,name,active) values
 ('10000000-0000-4000-8000-000000000001','Fictitious Company A',true),
 ('10000000-0000-4000-8000-000000000002','Fictitious Company B',true);
insert into auth.users(id,aud,role,email,raw_app_meta_data) values
 ('20000000-0000-4000-8000-000000000001','authenticated','authenticated','owner-a@example.invalid','{"crm_admin":"true"}'),
 ('20000000-0000-4000-8000-000000000002','authenticated','authenticated','admin-a2@example.invalid','{"crm_admin":"true"}'),
 ('20000000-0000-4000-8000-000000000003','authenticated','authenticated','owner-b@example.invalid','{"crm_admin":"true"}'),
 ('20000000-0000-4000-8000-000000000004','authenticated','authenticated','inactive-a@example.invalid','{"crm_admin":"true"}');
insert into public.crm_company_members(user_id,company_id,role,active) values
 ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','owner',true),
 ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','admin',true),
 ('20000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000002','owner',true),
 ('20000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','admin',false);
insert into public.crm_contact_categories(id,company_id,name,normalized_name,created_by) values
 ('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','Clientes','clientes','20000000-0000-4000-8000-000000000001'),
 ('30000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','Parceiros','parceiros','20000000-0000-4000-8000-000000000001'),
 ('30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000002','Clientes B','clientes-b','20000000-0000-4000-8000-000000000003');
insert into public.google_contacts_accounts(id,company_id,connected_by,google_subject,google_email,status,is_active,granted_scopes) values
 ('40000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','subject-a','owner-a@example.invalid','connected',true,array['https://www.googleapis.com/auth/contacts']),
 ('40000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','subject-a2','admin-a2@example.invalid','connected',true,array['https://www.googleapis.com/auth/contacts']);

set role authenticated;
do $localtests$
declare
  v_contact uuid;
  v_created uuid;
  v_count integer;
  v_row uuid;
  v_payload jsonb:='[{"kind":"phone","value":"+1 555 010 1000","label":"Work","is_primary":true,"is_whatsapp":true,"position":0},{"kind":"email","value":"first@example.invalid","label":"Work","is_primary":true,"is_whatsapp":false,"position":0}]';
begin
  perform set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000001',true);
  perform set_config('request.jwt.claims','{"sub":"20000000-0000-4000-8000-000000000001","app_metadata":{"crm_admin":"true"}}',true);
  if public.current_crm_company_id()<>'10000000-0000-4000-8000-000000000001'::uuid then raise exception 'tenant helper did not resolve company A'; end if;
  v_contact:=public.save_crm_contact_bundle(null,'Contact Fictitious','Company Fictitious','Owner Fictitious','Role','Department','Before',
    '30000000-0000-4000-8000-000000000001',false,'private','local_only',v_payload,array['test-tag'],null,null);
  if not exists(select 1 from public.crm_contacts c where c.id=v_contact and c.created_by=auth.uid() and c.company_id=public.current_crm_company_id() and c.sync_status='local_only') then raise exception 'local contact creation failed'; end if;
  v_created:=public.save_crm_contact_bundle(v_contact,'Contact Fictitious Edited','Company Fictitious','Owner Fictitious','Role','Department','After',
    '30000000-0000-4000-8000-000000000002',false,'private','local_only',
    '[{"kind":"phone","value":"+1 555 010 2000","label":"Mobile","is_primary":true,"is_whatsapp":true,"position":0},{"kind":"email","value":"edited@example.invalid","label":"Work","is_primary":true,"is_whatsapp":false,"position":0}]'::jsonb,
    array['test-tag'],null,null);
  if v_created<>v_contact or not exists(select 1 from public.crm_contacts where id=v_contact and notes='After' and category_id='30000000-0000-4000-8000-000000000002') then raise exception 'local edit/notes/category failed'; end if;
  if not exists(select 1 from public.crm_contact_methods where contact_id=v_contact and kind='phone' and value='+1 555 010 2000' and is_whatsapp)
     or not exists(select 1 from public.crm_contact_methods where contact_id=v_contact and kind='email' and value='edited@example.invalid') then raise exception 'local phone/email edit failed'; end if;

  update public.crm_contacts set is_favorite=true where id=v_contact returning id into v_row;
  if v_row is null then raise exception 'authenticated owner could not add favorite'; end if;
  update public.crm_contacts set is_favorite=false where id=v_contact returning id into v_row;
  if v_row is null then raise exception 'authenticated owner could not remove favorite'; end if;
  if not exists(select 1 from public.crm_contacts where id=v_contact and not is_favorite and notes='After' and display_name='Contact Fictitious Edited' and category_id='30000000-0000-4000-8000-000000000002') then raise exception 'favorite update changed other fields'; end if;

  perform set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000002',true);
  perform set_config('request.jwt.claims','{"sub":"20000000-0000-4000-8000-000000000002","app_metadata":{"crm_admin":"true"}}',true);
  select count(*) into v_count from public.crm_contacts where id=v_contact;
  if v_count<>0 then raise exception 'private contact leaked to another admin'; end if;
  begin
    perform public.save_crm_contact_bundle(v_contact,'Unauthorized Edit',null,null,null,null,null,'30000000-0000-4000-8000-000000000001',false,'private','local_only','[]'::jsonb,'{}',null,null);
    raise exception 'private edit by another user was not blocked' using errcode='XX000';
  exception when sqlstate 'P0C04' then null; end;

  perform set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000003',true);
  perform set_config('request.jwt.claims','{"sub":"20000000-0000-4000-8000-000000000003","app_metadata":{"crm_admin":"true"}}',true);
  select count(*) into v_count from public.crm_contacts where id=v_contact;
  if v_count<>0 then raise exception 'cross-company private contact leaked'; end if;
  begin
    perform public.save_crm_contact_bundle(v_contact,'Cross Tenant Edit',null,null,null,null,null,'30000000-0000-4000-8000-000000000003',false,'private','local_only','[]'::jsonb,'{}',null,null);
    raise exception 'cross-company contact edit was not blocked' using errcode='XX000';
  exception when sqlstate 'P0C04' then null; end;

  perform set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000001',true);
  perform set_config('request.jwt.claims','{"sub":"20000000-0000-4000-8000-000000000001","app_metadata":{"crm_admin":"true"}}',true);
  begin
    perform public.save_crm_contact_bundle(v_contact,'Bad Category',null,null,null,null,null,'30000000-0000-4000-8000-000000000003',false,'private','local_only','[]'::jsonb,'{}',null,null);
    raise exception 'foreign category was not blocked' using errcode='XX000';
  exception when sqlstate 'P0C05' then null; end;
  begin
    perform public.save_crm_contact_bundle(v_contact,'Bad Link',null,null,null,null,null,'30000000-0000-4000-8000-000000000001',false,'private','local_only','[]'::jsonb,'{}','customer','50000000-0000-4000-8000-000000000002');
    raise exception 'foreign commercial link was not blocked' using errcode='XX000';
  exception when sqlstate 'P0C05' then null; end;

  perform set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000004',true);
  perform set_config('request.jwt.claims','{"sub":"20000000-0000-4000-8000-000000000004","app_metadata":{"crm_admin":"true"}}',true);
  begin
    perform public.save_crm_contact_bundle(v_contact,'Inactive Membership',null,null,null,null,null,'30000000-0000-4000-8000-000000000001',false,'private','local_only','[]'::jsonb,'{}',null,null);
    raise exception 'inactive membership was not blocked' using errcode='XX000';
  exception when sqlstate '42501' then null; end;
end
$localtests$;
reset role;

-- Simulate an unavailable history relation: the RPC must fail before changes and let its statement roll back.
alter table public.google_contact_mappings rename to google_contact_mappings_temporarily_unavailable;
set role authenticated;
do $safeunavailable$
declare v_contact uuid;
begin
  perform set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000001',true);
  perform set_config('request.jwt.claims','{"sub":"20000000-0000-4000-8000-000000000001","app_metadata":{"crm_admin":"true"}}',true);
  select id into v_contact from public.crm_contacts where display_name='Contact Fictitious Edited';
  begin
    perform public.save_crm_contact_bundle(v_contact,'Must Roll Back',null,null,null,null,'Unsafe',
      '30000000-0000-4000-8000-000000000001',false,'private','local_only','[]'::jsonb,'{}',null,null);
    raise exception 'save falsely succeeded while Google history was unavailable' using errcode='XX000';
  exception when sqlstate 'P0C06' then null; end;
  if not exists(select 1 from public.crm_contacts where id=v_contact and display_name='Contact Fictitious Edited' and notes='After') then
    raise exception 'failed history confirmation changed contact data';
  end if;
end
$safeunavailable$;
reset role;
alter table public.google_contact_mappings_temporarily_unavailable rename to google_contact_mappings;

-- Seed an existing authorized secondary account's linked history, and assert the RPC refuses without changing it.
insert into public.google_contact_mappings(company_id,google_account_id,contact_id,source,resource_name,remote_etag,base_snapshot,sync_enabled,suppressed)
select c.company_id,'40000000-0000-4000-8000-000000000002',c.id,'contacts','people/fictitious-secondary','etag-fictitious','{"displayName":"Remote"}',true,false
from public.crm_contacts c where c.display_name='Contact Fictitious Edited';
insert into public.google_contact_sync_queue(company_id,google_account_id,contact_id,operation,status,local_version,created_by)
select c.company_id,'40000000-0000-4000-8000-000000000002',c.id,'update','done',c.version,'20000000-0000-4000-8000-000000000002'
from public.crm_contacts c where c.display_name='Contact Fictitious Edited';
insert into public.customers(id,company_id) values('50000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002');

set role authenticated;
do $historytests$
declare v_contact uuid;
begin
  perform set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000001',true);
  perform set_config('request.jwt.claims','{"sub":"20000000-0000-4000-8000-000000000001","app_metadata":{"crm_admin":"true"}}',true);
  select id into v_contact from public.crm_contacts where display_name='Contact Fictitious Edited';
  begin
    perform public.save_crm_contact_bundle(v_contact,'Must Stay Unchanged',null,null,null,null,null,'30000000-0000-4000-8000-000000000001',false,'private','local_only','[]'::jsonb,'{}',null,null);
    raise exception 'Google history was not guarded' using errcode='XX000';
  exception when sqlstate 'P0C01' then null; end;
  if not exists(select 1 from public.crm_contacts where id=v_contact and display_name='Contact Fictitious Edited' and notes='After') then raise exception 'failed history edit changed contact data'; end if;
end
$historytests$;
reset role;
do $historypreserved$
declare v_contact uuid; v_count integer;
begin
  select id into v_contact from public.crm_contacts where display_name='Contact Fictitious Edited';
  select count(*) into v_count from public.google_contact_mappings where contact_id=v_contact and google_account_id='40000000-0000-4000-8000-000000000002' and resource_name='people/fictitious-secondary';
  if v_count<>1 then raise exception 'mapping history was changed by the failed edit'; end if;
  select count(*) into v_count from public.google_contact_sync_queue where contact_id=v_contact and status='done';
  if v_count<>1 then raise exception 'completed queue history was changed'; end if;
end
$historypreserved$;

-- Test read-only Other Contacts mapping guard and a processing sync row guard.
insert into public.crm_contacts(id,company_id,created_by,category_id,display_name,source,sync_preference,sync_status)
values('60000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','Google Other Contact','google','local_only','local_only');
insert into public.google_contact_mappings(company_id,google_account_id,contact_id,source,resource_name,sync_enabled,suppressed)
values('10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','other_contacts','otherContacts/fictitious',false,false);
insert into public.crm_contacts(id,company_id,created_by,category_id,display_name,source,sync_preference,sync_status)
values('60000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','Sync Contact','crm','bidirectional','pending');
insert into public.google_contact_sync_queue(company_id,google_account_id,contact_id,operation,status,created_by)
values('10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000002','update','processing','20000000-0000-4000-8000-000000000001');
set role authenticated;
do $synctests$
declare v_count integer;
begin
  perform set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000001',true);
  perform set_config('request.jwt.claims','{"sub":"20000000-0000-4000-8000-000000000001","app_metadata":{"crm_admin":"true"}}',true);
  begin
    perform public.save_crm_contact_bundle('60000000-0000-4000-8000-000000000001','Readonly edit',null,null,null,null,null,'30000000-0000-4000-8000-000000000001',false,'private','bidirectional','[]'::jsonb,'{}',null,null);
    raise exception 'Other Contacts write was not blocked' using errcode='XX000';
  exception when sqlstate 'P0C03' then null; end;
  begin
    perform public.save_crm_contact_bundle('60000000-0000-4000-8000-000000000002','Concurrent edit',null,null,null,null,null,'30000000-0000-4000-8000-000000000001',false,'private','bidirectional','[]'::jsonb,'{}',null,null);
    raise exception 'processing sync edit was not blocked' using errcode='XX000';
  exception when sqlstate 'P0C02' then null; end;
  select count(*) into v_count from public.google_contact_sync_queue where contact_id='60000000-0000-4000-8000-000000000002' and status='processing';
  if v_count<>1 then raise exception 'processing queue changed on failed edit'; end if;
end
$synctests$;
reset role;

-- Favorite grants and RLS are intentionally unchanged; Google table permissions remain column-select only.
do $granttests$
begin
  if has_column_privilege('authenticated','public.crm_contacts','is_favorite','UPDATE') is not true then raise exception 'favorite UPDATE grant absent'; end if;
  if has_table_privilege('authenticated','public.google_contact_mappings','UPDATE')
     or has_table_privilege('authenticated','public.google_contact_sync_queue','UPDATE')
     or has_table_privilege('authenticated','public.google_contacts_accounts','SELECT') then raise exception 'Google table grant expanded'; end if;
end
$granttests$;
select 'contacts_s5c4f_postgres_targeted_tests_passed' as result;
