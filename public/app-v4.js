const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const configuredApiBase = String(window.LUMASHARE_API_BASE || '').trim().replace(/\/+$/, '');
const isGitHubPages = location.hostname.endsWith('github.io');
const API_BASE = configuredApiBase || (isGitHubPages ? '' : location.origin);
const API_READY = Boolean(API_BASE);
const apiUrl = (pathname) => `${API_BASE}${pathname}`;
const state = { selected: [], files: [], filter: 'all', search: '', maxFileSizeMb: 1024, maxFilesPerUpload: 20, uploading: false, previewUrls: [] };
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
  try { await navigator.clipboard.writeText(value); }
  catch {
    const area = document.createElement('textarea'); area.value = value;
    area.style.position = 'fixed'; area.style.opacity = '0'; document.body.append(area);
    area.select(); document.execCommand('copy'); area.remove();
  }
  toast('Ссылка скопирована');
}
function absoluteUrl(file) { return new URL(file.url, location.origin).href; }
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
  elements.results.innerHTML = files.map((file) => `<div class="result-card"><div class="result-success">✓</div><div class="result-main"><span class="result-name">${escapeHtml(file.originalName)}</span><span class="result-url">${escapeHtml(absoluteUrl(file))}</span></div><button class="copy-button" type="button" data-copy="${escapeHtml(file.id)}">${icons.copy}<span>Копировать</span></button></div>`).join('');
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
    elements.libraryBody.innerHTML = `<div class="library-empty"><div class="empty-library-icon">▧</div><strong>${hasFiles ? 'Ничего не найдено' : (!API_READY ? 'Сначала подключите сервер' : 'Пока здесь пусто')}</strong><span>${hasFiles ? 'Попробуйте изменить запрос или фильтр.' : (!API_READY ? 'GitHub Pages хранит только интерфейс. Настройте LUMASHARE_API_BASE в config.js для загрузок и ссылок.' : 'Загруженные файлы будут храниться в этой библиотеке.')}</span></div>`; return;
  }
  elements.libraryBody.innerHTML = filtered.map((file) => {
    const category = getCategory(file);
    const thumb = category === 'image' ? `<img src="${escapeHtml(file.url)}" alt="" loading="lazy">`
      : category === 'video' ? `<video src="${escapeHtml(file.url)}" muted preload="metadata"></video>` : escapeHtml(getShortType(file));
    return `<div class="library-item" data-id="${escapeHtml(file.id)}"><div class="library-thumb">${thumb}</div><div class="library-item-main"><span class="library-item-name" title="${escapeHtml(file.originalName)}">${escapeHtml(file.originalName)}</span><span class="library-item-meta">${formatSize(file.size)} · ${formatDate(file.uploadedAt)}</span></div><div class="library-item-actions"><button class="mini-action" data-copy="${escapeHtml(file.id)}" type="button" title="Скопировать ссылку" aria-label="Скопировать ссылку">↗</button><a class="mini-action" href="${escapeHtml(file.url)}?download=1" title="Скачать файл" aria-label="Скачать файл">↓</a><button class="mini-action delete" data-delete="${escapeHtml(file.id)}" type="button" title="Удалить" aria-label="Удалить файл">×</button></div></div>`;
  }).join('');
}
async function loadFiles() {
  if (!API_READY) { state.files = []; renderRecent(); renderLibrary(); return; }
  try {
    const response = await fetch(apiUrl('/api/files'), { credentials: 'include' }); if (!response.ok) throw new Error('Не удалось получить библиотеку');
    state.files = (await response.json()).files || []; renderRecent(); renderLibrary();
  } catch (error) { toast(error.message || 'Ошибка соединения с сервером', 'error'); }
}
function uploadSelected() {
  if (!API_READY) { toast('Для загрузок нужен отдельный API-сервер. Настройте public/config.js.', 'error'); return; }
  if (!state.selected.length || state.uploading) return;
  state.uploading = true; elements.uploadButton.disabled = true;
  elements.uploadButton.querySelector('span').textContent = 'Загрузка...';
  elements.progressTrack.hidden = false; elements.progressBar.style.width = '0%';
  const formData = new FormData(); state.selected.forEach((file) => formData.append('files', file, file.name));
  const request = new XMLHttpRequest(); request.open('POST', apiUrl('/api/upload'));
  request.withCredentials = true;
  request.upload.addEventListener('progress', (event) => {
    if (event.lengthComputable) elements.progressBar.style.width = `${Math.round((event.loaded / event.total) * 100)}%`;
  });
  request.addEventListener('load', async () => {
    state.uploading = false; elements.uploadButton.disabled = false;
    elements.uploadButton.querySelector('span').textContent = 'Загрузить файлы';
    if (request.status >= 200 && request.status < 300) {
      let payload = {}; try { payload = JSON.parse(request.responseText); } catch {}
      renderResultFiles(payload.files || []); state.selected = []; renderSelection();
      elements.progressBar.style.width = '100%'; toast(`Загружено файлов: ${(payload.files || []).length}`);
      await loadFiles(); window.setTimeout(() => { elements.progressTrack.hidden = true; elements.progressBar.style.width = '0'; }, 800);
    } else {
      let message = 'Не удалось загрузить файлы'; try { message = JSON.parse(request.responseText).error || message; } catch {}
      toast(message, 'error'); elements.progressTrack.hidden = true;
    }
  });
  request.addEventListener('error', () => {
    state.uploading = false; elements.uploadButton.disabled = false;
    elements.uploadButton.querySelector('span').textContent = 'Загрузить файлы';
    elements.progressTrack.hidden = true; toast('Проблема с соединением. Проверьте сервер.', 'error');
  });
  request.send(formData);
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
  const file = state.files.find((entry) => entry.id === id); if (!file) return;
  if (!window.confirm(`Удалить «${file.originalName}»? Ссылка перестанет работать.`)) return;
  try {
    const response = await fetch(apiUrl(`/api/files/${encodeURIComponent(id)}`), { method: 'DELETE', credentials: 'include' });
    const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Не удалось удалить файл');
    state.files = state.files.filter((entry) => entry.id !== id); renderRecent(); renderLibrary(); toast('Файл удалён');
  } catch (error) { toast(error.message, 'error'); }
}
async function init() {
  if (!API_READY) {
    $('.drop-hint').textContent = 'Интерфейс работает · загрузки включатся после подключения API';
    elements.uploadButton.disabled = true;
    elements.uploadButton.title = 'Подключите API-сервер в public/config.js';
    await loadFiles();
    return;
  }
  try {
    const response = await fetch(apiUrl('/api/health'), { credentials: 'include' });
    if (response.ok) {
      const config = await response.json(); state.maxFileSizeMb = config.maxFileSizeMb || state.maxFileSizeMb;
      state.maxFilesPerUpload = config.maxFilesPerUpload || state.maxFilesPerUpload;
      $('.drop-hint').textContent = `До ${state.maxFileSizeMb >= 1024 ? `${state.maxFileSizeMb / 1024} ГБ` : `${state.maxFileSizeMb} МБ`} на файл · Ctrl + V`;
    }
  } catch { toast('Сервер пока недоступен. Проверьте запуск проекта.', 'error'); }
  await loadFiles();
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
  const copyButton = event.target.closest('[data-copy]');
  if (copyButton) { const file = state.files.find((entry) => entry.id === copyButton.dataset.copy); if (file) copyText(absoluteUrl(file)); }
  const deleteButton = event.target.closest('[data-delete]'); if (deleteButton) deleteFile(deleteButton.dataset.delete);
});
document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && elements.drawer.classList.contains('open')) closeLibrary(); });


