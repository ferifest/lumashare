-- Short share codes for LumaShare files.
create table if not exists public.share_links (
  code text primary key check (code ~ '^[A-Za-z0-9]{6}$'),
  file_id uuid not null unique references public.files(id) on delete cascade,
  storage_path text not null,
  created_at timestamptz not null default now()
);
create index if not exists share_links_file_id_idx on public.share_links(file_id);
alter table public.share_links enable row level security;
revoke all on public.share_links from public, anon, authenticated;
grant select on public.share_links to anon, authenticated;
grant insert, delete on public.share_links to authenticated;
create policy "Anyone can resolve a short share code" on public.share_links
for select to anon, authenticated using (true);
create policy "Owners can create short share codes" on public.share_links
for insert to authenticated with check (
  coalesce(((select auth.jwt())->>'is_anonymous')::boolean,false)
  and exists(select 1 from public.files f where f.id=share_links.file_id
  and f.owner_id=(select auth.uid()) and f.storage_path=share_links.storage_path)
);
create policy "Owners can remove their short share codes" on public.share_links
for delete to authenticated using (
  exists(select 1 from public.files f where f.id=share_links.file_id and f.owner_id=(select auth.uid()))
);
