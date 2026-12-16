-- Older apps still use revision for both content and likes. New apps can
-- refresh just the counts when the public catalog itself is unchanged.
alter table public.ios_gallery_revision
  add column catalog_revision uuid not null default gen_random_uuid();

create or replace function public.advance_ios_gallery_revision()
returns trigger
language plpgsql security invoker set search_path = ''
as $$
declare
  catalog_changed boolean := true;
  likes_changed boolean;
begin
  if tg_op = 'INSERT' then
    if not exists (select 1 from new_photos where status = 'approved' and hidden is false) then
      return null;
    end if;
  elsif tg_op = 'DELETE' then
    if not exists (select 1 from old_photos where status = 'approved' and hidden is false) then
      return null;
    end if;
  elsif tg_op = 'UPDATE' then
    -- Include both sides of a visibility change and all rows of bulk updates.
    select bool_or((to_jsonb(o) - array['updated_at', 'reject_reason', 'likes'])
                     is distinct from (to_jsonb(n) - array['updated_at', 'reject_reason', 'likes'])),
           bool_or(o.likes is distinct from n.likes)
      into catalog_changed, likes_changed
      from old_photos o full join new_photos n using (id)
      where (o.status = 'approved' and o.hidden is false)
         or (n.status = 'approved' and n.hidden is false);
    if not coalesce(catalog_changed or likes_changed, false) then
      return null;
    end if;
  end if;

  -- Publishing, unpublishing, edits and truncation invalidate both tokens.
  update public.ios_gallery_revision
     set revision = gen_random_uuid(),
         catalog_revision = case when catalog_changed then gen_random_uuid() else catalog_revision end
   where singleton;
  return null;
end;
$$;

notify pgrst, 'reload schema';
