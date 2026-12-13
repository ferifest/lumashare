import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { Upload as TusUpload } from 'https://cdn.jsdelivr.net/npm/tus-js-client@4/+esm';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const STORAGE_CONFIG = window.LUMASHARE_STORAGE_CONFIG || {};
const SUPABASE_URL = String(STORAGE_CONFIG.url || '');
const SUPABASE_KEY = String(STORAGE_CONFIG.publishableKey || '');
const STORAGE_BUCKET = String(STORAGE_CONFIG.bucket || 'lumashare-files');
const PROJECT_REF = String(STORAGE_CONFIG.projectRef || '');
const STORAGE_READY = Boolean(SUPABASE_URL && SUPABASE_KEY && PROJECT_REF);
const MAX_FILE_SIZE_MB = 50;
const MAX_FILES_PER_UPLOAD = 20;
let supabaseClient = null;
let currentUserId = null;
const state = { selected: [], files: [], filter: 'all', search: '', maxFileSizeMb: MAX_FILE_SIZE_MB, maxFilesPerUpload: MAX_FILES_PER_UPLOAD, uploading: false, previewUrls: [] };
const elements = {
  input: $('#file-input'), dropzone: $('#dropzone'), selection: $('#selection-panel'),
  selectedFiles: $('#selected-files'), selectionSummary: $('#selection-summary'),
  uploadButton: $('#upload-button'), progressTrack: $('#progress-track'), progressBar: $('#progress-bar'),
  results: $('#result-list'), recentGrid: $('#recent-grid'), recentCount: $('#recent-count'),
  libraryCount: $('#library-count'), drawerCount: $('#drawer-count'), drawer: $('#library-drawer'),
  backdrop: $('#library-backdrop'), libraryBody: $('#library-body'), librarySearch: $('#library-search'),
  toastRegion: $('#toast-region')
};
const icons = {
  copy: '<svg viewBox="0 0 20 20"><rect x="7" y="7" width="9" height="10" rx="1.7"/><path d="M12 7V4.8A1.8 1.8 0 0 0 10.2 3H5.8A1.8 1.8 0 0 0 4 4.8v6.4A1.8 1.8 0 0 0 5.8 13H7"/></svg>'
};
function formatSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} Б`;
  const units = ['КБ', 'МБ', 'ГБ', 'ТБ']; let value = bytes / 1024; let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return `${value.toLocaleString('ru-RU', { maximumFractionDigits: value < 10 ? 1 : 0 })} ${units[unit]}`;
}
function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(date);
}
function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}
function getCategory(file) {
  const mime = file.mimeType || file.type || '';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  return 'other';
}
function getShortType(file) {
  const name = file.originalName || file.name || ''; const ext = name.split('.').pop();
  if (ext && ext.length <= 5 && ext.toLowerCase() !== name.toLowerCase()) return ext.toUpperCase();
  const mime = file.mimeType || file.type || '';
  if (mime.startsWith('image/')) return 'IMG';
  if (mime.startsWith('video/')) return 'VID';
  if (mime.startsWith('audio/')) return 'AUD';
  if (mime === 'application/pdf') return 'PDF';
  return 'FILE';
}
function toast(message, type = 'success') {
  const node = document.createElement('div'); node.className = `toast ${type === 'error' ? 'error' : ''}`;
  node.textContent = message; elements.toastRegion.append(node); window.setTimeout(() => node.remove(), 3200);
}
async function copyText(value) {
  try {
    if (navigator.clipboard?.writeText && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
    } else {
      const area = document.createElement('textarea');
      area.value = value;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      area.style.pointerEvents = 'none';
      document.body.append(area);
      area.select();
      const copied = document.execCommand('copy');
      area.remove();
      if (!copied) throw new Error('Clipboard permission denied');
    }
    toast('Короткая ссылка скопирована');
  } catch {
    toast('Не удалось скопировать ссылку. Выделите её и скопируйте вручную.', 'error');
  }
}
function shortUrlForCode(code) {
  return `${location.origin}${location.pathname}#/${code}`;
}
function absoluteUrl(file) {
  return file.externalShortUrl || file.shortUrl || (file.shortCode ? shortUrlForCode(file.shortCode) : new URL(file.url, location.origin).href);
}
function generateShortCode() {
  const alphabet = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const random = new Uint8Array(6);
  crypto.getRandomValues(random);
  return [...random].map((value) => alphabet[value % alphabet.length]).join('');
}
async function createShortCode(fileId, storagePath) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = generateShortCode();
    const { data, error } = await supabaseClient.from('share_links')
      .insert({ code, file_id: fileId, storage_path: storagePath })
      .select('code').single();
    if (!error) return data.code;
    if (error.code === '23505') {
      const { data: existing, error: lookupError } = await supabaseClient.from('share_links')
        .select('code').eq('file_id', fileId).maybeSingle();
      if (lookupError) throw lookupError;
      if (existing?.code) return existing.code;
      continue;
    }
    throw error;
  }
  throw new Error('Не удалось создать короткую ссылку. Повторите попытку.');
}

