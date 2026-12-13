-- Applied to Supabase project uqatfutmnmivmdkuwvnl as migration replace_wanted_level_with_lumashare.
drop table if exists public.wanted_widgets cascade;
drop function if exists public.admin_change_level(text, uuid, text, integer) cascade;
drop function if exists public.admin_change_password(text, text, text) cascade;
drop function if exists public.admin_create_widget(text, text) cascade;
drop function if exists public.admin_delete_widget(text, uuid) cascade;
drop function if exists public.admin_get_widget(text, uuid) cascade;
drop function if exists public.admin_list_widgets(text) cascade;
drop function if exists public.admin_login(text, text) cascade;
drop function if exists public.admin_logout(text) cascade;
drop function if exists public.admin_rotate_display_token(text, uuid) cascade;
drop function if exists public.admin_save_widget(text, uuid, text, jsonb) cascade;
drop function if exists public.admin_validate_session(text) cascade;
drop function if exists public.get_display_state(text) cascade;

create table if not exists public.files (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  storage_path text not null unique,
  original_name text not null,
  mime_type text not null default 'application/octet-stream',
  size_bytes bigint not null check (size_bytes >= 0),
  created_at timestamptz not null default now()
);
create index if not exists files_owner_created_idx on public.files(owner_id,created_at desc);
alter table public.files enable row level security;
create policy "LumaShare owners can view their files" on public.files for select to authenticated using (owner_id=(select auth.uid()) and coalesce((select (auth.jwt()->>'is_anonymous')::boolean),false));
create policy "LumaShare anonymous users can add their files" on public.files for insert to authenticated with check (owner_id=(select auth.uid()) and coalesce((select (auth.jwt()->>'is_anonymous')::boolean),false));
create policy "LumaShare owners can delete their files" on public.files for delete to authenticated using (owner_id=(select auth.uid()) and coalesce((select (auth.jwt()->>'is_anonymous')::boolean),false));
grant select,insert,delete on public.files to authenticated;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('lumashare-files','lumashare-files',true,52428800,null)
on conflict(id) do update set name=excluded.name,public=excluded.public,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
create policy "LumaShare users upload to their own folder" on storage.objects for insert to authenticated with check (bucket_id='lumashare-files' and (storage.foldername(name))[1]=(select auth.uid())::text and coalesce((select (auth.jwt()->>'is_anonymous')::boolean),false));
create policy "LumaShare users delete from their own folder" on storage.objects for delete to authenticated using (bucket_id='lumashare-files' and (storage.foldername(name))[1]=(select auth.uid())::text and coalesce((select (auth.jwt()->>'is_anonymous')::boolean),false));
