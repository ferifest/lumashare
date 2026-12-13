import express from 'express';
import multer from 'multer';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { randomBytes, createHmac, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, 'uploads'));
const PUBLIC_DIR = path.join(__dirname, 'public');
const INDEX_FILE = path.join(DATA_DIR, 'files.json');
const SESSION_SECRET_FILE = path.join(DATA_DIR, 'session-secret');
const MAX_FILE_SIZE_MB = Math.max(1, Number(process.env.MAX_FILE_SIZE_MB || 1024));
const MAX_FILES_PER_UPLOAD = Math.max(1, Math.min(50, Number(process.env.MAX_FILES_PER_UPLOAD || 20)));
const MAX_FILE_SIZE = MAX_FILE_SIZE_MB * 1024 * 1024;

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
if (!fs.existsSync(INDEX_FILE)) fs.writeFileSync(INDEX_FILE, '[]', 'utf8');
if (!process.env.SESSION_SECRET && !fs.existsSync(SESSION_SECRET_FILE)) fs.writeFileSync(SESSION_SECRET_FILE, randomBytes(48).toString('hex'), { mode: 0o600 });
const SESSION_SECRET = process.env.SESSION_SECRET || fs.readFileSync(SESSION_SECRET_FILE, 'utf8').trim();
const ALLOWED_ORIGINS = new Set((process.env.CORS_ALLOWED_ORIGINS || '').split(',').map((value) => value.trim()).filter(Boolean));

app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'same-origin' },
  contentSecurityPolicy: { directives: {
    defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'"],
    imgSrc: ["'self'", 'blob:', 'data:'], mediaSrc: ["'self'", 'blob:'],
    connectSrc: ["'self'"], objectSrc: ["'none'"], frameAncestors: ["'none'"],
    upgradeInsecureRequests: null
  } }
}));
app.use(express.json({ limit: '64kb' }));

// Optional credentialed CORS for an independently hosted frontend such as GitHub Pages.
app.use((req, res, next) => {
  const origin = req.get('origin');
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Vary', 'Origin');
  }
  if (req.method === 'OPTIONS') {
    if (!origin || !ALLOWED_ORIGINS.has(origin)) return res.sendStatus(403);
    return res.sendStatus(204);
  }
  next();
});

// Give each browser a signed anonymous session so its library is not shared with other visitors.
function sessionSignature(sessionId) {
  return createHmac('sha256', SESSION_SECRET).update(sessionId).digest('hex');
}
app.use((req, res, next) => {
  const cookie = (req.headers.cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith('lumashare_sid='));
  let value = '';
  try { value = cookie ? decodeURIComponent(cookie.slice('lumashare_sid='.length)) : ''; } catch {}
  const [sessionId, signature] = value.split('.');
  let valid = false;
  if (sessionId && signature && /^[A-Za-z0-9_-]{20,}$/.test(sessionId) && /^[a-f0-9]{64}$/.test(signature)) {
    const expected = Buffer.from(sessionSignature(sessionId));
    const supplied = Buffer.from(signature);
    valid = expected.length === supplied.length && timingSafeEqual(expected, supplied);
  }
  const id = valid ? sessionId : randomBytes(24).toString('base64url');
  req.ownerId = id;
  if (!valid) {
    const origin = req.get('origin');
    const requestProtocol = req.get('x-forwarded-proto')?.split(',')[0] || req.protocol;
    const requestOrigin = `${requestProtocol}://${req.get('host')}`;
    const crossOrigin = Boolean(origin && origin !== requestOrigin);
    const secure = req.secure || requestProtocol === 'https' || crossOrigin;
    const sameSite = crossOrigin ? 'None' : 'Lax';
    res.append('Set-Cookie', `lumashare_sid=${id}.${sessionSignature(id)}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=31536000${secure ? '; Secure' : ''}`);
  }
  next();
});
app.use(express.static(PUBLIC_DIR, { extensions: ['html'], maxAge: '1h' }));

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 180, standardHeaders: 'draft-7',
  legacyHeaders: false, message: { error: 'Слишком много запросов. Попробуйте чуть позже.' }
});
const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-7',
  legacyHeaders: false, message: { error: 'Слишком много загрузок. Попробуйте позже.' }
});
app.use('/api', apiLimiter);

