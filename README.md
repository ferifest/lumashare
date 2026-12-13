# LumaShare

Minimal self-hosted file sharing. Upload images, videos, documents, archives, audio, and other file types; get direct share URLs; manage previous uploads in a searchable server-backed library.

## Features

- Drag-and-drop, file picker, and clipboard paste (Ctrl+V).
- Multi-file uploads with progress.
- Direct share links with safe inline previews for common media and PDF types.
- Searchable library with file-type filters, copy, download, and delete actions.
- Responsive minimalist UI, subtle motion, and reduced-motion support.
- Configurable file-size and count limits.
- Persistent local filesystem storage.
- A signed anonymous browser session keeps each visitor's library separate; share URLs remain public to anyone who has the link.

## GitHub Pages

The repository includes a GitHub Actions workflow that publishes the static frontend from `public/` to `https://ferifest.github.io/lumashare/`. In repository Settings → Pages, set the publishing source to **GitHub Actions**. The first deployment then runs automatically on pushes to `main`.

GitHub Pages is static hosting only: it cannot run `server.js`, accept uploads, store user files, or provide the `/api` endpoints. The Pages site therefore shows the full interface in static mode until a separate HTTPS API server is configured. Set `window.LUMASHARE_API_BASE` in `public/config.js` to that server's origin, and configure its CORS allow-list for `https://ferifest.github.io` with credentialed requests. The backend must use HTTPS and allow cross-site session cookies.

## Run locally

Requires Node.js 20+.

```bash
npm install
cp .env.example .env
npm start
```

Open http://localhost:3000.

## Run with Docker

```bash
docker compose up -d --build
```

Open http://localhost:3000. Docker Compose keeps uploaded files and the library/session index in persistent volumes. Run `docker compose down` to stop the service; keep the volumes to preserve data.

## Configuration

- `PORT` (default `3000`)
- `DATA_DIR` (default `./data`)
- `UPLOAD_DIR` (default `./uploads`)
- `MAX_FILE_SIZE_MB` (default `1024`)
- `MAX_FILES_PER_UPLOAD` (default `20`)
- `PUBLIC_BASE_URL` (optional canonical public URL)
- `CORS_ALLOWED_ORIGINS` (comma-separated allowed frontend origins when the API is hosted separately)

**Deployment note:** this is a Node.js application, not a static site. GitHub Pages cannot run the upload API or store user files. Deploy the server to a Node host with persistent storage mounted at `DATA_DIR` and `UPLOAD_DIR`; ephemeral disks lose uploads on restart/redeploy. Use HTTPS and set `PUBLIC_BASE_URL` in production. Each browser has a signed anonymous session for its own library; clearing cookies creates a new empty library. Share links are public to anyone who has the link. Add account authentication, quotas, malware scanning, and object storage before opening a large public upload service.

## API

- `GET /api/health`
- `GET /api/files`
- `POST /api/upload` (`multipart/form-data`, one or more `files` fields)
- `DELETE /api/files/:id`
- `GET /f/:id` (add `?download=1` to force download)

## License

MIT.
