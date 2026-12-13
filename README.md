# LumaShare

Minimal file sharing site: upload an image, video, document, archive, or other file and share a compact URL.

## Hosted site

<https://ferifest.github.io/lumashare/>

## Stack

- GitHub Pages for the static frontend.
- Supabase Auth anonymous sessions for browser-scoped libraries.
- Supabase Storage bucket `lumashare-files` for file objects.
- Supabase Postgres `public.files` for upload metadata.
- `public.share_links` for random six-character codes.
- Supabase Edge Function `resolve-short-link` to resolve a code without exposing the private code table.

## Short links

A file gets a six-character base62 code. The copied URL looks like:

`https://ferifest.github.io/lumashare/#/aB3xY7`

Opening it calls the `resolve-short-link` Edge Function and redirects to the public Storage object. The code table is private to the owner; public resolution returns only the target URL. A custom short domain can reduce the URL prefix further.

## Limits and privacy

- Max file size: 50 MiB (set on the Storage bucket).
- Files over 6 MiB use resumable TUS uploads.
- A browser's anonymous Auth session owns its library. Clearing browser data creates a new, empty library.
- The bucket is public: anyone with a direct share URL can view or download the file.
- The frontend includes only the Supabase publishable key. Never put a secret or service-role key into `public/config.js`.

## Local development

The hosted frontend is static. The previous Node.js server remains available for self-hosting, but current GitHub Pages uploads use Supabase directly.