async function createExternalShortUrl(fileId) {
  const { data, error } = await supabaseClient.functions.invoke('create-short-link', {
    body: { fileId }
  });
  if (error) throw error;
  if (!data?.shortUrl || !/^https:\/\/v\.gd\/[A-Za-z0-9]{5}$/.test(data.shortUrl)) {
    throw new Error('Сервис не вернул корректную короткую ссылку.');
  }
  return data.shortUrl;
}
function addFiles(fileList) {
  const incoming = [...fileList].filter((file) => file instanceof File);
  if (!incoming.length) return;
  const available = Math.max(0, state.maxFilesPerUpload - state.selected.length);
  const accepted = incoming.slice(0, available);
  const tooLarge = accepted.filter((file) => file.size > state.maxFileSizeMb * 1024 * 1024);
  const valid = accepted.filter((file) => file.size <= state.maxFileSizeMb * 1024 * 1024);
  if (tooLarge.length) toast(`Превышен лимит ${state.maxFileSizeMb} МБ: ${tooLarge[0].name}`, 'error');
  if (incoming.length > available) toast(`Можно выбрать не более ${state.maxFilesPerUpload} файлов за раз`, 'error');
  for (const file of valid) {
    const duplicate = state.selected.some((item) => item.name === file.name && item.size === file.size && item.lastModified === file.lastModified);
    if (!duplicate) state.selected.push(file);
  }
  renderSelection();
}
function renderSelection() {
  state.previewUrls.forEach((url) => URL.revokeObjectURL(url));
  state.previewUrls = [];
  const hasFiles = state.selected.length > 0; elements.selection.hidden = !hasFiles;
  $('#dropzone-content').style.opacity = hasFiles ? '.72' : '1';
  elements.selectionSummary.textContent = hasFiles ? `${state.selected.length} · ${formatSize(state.selected.reduce((sum, item) => sum + item.size, 0))}` : '';
  elements.selectedFiles.innerHTML = state.selected.map((file, index) => {
    const objectUrl = file.type.startsWith('image/') ? URL.createObjectURL(file) : '';
    if (objectUrl) state.previewUrls.push(objectUrl);
    const icon = objectUrl ? `<img src="${objectUrl}" alt="">` : escapeHtml(getShortType({ name: file.name, type: file.type }));
    return `<div class="file-row" data-index="${index}"><div class="file-type-icon">${icon}</div><div class="file-info"><span class="file-name">${escapeHtml(file.name)}</span><span class="file-size">${formatSize(file.size)}</span></div><button class="remove-file" type="button" aria-label="Убрать файл" data-remove="${index}">×</button></div>`;
  }).join('');
}
function renderResultFiles(files) {
  elements.results.innerHTML = files.map((file) => `<div class="result-card"><div class="result-success">✓</div><div class="result-main"><span class="result-name">${escapeHtml(file.originalName)}</span><span class="result-url">${escapeHtml(absoluteUrl(file))}</span></div><button class="copy-button" type="button" data-copy-url="${escapeHtml(absoluteUrl(file))}">${icons.copy}<span>Копировать</span></button></div>`).join('');
}
function renderRecent() {
  const files = state.files.slice(0, 4);
  elements.recentCount.textContent = state.files.length; elements.libraryCount.textContent = state.files.length; elements.drawerCount.textContent = state.files.length;
  if (!files.length) {
    elements.recentGrid.innerHTML = '<div class="empty-recent"><span class="empty-symbol">✳</span><span>Здесь появятся ваши загруженные файлы</span></div>'; return;
  }
  elements.recentGrid.innerHTML = files.map((file) => {
    const category = getCategory(file);
    const preview = category === 'image' ? `<img src="${escapeHtml(file.url)}" alt="" loading="lazy">`
      : category === 'video' ? `<video src="${escapeHtml(file.url)}" muted preload="metadata"></video>`
      : `<span>${escapeHtml(getShortType(file))}</span>`;
    return `<article class="recent-card"><a href="${escapeHtml(file.url)}" target="_blank" rel="noopener" class="recent-preview">${preview}</a><span class="recent-name" title="${escapeHtml(file.originalName)}">${escapeHtml(file.originalName)}</span><span class="recent-date">${formatDate(file.uploadedAt)} · ${formatSize(file.size)}</span></article>`;
  }).join('');
}
function renderLibrary() {
  const filtered = state.files.filter((file) => (state.filter === 'all' || getCategory(file) === state.filter) && file.originalName.toLowerCase().includes(state.search.toLowerCase()));
  if (!filtered.length) {
    const hasFiles = state.files.length > 0;
    elements.libraryBody.innerHTML = `<div class="library-empty"><div class="empty-library-icon">▧</div><strong>${hasFiles ? 'Ничего не найдено' : 'Пока здесь пусто'}</strong><span>${hasFiles ? 'Попробуйте изменить запрос или фильтр.' : 'Загруженные файлы будут храниться в этой библиотеке.'}</span></div>`; return;
  }
  elements.libraryBody.innerHTML = filtered.map((file) => {
    const category = getCategory(file);
    const thumb = category === 'image' ? `<img src="${escapeHtml(file.url)}" alt="" loading="lazy">`
      : category === 'video' ? `<video src="${escapeHtml(file.url)}" muted preload="metadata"></video>` : escapeHtml(getShortType(file));
    return `<div class="library-item" data-id="${escapeHtml(file.id)}"><div class="library-thumb">${thumb}</div><div class="library-item-main"><span class="library-item-name" title="${escapeHtml(file.originalName)}">${escapeHtml(file.originalName)}</span><span class="library-item-meta">${formatSize(file.size)} · ${formatDate(file.uploadedAt)}</span></div><div class="library-item-actions"><button class="mini-action" data-copy="${escapeHtml(file.id)}" type="button" title="Скопировать ссылку" aria-label="Скопировать ссылку">↗</button><a class="mini-action" href="${escapeHtml(file.url)}?download=1" title="Скачать файл" aria-label="Скачать файл">↓</a><button class="mini-action delete" data-delete="${escapeHtml(file.id)}" type="button" title="Удалить" aria-label="Удалить файл">×</button></div></div>`;
  }).join('');
}
async function loadFiles() {
  if (!supabaseClient || !currentUserId) {
    state.files = []; renderRecent(); renderLibrary(); return;
  }
  try {
    const { data, error } = await supabaseClient.from('files')
      .select('id, owner_id, storage_path, original_name, mime_type, size_bytes, created_at')
      .order('created_at', { ascending: false }).limit(500);
    if (error) throw error;

    const rows = data || [];
    const ids = rows.map((row) => row.id);
    let links = [];
    if (ids.length) {
      const { data: linkRows, error: linksError } = await supabaseClient.from('share_links')
        .select('file_id, code, external_url').in('file_id', ids);
      if (linksError) throw linksError;
      links = linkRows || [];
    }
    const codeByFile = new Map(links.map((link) => [link.file_id, link]));

    state.files = rows.map((row) => {
      const shareRecord = codeByFile.get(row.id) || {};
      const shortCode = shareRecord.code || '';
      const file = {
        id: row.id, ownerId: row.owner_id, storagePath: row.storage_path,
        originalName: row.original_name, mimeType: row.mime_type || 'application/octet-stream',
        size: Number(row.size_bytes || 0), uploadedAt: row.created_at, shortCode,
        url: supabaseClient.storage.from(STORAGE_BUCKET).getPublicUrl(row.storage_path).data.publicUrl
      };
      file.shortUrl = shortCode ? shortUrlForCode(shortCode) : '';
      file.externalShortUrl = shareRecord.external_url || '';
      return file;
    });

    for (const file of state.files) {
      if (!file.shortCode) {
        file.shortCode = await createShortCode(file.id, file.storagePath);
        file.shortUrl = shortUrlForCode(file.shortCode);
      }
      if (!file.externalShortUrl) {
        try {
          file.externalShortUrl = await createExternalShortUrl(file.id);
        } catch (shortError) {
          console.warn('is.gd shortening unavailable; keeping the LumaShare fallback URL.', shortError);
        }
      }
    }
    renderRecent(); renderLibrary();
  } catch (error) {
    toast(error.message || 'Не удалось получить библиотеку', 'error');
  }
}
function safeStorageName(name) {
  return String(name || 'file').normalize('NFKD').replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(-120) || 'file';
}
async function uploadLargeFile(file, storagePath, onProgress) {
  const { data, error } = await supabaseClient.auth.getSession();
  if (error) throw error;
  const token = data.session?.access_token;
  if (!token) throw new Error('Сессия истекла. Обновите страницу.');
  return new Promise((resolve, reject) => {
    const uploader = new TusUpload(file, {
      endpoint: `https://${PROJECT_REF}.storage.supabase.co/storage/v1/upload/resumable`,
      retryDelays: [0,3000,5000,10000,20000],
      headers: { authorization: `Bearer ${token}`, apikey: SUPABASE_KEY },
      uploadDataDuringCreation: true, removeFingerprintOnSuccess: true, chunkSize: 6*1024*1024,
      metadata: { bucketName: STORAGE_BUCKET, objectName: storagePath, contentType: file.type || 'application/octet-stream', cacheControl: '3600' },
      onError: reject,
      onProgress: (done,total) => onProgress(total ? done/total : 0),
      onSuccess: () => resolve(true)
    });
    uploader.findPreviousUploads().then(previous => { if(previous.length) uploader.resumeFromPreviousUpload(previous[0]); uploader.start(); }).catch(reject);
  });
}
async function uploadSelected() {
  if (!STORAGE_READY || !supabaseClient || !currentUserId) { toast('Хранилище недоступно. Обновите страницу.', 'error'); return; }
  if (!state.selected.length || state.uploading) return;
  const filesToUpload = [...state.selected];
  const oversized = filesToUpload.find(file => file.size > MAX_FILE_SIZE_MB*1024*1024);
  if (oversized) { toast(`«${oversized.name}» превышает лимит ${MAX_FILE_SIZE_MB} МБ.`, 'error'); return; }
  state.uploading = true; elements.uploadButton.disabled = true;
  elements.uploadButton.querySelector('span').textContent = 'Загрузка...';
  elements.progressTrack.hidden = false; elements.progressBar.style.width = '0%';
  const totalBytes = Math.max(1,filesToUpload.reduce((sum,file)=>sum+file.size,0));
  let completedBytes=0, completedCount=0;
  const uploadedFiles=[];
  try {
    for (const file of filesToUpload) {
      const storagePath = `${currentUserId}/${crypto.randomUUID()}-${safeStorageName(file.name)}`;
      const mimeType = file.type || 'application/octet-stream';
      if (file.size > 6*1024*1024) {
        await uploadLargeFile(file,storagePath,fraction => {
          elements.progressBar.style.width = `${Math.round((completedBytes+file.size*fraction)/totalBytes*100)}%`;
        });
      } else {
        const {error} = await supabaseClient.storage.from(STORAGE_BUCKET).upload(storagePath,file,{cacheControl:'3600',upsert:false,contentType:mimeType});
        if(error) throw error;
      }
      const {data:row,error:dbError}=await supabaseClient.from('files').insert({
        owner_id:currentUserId,storage_path:storagePath,original_name:file.name,mime_type:mimeType,size_bytes:file.size
      }).select('id').single();
      if(dbError){await supabaseClient.storage.from(STORAGE_BUCKET).remove([storagePath]);throw dbError;}
      let shortCode;
      try {
        shortCode = await createShortCode(row.id, storagePath);
      } catch (shareError) {
        await supabaseClient.from('files').delete().eq('id', row.id);
        await supabaseClient.storage.from(STORAGE_BUCKET).remove([storagePath]);
        throw shareError;
      }
      const publicUrl=supabaseClient.storage.from(STORAGE_BUCKET).getPublicUrl(storagePath).data.publicUrl;
      let externalShortUrl = '';
      try {
        externalShortUrl = await createExternalShortUrl(row.id);
      } catch (shortError) {
        console.warn('is.gd shortening unavailable; using the LumaShare fallback URL.', shortError);
      }
      uploadedFiles.push({
        id:row.id, ownerId:currentUserId, originalName:file.name, mimeType, size:file.size,
        uploadedAt:new Date().toISOString(), storagePath, shortCode,
        shortUrl:shortUrlForCode(shortCode), externalShortUrl, url:publicUrl
      });
      completedBytes+=file.size; completedCount++;
      elements.progressBar.style.width=`${Math.round(completedBytes/totalBytes*100)}%`;
    }
    renderResultFiles(uploadedFiles); state.selected=[]; renderSelection();
    toast(`Загружено файлов: ${uploadedFiles.length}`);
    await loadFiles();
  } catch(error) {
    state.selected=filesToUpload.slice(completedCount); renderSelection();
    toast(error.message || 'Не удалось загрузить файл','error');
  } finally {
    state.uploading=false; elements.uploadButton.disabled=false;
    elements.uploadButton.querySelector('span').textContent='Загрузить файлы';
    if(uploadedFiles.length){elements.progressBar.style.width='100%';window.setTimeout(()=>{elements.progressTrack.hidden=true;elements.progressBar.style.width='0';},900);}
    else elements.progressTrack.hidden=true;
  }
}
function openLibrary() {
  elements.drawer.classList.add('open'); elements.backdrop.classList.add('open');
  elements.drawer.setAttribute('aria-hidden', 'false'); document.body.style.overflow = 'hidden'; loadFiles();
}
function closeLibrary() {
  elements.drawer.classList.remove('open'); elements.backdrop.classList.remove('open');
  elements.drawer.setAttribute('aria-hidden', 'true'); document.body.style.overflow = '';
}
async function deleteFile(id) {
  const file=state.files.find(entry=>entry.id===id);
  if(!file || !window.confirm(`Удалить «${file.originalName}»? Ссылка перестанет работать.`)) return;
  try {
    const {error:storageError}=await supabaseClient.storage.from(STORAGE_BUCKET).remove([file.storagePath]);
    if(storageError) throw storageError;
    const {error:rowError}=await supabaseClient.from('files').delete().eq('id',id);
    if(rowError) throw rowError;
    state.files=state.files.filter(entry=>entry.id!==id);renderRecent();renderLibrary();toast('Файл удалён');
  } catch(error){toast(error.message || 'Не удалось удалить файл','error');}
}
async function init() {
  if(!STORAGE_READY){$('.drop-hint').textContent='Хранилище не настроено.';elements.uploadButton.disabled=true;toast('Не найдены параметры Supabase Storage.','error');return;}
  try {
    supabaseClient=createClient(SUPABASE_URL,SUPABASE_KEY,{auth:{autoRefreshToken:true,persistSession:true,detectSessionInUrl:false}});
    const shareMatch = location.hash.match(/^#\/([A-Za-z0-9]{6})$/);
    if (shareMatch) {
      const response = await fetch(
        `${SUPABASE_URL}/functions/v1/resolve-short-link?code=${encodeURIComponent(shareMatch[1])}`,
        { headers: { apikey: SUPABASE_KEY } }
      );
      const result = await response.json().catch(() => ({}));
      if (response.ok && result.url) {
        window.location.replace(result.url);
        return;
      }
      if (response.status === 404) {
        toast('Короткая ссылка не найдена или файл удалён.', 'error');
      } else {
        throw new Error(result.error || 'Не удалось открыть короткую ссылку.');
      }
    }
    const {data:sessionData,error:sessionError}=await supabaseClient.auth.getSession();
    if(sessionError) throw sessionError;
    let user=sessionData.session?.user || null;
    if(user && user.is_anonymous!==true){await supabaseClient.auth.signOut();user=null;}
    if(!user){
      const {data,error}=await supabaseClient.auth.signInAnonymously();
      if(error){
        if(/anonymous.*disabled|anonymous.*not enabled|anonymous sign-ins/i.test(error.message || ''))
          throw new Error('Включи Anonymous Sign-Ins в Supabase: Authentication → Sign In / Providers.');
        throw error;
      }
      user=data.user;
    }
    if(!user?.id) throw new Error('Supabase не создал анонимную сессию.');
    currentUserId=user.id;
    $('.drop-hint').textContent=`До ${MAX_FILE_SIZE_MB} МБ на файл · Ctrl + V`;
    await loadFiles();
  } catch(error){
    elements.uploadButton.disabled=true;elements.uploadButton.title='Проверьте настройки Supabase Auth';
    $('.drop-hint').textContent='Не удалось открыть хранилище. Проверьте настройки Supabase.';
    toast(error.message || 'Не удалось подключиться к Supabase','error');
  }
}
$('#choose-files').addEventListener('click', (event) => { event.stopPropagation(); elements.input.click(); });
elements.dropzone.addEventListener('click', (event) => { if (!event.target.closest('button')) elements.input.click(); });
elements.dropzone.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); elements.input.click(); } });
elements.input.addEventListener('change', (event) => { addFiles(event.target.files); elements.input.value = ''; });
$('#clear-selection').addEventListener('click', () => { state.selected = []; renderSelection(); });
elements.selectedFiles.addEventListener('click', (event) => {
  const button = event.target.closest('[data-remove]'); if (!button) return;
  state.selected.splice(Number(button.dataset.remove), 1); renderSelection();
});
elements.uploadButton.addEventListener('click', uploadSelected);
['dragenter', 'dragover'].forEach((name) => elements.dropzone.addEventListener(name, (event) => {
  event.preventDefault(); event.stopPropagation(); elements.dropzone.classList.add('is-dragging');
}));
['dragleave', 'drop'].forEach((name) => elements.dropzone.addEventListener(name, (event) => {
  event.preventDefault(); event.stopPropagation(); elements.dropzone.classList.remove('is-dragging');
}));
elements.dropzone.addEventListener('drop', (event) => addFiles(event.dataTransfer.files));
window.addEventListener('paste', (event) => {
  const files = [...(event.clipboardData?.items || [])].filter((item) => item.kind === 'file').map((item) => item.getAsFile()).filter(Boolean);
  if (files.length) addFiles(files);
});
$('#open-library').addEventListener('click', openLibrary); $('#view-all').addEventListener('click', openLibrary);
$('#close-library').addEventListener('click', closeLibrary); elements.backdrop.addEventListener('click', closeLibrary);
$('#refresh-library').addEventListener('click', loadFiles);
elements.librarySearch.addEventListener('input', (event) => { state.search = event.target.value; renderLibrary(); });
$$('.filter-tab').forEach((button) => button.addEventListener('click', () => {
  state.filter = button.dataset.filter; $$('.filter-tab').forEach((tab) => tab.classList.toggle('active', tab === button)); renderLibrary();
}));
document.addEventListener('click', (event) => {
  const directCopyButton = event.target.closest('[data-copy-url]');
  if (directCopyButton) {
    copyText(directCopyButton.dataset.copyUrl);
    return;
  }
  const copyButton = event.target.closest('[data-copy]');
  if (copyButton) {
    const file = state.files.find((entry) => entry.id === copyButton.dataset.copy);
    if (file) copyText(absoluteUrl(file));
  }
  const deleteButton = event.target.closest('[data-delete]');
  if (deleteButton) deleteFile(deleteButton.dataset.delete);
});
document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && elements.drawer.classList.contains('open')) closeLibrary(); });