function readIndex() {
  try {
    const parsed = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    console.error('Cannot read upload index:', error);
    return [];
  }
}
function writeIndex(items) {
  const temporary = `${INDEX_FILE}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(items, null, 2), 'utf8');
  fs.renameSync(temporary, INDEX_FILE);
}
function safeExtension(originalName) {
  const extension = path.extname(originalName || '').toLowerCase();
  return /^\.[a-z0-9]{1,12}$/.test(extension) ? extension : '';
}
function makeId() { return randomBytes(9).toString('base64url'); }
function publicBase(req) {
  if (process.env.PUBLIC_BASE_URL) return process.env.PUBLIC_BASE_URL.replace(/\/$/, '');
  const protocol = req.get('x-forwarded-proto')?.split(',')[0] || req.protocol;
  return `${protocol}://${req.get('host')}`;
}

const storage = multer.diskStorage({
  destination: (_req, _file, callback) => callback(null, UPLOAD_DIR),
  filename: (_req, file, callback) => callback(null, `${makeId()}${safeExtension(file.originalname)}`)
});
const upload = multer({ storage, limits: { fileSize: MAX_FILE_SIZE, files: MAX_FILES_PER_UPLOAD } });

app.get('/api/health', (_req, res) => res.json({ ok: true, maxFileSizeMb: MAX_FILE_SIZE_MB, maxFilesPerUpload: MAX_FILES_PER_UPLOAD }));
app.get('/api/files', (_req, res) => {
  const files = readIndex().filter((file) => file.ownerId === _req.ownerId).sort((a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime()).slice(0, 500);
  res.json({ files });
});

app.post('/api/upload', uploadLimiter, (req, res, next) => {
  upload.array('files', MAX_FILES_PER_UPLOAD)(req, res, (error) => {
    if (error) return next(error);
    try {
      const incoming = req.files || [];
      if (!incoming.length) return res.status(400).json({ error: 'Выберите хотя бы один файл.' });
      const current = readIndex();
      const uploadedAt = new Date().toISOString();
      const created = incoming.map((file) => {
        const id = path.parse(file.filename).name;
        return { id, ownerId: req.ownerId, originalName: file.originalname, storedName: file.filename,
          mimeType: file.mimetype || 'application/octet-stream', size: file.size, uploadedAt, url: `/f/${id}` };
      });
      writeIndex([...created, ...current]);
      res.status(201).json({ files: created.map(({ storedName, ...item }) => ({ ...item, url: `${publicBase(req)}${item.url}` })) });
    } catch (writeError) {
      for (const file of req.files || []) fs.rmSync(file.path, { force: true });
      next(writeError);
    }
  });
});

app.delete('/api/files/:id', (req, res) => {
  const items = readIndex();
  const target = items.find((item) => item.id === req.params.id && item.ownerId === req.ownerId);
  if (!target) return res.status(404).json({ error: 'Файл не найден.' });
  fs.rmSync(path.join(UPLOAD_DIR, path.basename(target.storedName)), { force: true });
  writeIndex(items.filter((item) => item.id !== target.id));
  res.json({ ok: true });
});

app.get('/f/:id', (req, res) => {
  const item = readIndex().find((entry) => entry.id === req.params.id);
  if (!item) return res.status(404).send('Файл не найден или уже удалён.');
  const filePath = path.join(UPLOAD_DIR, path.basename(item.storedName));
  if (!fs.existsSync(filePath)) return res.status(404).send('Файл больше не хранится на сервере.');
  const mime = item.mimeType || 'application/octet-stream';
  const isSafeInline = /^(image\/(png|jpeg|gif|webp|avif)|video\/(mp4|webm|ogg)|audio\/(mpeg|mp4|ogg|wav|webm)|application\/pdf|text\/plain)$/.test(mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  if (req.query.download === '1' || !isSafeInline) return res.download(filePath, item.originalName);
  res.type(mime);
  res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(item.originalName).replace(/['()]/g, '')}"`);
  res.sendFile(filePath);
});

app.get('/{*splat}', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));
app.use((error, _req, res, _next) => {
  console.error(error);
  if (error instanceof multer.MulterError) {
    const message = error.code === 'LIMIT_FILE_SIZE' ? `Файл превышает лимит ${MAX_FILE_SIZE_MB} МБ.`
      : error.code === 'LIMIT_FILE_COUNT' ? `За раз можно загрузить не более ${MAX_FILES_PER_UPLOAD} файлов.`
      : 'Не удалось обработать загрузку.';
    return res.status(413).json({ error: message });
  }
  res.status(500).json({ error: 'Внутренняя ошибка сервера. Попробуйте ещё раз.' });
});

app.listen(PORT, () => {
  console.log(`LumaShare is running on http://localhost:${PORT}`);
  console.log(`Uploads: ${UPLOAD_DIR} · Limit: ${MAX_FILE_SIZE_MB} MB per file`);
});