function initInteractiveOrbit() {
  const scene = $('#visual-orbit');
  const stage = $('#orbit-stage');
  const pitchInput = $('#orbit-pitch');
  const pitchOutput = $('#orbit-pitch-value');
  if (!scene || !stage || !pitchInput || !pitchOutput) return;

  let rotation = 0;
  let pitch = 32;
  let hoverX = 0;
  let hoverY = 0;
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  let settleTimer = 0;

  const animateScene = () => {
    scene.classList.add('is-spinning');
    window.clearTimeout(settleTimer);
    settleTimer = window.setTimeout(() => scene.classList.remove('is-spinning'), 650);
  };

  const setRotation = (next, animate = true) => {
    rotation = next;
    stage.style.setProperty('--turn', `${rotation}deg`);
    if (animate) animateScene();
  };

  const setPitch = (next, animate = true) => {
    pitch = Math.max(8, Math.min(82, Math.round(next)));
    stage.style.setProperty('--pitch', `${pitch}deg`);
    pitchInput.value = String(pitch);
    pitchOutput.value = `${pitch}°`;
    pitchOutput.textContent = `${pitch}°`;
    pitchInput.style.setProperty('--angle-progress', `${((pitch - 8) / 74) * 100}%`);
    if (animate) animateScene();
  };

  pitchInput.addEventListener('pointerdown', (event) => event.stopPropagation());
  pitchInput.addEventListener('input', () => setPitch(Number(pitchInput.value), false));

  // Wheel spins the orbit. Shift + wheel adjusts the viewing angle.
  scene.addEventListener('wheel', (event) => {
    event.preventDefault();
    if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
      setPitch(pitch + (event.deltaY || event.deltaX) * 0.08);
    } else {
      setRotation(rotation + event.deltaY * 0.9);
    }
  }, { passive: false });

  scene.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    dragging = true;
    lastX = event.clientX;
    lastY = event.clientY;
    scene.setPointerCapture?.(event.pointerId);
    scene.classList.add('is-dragging');
  });

  scene.addEventListener('pointermove', (event) => {
    if (dragging) {
      const dx = event.clientX - lastX;
      const dy = event.clientY - lastY;

      // Horizontal movement rotates the orbit, vertical movement changes its pitch.
      if (Math.abs(dx) > 0) setRotation(rotation + dx * 0.72, false);
      if (Math.abs(dy) > 0) setPitch(pitch + dy * 0.32, false);

      lastX = event.clientX;
      lastY = event.clientY;
      return;
    }

    const rect = scene.getBoundingClientRect();
    const nx = ((event.clientX - rect.left) / rect.width - 0.5) * 2;
    const ny = ((event.clientY - rect.top) / rect.height - 0.5) * 2;
    hoverX = Math.max(-7, Math.min(7, nx * 6));
    hoverY = Math.max(-5, Math.min(5, -ny * 4));
    stage.style.setProperty('--hover-x', `${hoverX}deg`);
    stage.style.setProperty('--hover-y', `${hoverY}deg`);
  });

  const finishDrag = () => {
    dragging = false;
    scene.classList.remove('is-dragging');
    hoverX = 0;
    hoverY = 0;
    stage.style.setProperty('--hover-x', '0deg');
    stage.style.setProperty('--hover-y', '0deg');
  };
  scene.addEventListener('pointerup', finishDrag);
  scene.addEventListener('pointercancel', finishDrag);
  scene.addEventListener('lostpointercapture', finishDrag);
  scene.addEventListener('pointerleave', () => {
    if (!dragging) {
      hoverX = 0;
      hoverY = 0;
      stage.style.setProperty('--hover-x', '0deg');
      stage.style.setProperty('--hover-y', '0deg');
    }
  });

  scene.addEventListener('keydown', (event) => {
    if (event.target === pitchInput) return;
    if (event.key === 'ArrowLeft') { event.preventDefault(); setRotation(rotation - 18); }
    if (event.key === 'ArrowRight') { event.preventDefault(); setRotation(rotation + 18); }
    if (event.key === 'ArrowUp') { event.preventDefault(); setPitch(pitch - 3); }
    if (event.key === 'ArrowDown') { event.preventDefault(); setPitch(pitch + 3); }
    if (event.key === 'Home') { event.preventDefault(); setRotation(0); setPitch(32); }
  });

  scene.addEventListener('dblclick', () => { setRotation(0); setPitch(32); });
  setPitch(32, false);
}

initInteractiveOrbit();
init();