function initInteractiveOrbit() {
  const scene = $('#visual-orbit');
  const stage = $('#orbit-stage');
  if (!scene || !stage) return;

  const BASE_PITCH = 0;
  let rotation = 0;
  let pitch = BASE_PITCH;
  let dragging = false;
  let lastX = 0;
  let lastY = 0;

  const updateStage = () => {
    stage.style.setProperty('--turn', `${rotation}deg`);
    stage.style.setProperty('--pitch', `${pitch}deg`);
  };
  const setPitch = (next) => {
    pitch = Math.max(-35, Math.min(35, next));
    updateStage();
  };
  const setRotation = (next) => {
    rotation = next;
    updateStage();
  };

  // Cursor position controls the viewing angle directly.
  scene.addEventListener('pointermove', (event) => {
    if (dragging) {
      const dx = event.clientX - lastX;
      const dy = event.clientY - lastY;
      setRotation(rotation + dx * 0.72);
      setPitch(pitch + dy * 0.34);
      lastX = event.clientX;
      lastY = event.clientY;
      return;
    }
    if (event.pointerType === 'touch') return;

    const rect = scene.getBoundingClientRect();
    const nx = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width - 0.5) * 2));
    const ny = Math.max(-1, Math.min(1, ((event.clientY - rect.top) / rect.height - 0.5) * 2));
    stage.style.setProperty('--hover-x', `${nx * 25}deg`);
    stage.style.setProperty('--hover-y', `${-ny * 19}deg`);
  });

  scene.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    dragging = true;
    lastX = event.clientX;
    lastY = event.clientY;
    scene.setPointerCapture?.(event.pointerId);
    scene.classList.add('is-dragging');
  });

  const finishDrag = () => {
    dragging = false;
    scene.classList.remove('is-dragging');
  };
  scene.addEventListener('pointerup', finishDrag);
  scene.addEventListener('pointercancel', finishDrag);
  scene.addEventListener('lostpointercapture', finishDrag);
  scene.addEventListener('pointerleave', () => {
    if (!dragging) {
      stage.style.setProperty('--hover-x', '0deg');
      stage.style.setProperty('--hover-y', '0deg');
    }
  });

  scene.addEventListener('wheel', (event) => {
    event.preventDefault();
    if (event.shiftKey) setPitch(pitch + event.deltaY * 0.08);
    else setRotation(rotation + event.deltaY * 0.75);
  }, { passive: false });

  scene.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft') { event.preventDefault(); setRotation(rotation - 18); }
    if (event.key === 'ArrowRight') { event.preventDefault(); setRotation(rotation + 18); }
    if (event.key === 'ArrowUp') { event.preventDefault(); setPitch(pitch - 3); }
    if (event.key === 'ArrowDown') { event.preventDefault(); setPitch(pitch + 3); }
    if (event.key === 'Home') {
      event.preventDefault();
      rotation = 0;
      pitch = BASE_PITCH;
      updateStage();
    }
  });

  scene.addEventListener('dblclick', () => {
    rotation = 0;
    pitch = BASE_PITCH;
    updateStage();
  });
  updateStage();
}
initInteractiveOrbit();
init();
