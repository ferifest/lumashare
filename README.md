# LumaShare

A minimal file-sharing site for images, video, documents, archives, and other files.

## Live site

https://ferifest.github.io/lumashare/

## Stack

- GitHub Pages static frontend
- Supabase Auth with anonymous browser sessions
- Supabase Storage bucket: `lumashare-files`
- Supabase Postgres tables: `files`, `share_links`
- Supabase Edge Functions: `resolve-short-link`, `create-short-link`
- Free URL shortening via the is.gd API

## Sharing links

LumaShare asks the is.gd API to shorten the public Supabase Storage URL and saves the returned URL in `share_links.external_url`. If is.gd is unavailable or rate-limited, the frontend falls back to a GitHub Pages hash link resolved by `resolve-short-link`.

is.gd links are permanent and cannot be deleted or retargeted. Deleting a file removes the Storage object, so an already created is.gd URL will still exist but its destination will no longer be available.

## Limits

- Maximum file size: 50 MiB.
- Files larger than 6 MiB use resumable TUS uploads.
- The library belongs to the browser's anonymous Auth session. Clearing site data or changing browsers creates a new library.
- The bucket is public: anyone with a direct share URL can access that file.
- The frontend includes only the Supabase publishable key. Never expose a service-role or secret key.

## Local development

The hosted frontend is static and uses Supabase directly. The original Node.js server remains available for separate self-hosted use.
