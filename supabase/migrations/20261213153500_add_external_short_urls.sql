-- Persist the free is.gd URL returned for each uploaded file.
alter table public.share_links add column if not exists external_url text;
grant update on public.share_links to authenticated;
drop policy if exists "Owners can update their short share links" on public.share_links;
create policy "Owners can update their short share links"
on public.share_links for update to authenticated
using (
  coalesce(((select auth.jwt())->>'is_anonymous')::boolean,false)
  and exists (select 1 from public.files f
    where f.id=share_links.file_id and f.owner_id=(select auth.uid()))
)
with check (
  coalesce(((select auth.jwt())->>'is_anonymous')::boolean,false)
  and exists (select 1 from public.files f
    where f.id=share_links.file_id and f.owner_id=(select auth.uid()))
);
