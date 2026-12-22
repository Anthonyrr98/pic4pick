create function public.complete_spatial_job_oss(
  p_photo_id uuid, p_generation uuid, p_lease_token uuid, p_width integer, p_height integer, p_model text
)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  if nullif(btrim(p_model),'') is null then raise exception 'Missing spatial model version'; end if;
  if not public.complete_spatial_job(p_photo_id,p_generation,p_lease_token,p_width,p_height) then return false; end if;
  update public.photo_spatial set storage_backend='oss',model=p_model
    where photo_id=p_photo_id and generation=p_generation;
  return true;
end $$;

revoke all on function public.complete_spatial_job_oss(uuid,uuid,uuid,integer,integer,text) from public,anon,authenticated;
grant execute on function public.complete_spatial_job_oss(uuid,uuid,uuid,integer,integer,text) to service_role;

-- Older workers still identify their results as V1 when replacing a photo.
create or replace function public.complete_spatial_job_oss(
  p_photo_id uuid, p_generation uuid, p_lease_token uuid, p_width integer, p_height integer
)
returns boolean language sql security invoker set search_path='' as $$
  select public.complete_spatial_job_oss(p_photo_id,p_generation,p_lease_token,p_width,p_height,
    'sharpdepth-v1-unidepth-v1-vitl-fp32-768');
$$;
