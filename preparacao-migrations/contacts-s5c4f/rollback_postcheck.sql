-- Read-only assertion after rollback: the prior function body is restored.
do $rollbackcheck$
declare v_source text;
begin
  select p.prosrc into v_source from pg_proc p
   where p.oid=to_regprocedure('public.save_crm_contact_bundle(uuid,text,text,text,text,text,text,uuid,boolean,text,text,jsonb,text[],text,uuid)');
  if v_source is null or position('set status=''cancelled''' in lower(v_source))=0
     or position('set contact_id=null,suppressed=true,sync_enabled=false' in lower(v_source))=0 then
    raise exception 'Rollback did not restore the exact baseline function.';
  end if;
end
$rollbackcheck$;
