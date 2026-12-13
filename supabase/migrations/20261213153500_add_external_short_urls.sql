-- v.gd share URLs are 5-character custom slugs saved in this column.
alter table public.share_links add column if not exists external_url text;
