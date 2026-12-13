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
- Free URL shortening via the v.gd API with custom 5-character slugs

## Sharing links

Every new file receives a short URL such as `https://v.gd/aB3x7`. The Edge Function checks ownership, requests an available 5-character slug from v.gd, and saves the resulting URL in `share_links.external_url`. If v.gd is unavailable or rate-limited, LumaShare falls back to its own GitHub Pages hash URL.

v.gd short URLs are permanent and cannot be deleted or retargeted. Deleting a file removes its Storage object, so an already created external short URL remains registered but its destination no longer exists.

## Limits

- Maximum file size: 50 MiB.
- Files larger than 6 MiB use resumable TUS uploads.
- A browser's anonymous Auth session owns its library. Clearing site data or changing browsers creates a new library.
- The bucket is public: anyone with a direct share URL can access that file.
- The frontend includes only the Supabase publishable key. Never expose a service-role or secret key.

## Buttons and controls

The upload picker, drag-and-drop zone, clipboard paste, selected-file removal, clear selection, upload, recent uploads, library drawer, search, filters, refresh, copy-short-link, download, and delete actions are wired in the frontend module.

## Local development

The hosted frontend is static and uses Supabase directly. The original Node.js server remains available for separate self-hosted use.
