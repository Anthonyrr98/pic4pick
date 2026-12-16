create table public.ios_gallery_revision (
  singleton boolean primary key default true check (singleton),
  revision uuid not null default gen_random_uuid()
);

insert into public.ios_gallery_revision default values;

alter table public.ios_gallery_revision enable row level security;
revoke all on public.ios_gallery_revision from public, anon, authenticated, service_role;
grant select on public.ios_gallery_revision to anon;
grant select, update on public.ios_gallery_revision to service_role;

create policy "Public can read the iOS gallery revision"
  on public.ios_gallery_revision for select to anon using (true);

create function public.advance_ios_gallery_revision()
returns trigger
language plpgsql security invoker set search_path = ''
as $$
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
    if not exists (
      select 1
      from old_photos as before
      full join new_photos as after using (id)
      where ((before.status = 'approved' and before.hidden is false)
          or (after.status = 'approved' and after.hidden is false))
        and (to_jsonb(before) - array['updated_at', 'reject_reason'])
          is distinct from (to_jsonb(after) - array['updated_at', 'reject_reason'])
    ) then
      return null;
    end if;
  end if;

  -- Change the opaque token in the same transaction as the photo writes.
  update public.ios_gallery_revision set revision = gen_random_uuid() where singleton;
  return null;
end;
$$;

revoke all on function public.advance_ios_gallery_revision() from public, anon, authenticated, service_role;

create trigger ios_gallery_revision_insert
  after insert on public.photos
  referencing new table as new_photos
  for each statement execute function public.advance_ios_gallery_revision();

create trigger ios_gallery_revision_update
  after update on public.photos
  referencing old table as old_photos new table as new_photos
  for each statement execute function public.advance_ios_gallery_revision();

create trigger ios_gallery_revision_delete
  after delete on public.photos
  referencing old table as old_photos
  for each statement execute function public.advance_ios_gallery_revision();

create trigger ios_gallery_revision_truncate
  after truncate on public.photos
  for each statement execute function public.advance_ios_gallery_revision();

notify pgrst, 'reload schema';
