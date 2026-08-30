/* ============================================================
   Dexx File Manager — frontend
   ============================================================ */

'use strict';

/* ------------------------------------------------------------------
 * Small DOM / utility helpers
 * ------------------------------------------------------------------ */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function fmtDate(ms) {
  if (!ms) return '—';
  const d = new Date(ms);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const opts = { day: 'numeric', month: 'short' };
  if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
  return d.toLocaleDateString([], opts);
}

function rawUrl(path) {
  return '/api/raw?path=' + encodeURIComponent(path);
}

/* ------------------------------------------------------------------
 * API
 * ------------------------------------------------------------------ */
async function api(path, options = {}) {
  const res = await fetch(path, options);
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) throw new Error((data && data.error) || `Request failed (${res.status})`);
  return data;
}

/* ------------------------------------------------------------------
 * State
 * ------------------------------------------------------------------ */
const state = {
  path: '/',
  items: [],
  selected: new Set(),
  sort: localStorage.getItem('dexx:sort') || 'name-asc',
  view: localStorage.getItem('dexx:view') || 'grid',
  history: ['/'],
  historyIndex: 0,
  clipboard: null, // { mode: 'cut' | 'copy', items: [path, ...] }
  anchorIndex: -1,
};

/* ------------------------------------------------------------------
 * File-kind detection
 * ------------------------------------------------------------------ */
const KIND_RE = {
  image: /\.(png|jpe?g|gif|webp|avif|bmp|svg|ico)$/i,
  video: /\.(mp4|webm|mov|mkv|m4v|avi)$/i,
  audio: /\.(mp3|wav|ogg|m4a|flac|aac|opus|oga)$/i,
  pdf: /\.pdf$/i,
  archive: /\.(zip|rar|7z|tar|gz|tgz|bz2|xz)$/i,
  sheet: /\.(csv|tsv|xlsx?|ods)$/i,
  slides: /\.(pptx?|odp)$/i,
  doc: /\.(txt|md|markdown|docx?|rtf|odt|rst|tex)$/i,
  code: /\.(js|mjs|cjs|ts|tsx|jsx|html|htm|css|scss|sass|less|json|xml|yml|yaml|toml|ini|py|java|c|cpp|cc|h|hpp|cs|go|rs|php|rb|sql|sh|bash|zsh|bat|cmd|ps1|vue|svelte|kt|swift|dart|lua|r|pl|gradle|lock|env|properties|conf|config|gitignore|editorconfig)$/i,
};

const KIND_COLOR = {
  image: '#22d3ee', video: '#f472b6', audio: '#a78bfa', pdf: '#f4506a',
  archive: '#fbbf24', sheet: '#4ade80', slides: '#fb923c', doc: '#60a5fa',
  code: '#34d399', file: '#9aa3bb',
};

const EXT_LABEL = { markdown: 'MD', jpeg: 'JPG', yml: 'YML', mjs: 'MJS', cjs: 'CJS', tsx: 'TSX', jsx: 'JSX' };

function kindOf(item) {
  if (item.isDir) return 'dir';
  for (const k in KIND_RE) if (KIND_RE[k].test(item.name)) return k;
  return 'file';
}

function extLabelOf(name, kind) {
  if (kind === 'file') return '';
  const ext = (name.split('.').pop() || '').toLowerCase();
  return (EXT_LABEL[ext] || ext || '?').toUpperCase().slice(0, 4);
}

function decorate(items) {
  return items.map((it) => {
    const kind = kindOf(it);
    return { ...it, kind, isImage: kind === 'image', extLabel: extLabelOf(it.name, kind) };
  });
}

/* ------------------------------------------------------------------
 * Icons (inline SVG)
 * ------------------------------------------------------------------ */
const CHECK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg>';

function folderIcon() {
  return '<svg viewBox="0 0 24 24" class="folder-icon"><path d="M3.5 7.2c0-1.2.95-2.2 2.15-2.2h4.1l2 2.4h7.7c1.2 0 2.15.98 2.15 2.2v7.9c0 1.22-.95 2.2-2.15 2.2H5.65c-1.2 0-2.15-.98-2.15-2.2V7.2Z"/></svg>';
}

function docIcon(label, color) {
  const text = label ? `<text class="f-label" x="12" y="16.4" text-anchor="middle" fill="${color}">${esc(label)}</text>` : '';
  return `<svg viewBox="0 0 24 24" class="file-icon">
    <path class="f-body" d="M5.5 2.5h8.2l4.8 4.8v13.2a1 1 0 0 1-1 1H5.5a1 1 0 0 1-1-1v-17a1 1 0 0 1 1-1Z"/>
    <path d="M13.7 2.5v4.8h4.8" fill="none" stroke="var(--border-strong)" stroke-width="1.2" stroke-linejoin="round"/>
    ${text}
  </svg>`;
}

function kindIcon(item) {
  if (item.isDir) return folderIcon();
  return docIcon(item.extLabel, KIND_COLOR[item.kind] || KIND_COLOR.file);
}

function thumbHTML(item) {
  if (item.isImage) {
    const fb = docIcon(item.extLabel, KIND_COLOR.image);
    return `<img src="${rawUrl(item.path)}" alt="" loading="lazy" data-fallback="${esc(fb)}" onerror="this.outerHTML=this.getAttribute('data-fallback')">`;
  }
  return kindIcon(item);
}

/* ------------------------------------------------------------------
 * Rendering
 * ------------------------------------------------------------------ */
function sortItems() {
  const [key, dir] = state.sort.split('-');
  const m = dir === 'asc' ? 1 : -1;
  state.items.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1; // folders first
    if (key === 'name') return a.name.localeCompare(b.name, undefined, { numeric: true }) * m;
    if (key === 'size') return (a.size - b.size) * m;
    if (key === 'type') return (a.ext || '').localeCompare(b.ext || '') * m;
    return (a.mtime - b.mtime) * m;
  });
}

function renderContent() {
  const content = $('#content');
  const empty = $('#emptyState');
  content.innerHTML = '';

  if (!state.items.length) {
    empty.classList.remove('hidden');
    content.classList.add('hidden');
    return;
  }
  empty.classList.add('hidden');
  content.classList.remove('hidden');

  const wrap = el(`<div class="${state.view === 'grid' ? 'grid' : 'list'}"></div>`);

  if (state.view === 'list') {
    wrap.appendChild(el(
      `<div class="list-head">
        <span></span><span>Name</span><span>Size</span><span>Modified</span><span></span>
      </div>`
    ));
  }

  state.items.forEach((item, i) => {
    const sel = state.selected.has(item.path) ? 'selected' : '';
    let node;
    if (state.view === 'grid') {
      node = el(
        `<div class="tile ${sel}" data-path="${esc(item.path)}" data-index="${i}" draggable="true">
          <span class="check">${CHECK_SVG}</span>
          <div class="thumb ${item.isImage ? 'img-thumb' : ''}">${thumbHTML(item)}</div>
          <div class="tile-name" title="${esc(item.name)}">${esc(item.name)}</div>
          <div class="tile-meta">${item.isDir ? 'Folder' : item.sizeLabel}</div>
        </div>`
      );
    } else {
      node = el(
        `<div class="list-row ${sel}" data-path="${esc(item.path)}" data-index="${i}" draggable="true">
          <span class="check">${CHECK_SVG}</span>
          <div class="cell-name">
            <div class="thumb ${item.isImage ? 'img-thumb' : ''}">${thumbHTML(item)}</div>
            <span class="name" title="${esc(item.name)}">${esc(item.name)}</span>
          </div>
          <span class="cell-size">${item.isDir ? '—' : item.sizeLabel}</span>
          <span class="cell-date">${fmtDate(item.mtime)}</span>
          <span class="cell-actions">
            <button class="icon-btn more-btn" data-path="${esc(item.path)}" title="More actions">
              <svg class="icon" viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none"/></svg>
            </button>
          </span>
        </div>`
      );
    }
    wrap.appendChild(node);
  });

  content.appendChild(wrap);
}

function renderLoading() {
  $('#content').classList.remove('hidden');
  $('#emptyState').classList.add('hidden');
  $('#content').innerHTML = '<div class="loading"><div class="spinner"></div></div>';
}

function renderError(msg) {
  $('#content').classList.remove('hidden');
  $('#emptyState').classList.add('hidden');
  $('#content').innerHTML = `<div class="empty-state" style="padding-top:80px">
    <h3>Couldn't load this folder</h3><p>${esc(msg)}</p></div>`;
}

/* ------------------------------------------------------------------
 * Breadcrumbs & navigation chrome
 * ------------------------------------------------------------------ */
function breadcrumbParts() {
  const parts = state.path.split('/').filter(Boolean);
  const crumbs = [{ name: 'Home', path: '/' }];
  let acc = '';
  for (const p of parts) {
    acc += '/' + p;
    crumbs.push({ name: p, path: acc });
  }
  return crumbs;
}

function renderBreadcrumbs() {
  const bc = $('#breadcrumbs');
  bc.innerHTML = '';
  const crumbs = breadcrumbParts();
  const homeIcon = '<svg class="icon" viewBox="0 0 24 24"><path d="m3 10 9-7 9 7v9a1 1 0 0 1-1 1h-5v-7h-6v7H4a1 1 0 0 1-1-1v-9Z"/></svg>';
  crumbs.forEach((c, i) => {
    if (i > 0) bc.appendChild(el('<span class="crumb-sep">/</span>'));
    const isCurrent = i === crumbs.length - 1;
    const b = el(`<button class="crumb ${isCurrent ? 'current' : ''}" data-path="${esc(c.path)}">${i === 0 ? homeIcon : ''}<span>${esc(c.name)}</span></button>`);
    bc.appendChild(b);
  });
}

function updateNavButtons() {
  $('#btnBack').disabled = state.historyIndex <= 0;
  $('#btnForward').disabled = state.historyIndex >= state.history.length - 1;
}

function highlightSidebar() {
  $$('.side-item').forEach((b) => b.classList.toggle('active', b.dataset.nav === state.path));
}

/* ------------------------------------------------------------------
 * Navigation
 * ------------------------------------------------------------------ */
async function loadDir(path) {
  renderLoading();
  renderBreadcrumbs();
  updateNavButtons();
  highlightSidebar();
  renderSelectionBar();
  try {
    const res = await api('/api/list?path=' + encodeURIComponent(path));
    state.path = res.path;
    state.items = decorate(res.items);
    sortItems();
    renderContent();
    renderBreadcrumbs();
    highlightSidebar();
  } catch (e) {
    renderError(e.message);
  }
}

function navigate(path, opts = {}) {
  path = normalizePath(path);
  if (opts.push !== false) {
    state.history = state.history.slice(0, state.historyIndex + 1);
    state.history.push(path);
    state.historyIndex = state.history.length - 1;
  }
  state.path = path;
  state.selected.clear();
  closeContextMenu();
  closeSearch();
  loadDir(path);
}

function normalizePath(p) {
  if (!p) return '/';
  let s = String(p);
  if (!s.startsWith('/')) s = '/' + s;
  s = s.replace(/\/+/g, '/');
  return s === '' ? '/' : s;
}

function goBack() {
  if (state.historyIndex > 0) {
    state.historyIndex--;
    navigate(state.history[state.historyIndex], { push: false });
  }
}
function goForward() {
  if (state.historyIndex < state.history.length - 1) {
    state.historyIndex++;
    navigate(state.history[state.historyIndex], { push: false });
  }
}
function goUp() {
  const parent = parentPath(state.path);
  if (parent !== state.path) navigate(parent);
}
function parentPath(p) {
  const parts = p.split('/').filter(Boolean);
  parts.pop();
  return parts.length ? '/' + parts.join('/') : '/';
}

/* ------------------------------------------------------------------
 * Selection
 * ------------------------------------------------------------------ */
function itemAt(path) {
  return state.items.find((i) => i.path === path);
}

function renderSelectionBar() {
  const bar = $('#selectionBar');
  const n = state.selected.size;
  if (!n) { bar.classList.add('hidden'); return; }
  bar.classList.remove('hidden');
  $('#selectionCount').textContent = `${n} selected`;
}

function clearSelection() {
  state.selected.clear();
  state.anchorIndex = -1;
  $$('.tile, .list-row').forEach((n) => n.classList.remove('selected'));
  renderSelectionBar();
}

function applySelectionClasses() {
  $$('.tile, .list-row').forEach((n) => n.classList.toggle('selected', state.selected.has(n.dataset.path)));
}

function selectOnly(path) {
  state.selected.clear();
  state.selected.add(path);
  applySelectionClasses();
  renderSelectionBar();
}

function selectRange(fromIndex, toIndex) {
  const lo = Math.min(fromIndex, toIndex);
  const hi = Math.max(fromIndex, toIndex);
  state.selected.clear();
  for (let i = lo; i <= hi; i++) state.selected.add(state.items[i].path);
  applySelectionClasses();
  renderSelectionBar();
}

function handleItemClick(e, item, index) {
  if (e.target.closest('.more-btn')) return;
  const meta = e.metaKey || e.ctrlKey;
  const shift = e.shiftKey;

  if (shift && state.anchorIndex >= 0) {
    selectRange(state.anchorIndex, index);
    return;
  }
  if (meta) {
    if (state.selected.has(item.path)) state.selected.delete(item.path);
    else state.selected.add(item.path);
    state.anchorIndex = index;
    applySelectionClasses();
    renderSelectionBar();
    return;
  }
  selectOnly(item.path);
  state.anchorIndex = index;
}

function openItem(item) {
  if (item.isDir) navigate(item.path);
  else previewFile(item);
}

/* ------------------------------------------------------------------
 * Preview / editor
 * ------------------------------------------------------------------ */
async function previewFile(item) {
  const kind = item.kind;

  if (kind === 'image') {
    openModal(modalShell(item.name,
      `<div class="preview-stage"><img src="${rawUrl(item.path)}" alt="${esc(item.name)}"></div>
       <div class="modal-actions"><button class="btn btn-ghost" data-download>Download</button><button class="btn btn-primary" data-close>Close</button></div>`
    ));
    bindModalDownload(item);
    return;
  }
  if (kind === 'video') {
    openModal(modalShell(item.name,
      `<div class="preview-stage"><video src="${rawUrl(item.path)}" controls autoplay></video></div>
       <div class="modal-actions"><button class="btn btn-ghost" data-download>Download</button><button class="btn btn-primary" data-close>Close</button></div>`
    ));
    bindModalDownload(item);
    return;
  }
  if (kind === 'audio') {
    openModal(modalShell(item.name,
      `<div class="preview-stage" style="min-height:120px"><audio src="${rawUrl(item.path)}" controls autoplay></audio></div>
       <div class="modal-actions"><button class="btn btn-ghost" data-download>Download</button><button class="btn btn-primary" data-close>Close</button></div>`
    ));
    bindModalDownload(item);
    return;
  }
  if (kind === 'pdf') {
    openModal(modalShell(item.name,
      `<div class="preview-stage"><iframe src="${rawUrl(item.path)}" title="${esc(item.name)}"></iframe></div>
       <div class="modal-actions"><a class="btn btn-ghost" href="${rawUrl(item.path)}" target="_blank" rel="noopener">Open in tab</a><button class="btn btn-ghost" data-download>Download</button><button class="btn btn-primary" data-close>Close</button></div>`,
      true
    ));
    bindModalDownload(item);
    return;
  }

  // Text / code — editable
  if (['doc', 'code', 'file', 'sheet', 'slides'].includes(kind) || isTexty(item.name)) {
    openEditor(item);
    return;
  }

  openModal(modalShell(item.name,
    `<div class="preview-stage"><div class="pdf-note">
       <svg class="icon" style="width:44px;height:44px;color:var(--text-faint)" viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Zm0 0v5h5"/></svg>
       <p style="margin-top:12px">No inline preview for this file type.</p>
     </div></div>
     <div class="modal-actions"><button class="btn btn-ghost" data-download>Download</button><button class="btn btn-primary" data-close>Close</button></div>`
  ));
  bindModalDownload(item);
}

function isTexty(name) {
  const exts = ['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'log', 'ini', 'conf', 'config', 'env', 'yml', 'yaml', 'xml', 'html', 'htm', 'css', 'js', 'ts', 'py', 'sh', 'bat', 'sql', 'toml', 'properties', 'lock', 'gitignore', 'editorconfig'];
  const e = (name.split('.').pop() || '').toLowerCase();
  return exts.includes(e) || !name.includes('.');
}

async function openEditor(item) {
  let content = '';
  let error = '';
  try {
    const res = await api('/api/read?path=' + encodeURIComponent(item.path));
    content = res.content;
  } catch (e) {
    error = e.message;
  }

  const shell = modalShell(item.name,
    `${error ? `<div class="field"><div class="hint" style="color:var(--warn)">${esc(error)}</div></div>` : ''}
     <div class="field"><textarea id="editorArea" class="code-editor" spellcheck="false">${esc(content)}</textarea></div>
     <div class="modal-actions">
       <button class="btn btn-ghost" data-close>Cancel</button>
       <button class="btn btn-primary" id="editorSave" ${error ? 'disabled' : ''}>Save changes</button>
     </div>`,
    true
  );
  openModal(shell);

  if (!error) {
    const area = $('#editorArea');
    area.focus();
    area.setSelectionRange(area.value.length, area.value.length);
    $('#editorSave').addEventListener('click', async () => {
      try {
        await api('/api/write', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: item.path, content: area.value }),
        });
        closeModal();
        toast('success', 'Saved', `${item.name} was updated.`);
        loadDir(state.path);
        refreshStorage();
      } catch (e) {
        toast('error', 'Save failed', e.message);
      }
    });
  }
}

function bindModalDownload(item) {
  $$('#modal [data-download]').forEach((b) => b.addEventListener('click', () => downloadPaths([item.path])));
}

function modalShell(title, bodyHTML, wide = false) {
  return `
    <div class="modal-head">
      <div class="modal-title">${esc(title)}</div>
      <button class="modal-close" data-close aria-label="Close">
        <svg class="icon" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>
      </button>
    </div>
    <div class="modal-body">${bodyHTML}</div>`;
}

/* ------------------------------------------------------------------
 * Generic modal helpers
 * ------------------------------------------------------------------ */
function openModal(html) {
  const modal = $('#modal');
  modal.innerHTML = html;
  $('#modalOverlay').classList.remove('hidden');
  modal.querySelector('[data-close]')?.addEventListener('click', closeModal);
  return modal;
}

function closeModal() {
  $('#modalOverlay').classList.add('hidden');
  $('#modal').innerHTML = '';
}

function promptModal({ title, label, value = '', placeholder = '', hint = '', okLabel = 'OK', onSubmit }) {
  const html = modalShell(title, `
    <div class="field">
      <label for="promptInput">${esc(label)}</label>
      <input id="promptInput" type="text" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off" spellcheck="false" />
      ${hint ? `<div class="hint">${esc(hint)}</div>` : ''}
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" data-close>Cancel</button>
      <button class="btn btn-primary" id="promptOk">${esc(okLabel)}</button>
    </div>`);
  const modal = openModal(html);
  const input = $('#promptInput');
  input.focus();
  input.select();
  const doSubmit = () => onSubmit(input.value.trim());
  $('#promptOk').addEventListener('click', doSubmit);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') doSubmit(); });
  return modal;
}

function confirmModal({ title, message, okLabel = 'Delete', danger = true, onSubmit }) {
  const html = modalShell(title, `
    <p style="color:var(--text-muted);line-height:1.55">${message}</p>
    <div class="modal-actions">
      <button class="btn btn-ghost" data-close>Cancel</button>
      <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" id="confirmOk">${esc(okLabel)}</button>
    </div>`);
  const modal = openModal(html);
  $('#confirmOk').addEventListener('click', onSubmit);
  return modal;
}

function propertiesModal(item) {
  const rows = [
    ['Name', item.name],
    ['Type', item.isDir ? 'Folder' : item.ext ? item.ext.toUpperCase() + ' file' : 'File'],
    ['Location', item.path],
    ['Size', item.isDir ? '—' : item.sizeLabel],
    ['Modified', fmtDate(item.mtime)],
  ];
  openModal(modalShell('Properties', `
    <div class="props">
      ${rows.map(([k, v]) => `<div class="prop-row"><span class="prop-key">${esc(k)}</span><span class="prop-val">${esc(v)}</span></div>`).join('')}
    </div>
    <div class="modal-actions"><button class="btn btn-primary" data-close>Close</button></div>`));
}

/* ------------------------------------------------------------------
 * Actions (CRUD)
 * ------------------------------------------------------------------ */
async function createFolder() {
  promptModal({
    title: 'New folder', label: 'Folder name', placeholder: 'Untitled folder', okLabel: 'Create',
    onSubmit: async (name) => {
      if (!name) return toast('error', 'Invalid name', 'Please enter a folder name.');
      try {
        await api('/api/mkdir', { method: 'POST', headers: jsonH, body: JSON.stringify({ path: state.path, name }) });
        closeModal();
        toast('success', 'Folder created', name);
        loadDir(state.path); refreshStorage();
      } catch (e) { toast('error', 'Failed', e.message); }
    },
  });
}

async function createFile() {
  promptModal({
    title: 'New file', label: 'File name', placeholder: 'untitled.txt', okLabel: 'Create',
    onSubmit: async (name) => {
      if (!name) return toast('error', 'Invalid name', 'Please enter a file name.');
      try {
        await api('/api/create', { method: 'POST', headers: jsonH, body: JSON.stringify({ path: state.path, name }) });
        closeModal();
        toast('success', 'File created', name);
        loadDir(state.path); refreshStorage();
      } catch (e) { toast('error', 'Failed', e.message); }
    },
  });
}

async function renameItem(item) {
  promptModal({
    title: 'Rename', label: 'New name', value: item.name, okLabel: 'Rename',
    onSubmit: async (name) => {
      if (!name || name === item.name) { if (!name) toast('error', 'Invalid name', ''); else closeModal(); return; }
      try {
        await api('/api/rename', { method: 'POST', headers: jsonH, body: JSON.stringify({ path: item.path, name }) });
        closeModal();
        toast('success', 'Renamed', name);
        loadDir(state.path); refreshStorage();
      } catch (e) { toast('error', 'Rename failed', e.message); }
    },
  });
}

async function duplicateItem(item) {
  try {
    await api('/api/duplicate', { method: 'POST', headers: jsonH, body: JSON.stringify({ path: item.path }) });
    toast('success', 'Duplicated', item.name);
    loadDir(state.path); refreshStorage();
  } catch (e) { toast('error', 'Failed', e.message); }
}

async function deletePaths(paths) {
  const names = paths.map((p) => p.split('/').pop());
  confirmModal({
    title: paths.length > 1 ? `Delete ${paths.length} items?` : 'Delete item?',
    message: `This will permanently delete <strong>${esc(names.join(', '))}</strong>. This action cannot be undone.`,
    onSubmit: async () => {
      try {
        for (const p of paths) {
          await api('/api/remove?path=' + encodeURIComponent(p), { method: 'DELETE' });
        }
        closeModal();
        toast('success', 'Deleted', `${paths.length} item${paths.length > 1 ? 's' : ''} removed.`);
        state.selected.clear();
        loadDir(state.path); refreshStorage();
      } catch (e) { toast('error', 'Delete failed', e.message); }
    },
  });
}

function downloadPaths(paths) {
  paths.forEach((p, i) => {
    setTimeout(() => {
      const a = document.createElement('a');
      a.href = '/api/download?path=' + encodeURIComponent(p);
      a.download = '';
      document.body.appendChild(a);
      a.click();
      a.remove();
    }, i * 350);
  });
  toast('info', 'Downloading', `${paths.length} item${paths.length > 1 ? 's' : ''}…`);
}

async function copySelected() {
  if (!state.selected.size) return;
  state.clipboard = { mode: 'copy', items: [...state.selected] };
  renderSelectionBar();
  toast('info', 'Copied', `${state.selected.size} item${state.selected.size > 1 ? 's' : ''} copied to clipboard.`);
}

async function cutSelected() {
  if (!state.selected.size) return;
  state.clipboard = { mode: 'cut', items: [...state.selected] };
  renderSelectionBar();
  toast('info', 'Cut', `${state.selected.size} item${state.selected.size > 1 ? 's' : ''} cut to clipboard.`);
}

async function pasteClipboard() {
  if (!state.clipboard || !state.clipboard.items.length) return toast('error', 'Clipboard empty', '');
  const { mode, items } = state.clipboard;
  const op = mode === 'cut' ? '/api/move' : '/api/copy';
  const label = mode === 'cut' ? 'moved' : 'copied';
  try {
    const res = await api(op, { method: 'POST', headers: jsonH, body: JSON.stringify({ sources: items, dest: state.path }) });
    closeContextMenu();
    if (mode === 'cut') state.clipboard = null;
    toast('success', 'Done', `${items.length} item${items.length > 1 ? 's' : ''} ${label}.`);
    renderSelectionBar();
    loadDir(state.path); refreshStorage();
  } catch (e) { toast('error', 'Paste failed', e.message); }
}

/* ------------------------------------------------------------------
 * Upload
 * ------------------------------------------------------------------ */
const jsonH = { 'Content-Type': 'application/json' };

async function uploadFiles(files, targetPath) {
  const list = [...files];
  if (!list.length) return;
  let ok = 0, failN = 0;
  for (const f of list) {
    try {
      const res = await fetch(
        `/api/upload-raw?path=${encodeURIComponent(targetPath)}&name=${encodeURIComponent(f.name)}`,
        { method: 'POST', body: f }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Upload failed (${res.status})`);
      ok++;
    } catch (e) { failN++; }
  }
  if (ok) toast('success', 'Upload complete', `${ok} file${ok > 1 ? 's' : ''} uploaded.`);
  if (failN) toast('error', 'Upload error', `${failN} file${failN > 1 ? 's' : ''} failed.`);
  loadDir(targetPath);
  refreshStorage();
}

function openUploadPicker() {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  input.onchange = () => { if (input.files.length) uploadFiles(input.files, state.path); };
  input.click();
}

/* ------------------------------------------------------------------
 * Search
 * ------------------------------------------------------------------ */
let searchTimer = null;
function onSearchInput() {
  const q = $('#searchInput').value.trim();
  clearTimeout(searchTimer);
  const results = $('#searchResults');
  if (!q) { results.classList.add('hidden'); results.innerHTML = ''; return; }
  searchTimer = setTimeout(async () => {
    try {
      const data = await api('/api/search?q=' + encodeURIComponent(q));
      renderSearchResults(data.items);
    } catch { /* ignore */ }
  }, 220);
}

function renderSearchResults(items) {
  const box = $('#searchResults');
  box.classList.remove('hidden');
  if (!items.length) {
    box.innerHTML = '<div class="search-empty">No results found.</div>';
    return;
  }
  box.innerHTML = items.slice(0, 30).map((it) => {
    const isImg = kindOf(it) === 'image';
    return `<div class="search-result" data-path="${esc(it.path)}" data-isdir="${it.isDir ? 1 : 0}">
      <div class="thumb ${isImg ? 'img-thumb' : ''}">${thumbHTML(it)}</div>
      <div style="min-width:0">
        <div class="sr-name">${esc(it.name)}</div>
        <div class="sr-path">${esc(it.path)}</div>
      </div>
      <div class="sr-info">${it.isDir ? 'Folder' : it.sizeLabel}</div>
    </div>`;
  }).join('');
}

function closeSearch() {
  $('#searchResults').classList.add('hidden');
  $('#searchResults').innerHTML = '';
}

function openSearchResult(el) {
  const path = el.dataset.path;
  const isDir = el.dataset.isdir === '1';
  closeSearch();
  $('#searchInput').value = '';
  if (isDir) navigate(path);
  else {
    // fetch real item info for preview
    api('/api/list?path=' + encodeURIComponent(parentPath(path))).then((res) => {
      const found = res.items.find((i) => i.path === path);
      if (found) previewFile(decorate([found])[0]);
    }).catch(() => toast('error', 'Open failed', 'Could not open this file.'));
  }
}

/* ------------------------------------------------------------------
 * Context menu
 * ------------------------------------------------------------------ */
function closeContextMenu() {
  const m = $('#contextMenu');
  m.classList.add('hidden');
  m.innerHTML = '';
}

function menuItemHTML(label, iconSVG, danger = false) {
  return `<button class="menu-item ${danger ? 'danger' : ''}">
    ${iconSVG}<span>${esc(label)}</span></button>`;
}

const MI = {
  open: '<svg class="icon" viewBox="0 0 24 24"><path d="M4 6h16M4 12h10M4 18h16"/></svg>',
  download: '<svg class="icon" viewBox="0 0 24 24"><path d="M12 4v11m0 0 4-4m-4 4-4-4M4 20h16"/></svg>',
  rename: '<svg class="icon" viewBox="0 0 24 24"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5Z"/></svg>',
  duplicate: '<svg class="icon" viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
  copy: '<svg class="icon" viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
  cut: '<svg class="icon" viewBox="0 0 24 24"><circle cx="6" cy="6" r="2.6"/><circle cx="6" cy="18" r="2.6"/><path d="M8.2 7.8 20 19M8.2 16.2 20 5"/></svg>',
  paste: '<svg class="icon" viewBox="0 0 24 24"><path d="M9 5h6M10 3h4a1 1 0 0 1 1 1v1H9V4a1 1 0 0 1 1-1Zm7 4H7a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2Z"/></svg>',
  del: '<svg class="icon" viewBox="0 0 24 24"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m3 0-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>',
  props: '<svg class="icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 8h.01M11 12h1v4h1"/></svg>',
  folder: '<svg class="icon" viewBox="0 0 24 24"><path d="M4 5h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z"/></svg>',
  file: '<svg class="icon" viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Zm0 0v5h5"/></svg>',
  upload: '<svg class="icon" viewBox="0 0 24 24"><path d="M12 16V4m0 0 4 4m-4-4-4 4M4 20h16"/></svg>',
  refresh: '<svg class="icon" viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5"/></svg>',
  selectall: '<svg class="icon" viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9 12l2 2 4-4"/></svg>',
};

function openItemMenu(item, x, y) {
  const selectedPaths = state.selected.has(item.path) ? [...state.selected] : [item.path];
  const multi = selectedPaths.length > 1;
  const items = [];
  items.push({ label: 'Open', icon: MI.open, onClick: () => openItem(item) });
  items.push({ sep: true });
  items.push({ label: 'Download', icon: MI.download, onClick: () => downloadPaths(selectedPaths) });
  items.push({ sep: true });
  items.push({ label: 'Cut', icon: MI.cut, onClick: () => cutSelected() });
  items.push({ label: 'Copy', icon: MI.copy, onClick: () => copySelected() });
  items.push({ sep: true });
  if (!multi) {
    items.push({ label: 'Rename', icon: MI.rename, onClick: () => renameItem(item) });
    items.push({ label: 'Duplicate', icon: MI.duplicate, onClick: () => duplicateItem(item) });
  }
  items.push({ label: 'Delete', icon: MI.del, danger: true, onClick: () => deletePaths(selectedPaths) });
  items.push({ sep: true });
  if (!multi) items.push({ label: 'Properties', icon: MI.props, onClick: () => propertiesModal(item) });

  showContextMenu(items, x, y);
}

function openEmptyMenu(x, y) {
  const items = [];
  items.push({ label: 'New folder', icon: MI.folder, onClick: createFolder });
  items.push({ label: 'New file', icon: MI.file, onClick: createFile });
  items.push({ sep: true });
  items.push({ label: 'Upload files', icon: MI.upload, onClick: openUploadPicker });
  if (state.clipboard && state.clipboard.items.length) {
    items.push({ label: 'Paste here', icon: MI.paste, onClick: pasteClipboard });
  }
  items.push({ sep: true });
  items.push({ label: 'Select all', icon: MI.selectall, onClick: selectAll });
  items.push({ label: 'Refresh', icon: MI.refresh, onClick: () => loadDir(state.path) });
  showContextMenu(items, x, y);
}

function showContextMenu(entries, x, y) {
  const menu = $('#contextMenu');
  menu.innerHTML = '';
  entries.forEach((e) => {
    if (e.sep) { menu.appendChild(el('<div class="menu-sep"></div>')); return; }
    const node = el(menuItemHTML(e.label, e.icon, e.danger));
    node.addEventListener('click', () => { closeContextMenu(); e.onClick && e.onClick(); });
    menu.appendChild(node);
  });
  menu.classList.remove('hidden');

  const rect = menu.getBoundingClientRect();
  if (x + rect.width > window.innerWidth - 8) x = window.innerWidth - rect.width - 8;
  if (y + rect.height > window.innerHeight - 8) y = window.innerHeight - rect.height - 8;
  menu.style.left = x + 'px';
  menu.style.top = y + 'px';
}

function selectAll() {
  state.items.forEach((i) => state.selected.add(i.path));
  applySelectionClasses();
  renderSelectionBar();
}

/* ------------------------------------------------------------------
 * Toasts
 * ------------------------------------------------------------------ */
function toast(type, title, msg) {
  const icons = {
    success: CHECK_SVG,
    error: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 8h.01M11 12h1v4h1"/><circle cx="12" cy="12" r="9"/></svg>',
  };
  const node = el(`<div class="toast ${type}">
    <div class="toast-icon">${icons[type] || icons.info}</div>
    <div class="toast-body"><div class="toast-title">${esc(title)}</div>${msg ? `<div class="toast-msg">${esc(msg)}</div>` : ''}</div>
  </div>`);
  $('#toasts').appendChild(node);
  setTimeout(() => {
    node.classList.add('out');
    setTimeout(() => node.remove(), 220);
  }, 3400);
}

/* ------------------------------------------------------------------
 * Storage widget
 * ------------------------------------------------------------------ */
async function refreshStorage() {
  try {
    const s = await api('/api/storage');
    const pct = Math.min(100, Math.max(0, s.pct || 0));
    $('#storageBarFill').style.width = pct + '%';
    $('#storagePct').textContent = pct.toFixed(0) + '%';
    $('#storageMeta').innerHTML = `${esc(s.usedLabel || s.sizeLabel || '')} of ${esc(s.totalLabel || '—')} used<br>${s.files ?? 0} files · ${s.dirs ?? 0} folders`;
  } catch { /* ignore */ }
}

/* ------------------------------------------------------------------
 * Theme
 * ------------------------------------------------------------------ */
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem('dexx:theme', theme);
  $('#themeToggle').innerHTML = theme === 'dark'
    ? '<svg class="icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'
    : '<svg class="icon" viewBox="0 0 24 24"><path d="M21 12.8A8.5 8.5 0 1 1 11.2 3a6.6 6.6 0 0 0 9.8 9.8Z"/></svg>';
}

/* ------------------------------------------------------------------
 * New-menu popover
 * ------------------------------------------------------------------ */
function toggleNewMenu() {
  let menu = $('#newMenu');
  if (menu) { menu.remove(); return; }
  const btn = $('#btnNew');
  const rect = btn.getBoundingClientRect();
  menu = el('<div id="newMenu" class="new-menu"></div>');
  const entries = [
    { label: 'New folder', icon: MI.folder, onClick: createFolder },
    { label: 'New file', icon: MI.file, onClick: createFile },
  ];
  entries.forEach((e) => {
    const node = el(menuItemHTML(e.label, e.icon));
    node.addEventListener('click', () => { menu.remove(); e.onClick(); });
    menu.appendChild(node);
  });
  menu.style.position = 'fixed';
  menu.style.left = Math.min(rect.right - 200, window.innerWidth - 210) + 'px';
  menu.style.top = (rect.bottom + 6) + 'px';
  document.body.appendChild(menu);
  setTimeout(() => document.addEventListener('click', closeNewMenu, { once: true }), 0);
}
function closeNewMenu() {
  $('#newMenu')?.remove();
}

/* ------------------------------------------------------------------
 * Drag & drop
 * ------------------------------------------------------------------ */
let dragDepth = 0;
const INTERNAL_MIME = 'application/x-dexx-paths';

function showDropOverlay() {
  $('#dropTarget').textContent = state.path === '/' ? 'Home' : state.path;
  $('#dropOverlay').classList.remove('hidden');
}
function hideDropOverlay() {
  $('#dropOverlay').classList.add('hidden');
  dragDepth = 0;
}

/* ------------------------------------------------------------------
 * Event wiring
 * ------------------------------------------------------------------ */
function wireEvents() {
  // Toolbar
  $('#btnBack').addEventListener('click', goBack);
  $('#btnForward').addEventListener('click', goForward);
  $('#btnUp').addEventListener('click', goUp);
  $('#btnRefresh').addEventListener('click', () => loadDir(state.path));
  $('#btnUpload').addEventListener('click', openUploadPicker);
  $('#btnNew').addEventListener('click', (e) => { e.stopPropagation(); toggleNewMenu(); });
  $('#sortSelect').addEventListener('change', (e) => { state.sort = e.target.value; localStorage.setItem('dexx:sort', state.sort); sortItems(); renderContent(); });
  $('#viewGrid').addEventListener('click', () => setView('grid'));
  $('#viewList').addEventListener('click', () => setView('list'));
  $('#themeToggle').addEventListener('click', () => applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));

  // Sidebar
  $$('.side-item[data-nav]').forEach((b) => b.addEventListener('click', () => navigate(b.dataset.nav)));

  // Breadcrumbs
  $('#breadcrumbs').addEventListener('click', (e) => {
    const crumb = e.target.closest('.crumb');
    if (crumb) navigate(crumb.dataset.path);
  });

  // Search
  $('#searchInput').addEventListener('input', onSearchInput);
  $('#searchInput').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeSearch(); $('#searchInput').blur(); }
  });
  $('#searchResults').addEventListener('mousedown', (e) => {
    const r = e.target.closest('.search-result');
    if (r) { e.preventDefault(); openSearchResult(r); }
  });

  // Selection bar
  $('#selClear').addEventListener('click', clearSelection);
  $('#selDelete').addEventListener('click', () => deletePaths([...state.selected]));
  $('#selDownload').addEventListener('click', () => downloadPaths([...state.selected]));
  $('#selCopy').addEventListener('click', () => { copySelected(); });

  // Content interactions (delegated)
  const content = $('#content');
  content.addEventListener('click', (e) => {
    if (e.target === content) { clearSelection(); closeContextMenu(); return; }
    const row = e.target.closest('.tile, .list-row');
    if (!row) { clearSelection(); return; }
    const item = itemAt(row.dataset.path);
    if (!item) return;
    handleItemClick(e, item, Number(row.dataset.index));
  });

  content.addEventListener('dblclick', (e) => {
    const row = e.target.closest('.tile, .list-row');
    if (!row) return;
    const item = itemAt(row.dataset.path);
    if (item) openItem(item);
  });

  content.addEventListener('contextmenu', (e) => {
    const row = e.target.closest('.tile, .list-row');
    if (row) {
      e.preventDefault();
      const item = itemAt(row.dataset.path);
      if (!state.selected.has(item.path)) selectOnly(item.path);
      openItemMenu(item, e.clientX, e.clientY);
    } else {
      e.preventDefault();
      openEmptyMenu(e.clientX, e.clientY);
    }
  });

  // "More" button on rows
  content.addEventListener('click', (e) => {
    const more = e.target.closest('.more-btn');
    if (more) {
      e.stopPropagation();
      const item = itemAt(more.dataset.path);
      if (!state.selected.has(item.path)) selectOnly(item.path);
      const r = more.getBoundingClientRect();
      openItemMenu(item, r.right - 220, r.bottom + 4);
    }
  });

  // Internal drag (move)
  content.addEventListener('dragstart', (e) => {
    const row = e.target.closest('.tile, .list-row');
    if (!row) return;
    const item = itemAt(row.dataset.path);
    if (!item) return;
    if (!state.selected.has(item.path)) selectOnly(item.path);
    e.dataTransfer.setData(INTERNAL_MIME, JSON.stringify([...state.selected]));
    e.dataTransfer.effectAllowed = 'move';
  });

  content.addEventListener('dragover', (e) => {
    if (e.dataTransfer.types.includes(INTERNAL_MIME)) {
      const row = e.target.closest('.tile, .list-row');
      if (row && itemAt(row.dataset.path)?.isDir) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        row.classList.add('drop-target');
      }
    }
  });
  content.addEventListener('dragleave', (e) => {
    const row = e.target.closest('.drop-target');
    if (row && !row.contains(e.relatedTarget)) row.classList.remove('drop-target');
  });
  content.addEventListener('drop', (e) => {
    $$('.drop-target').forEach((n) => n.classList.remove('drop-target'));
    if (e.dataTransfer.types.includes(INTERNAL_MIME)) {
      const row = e.target.closest('.tile, .list-row');
      const target = row && itemAt(row.dataset.path);
      if (target && target.isDir) {
        e.preventDefault();
        const sources = JSON.parse(e.dataTransfer.getData(INTERNAL_MIME) || '[]');
        moveInto(sources, target.path);
      }
    }
  });

  // Global drag & drop upload (OS files)
  window.addEventListener('dragenter', (e) => {
    if (e.dataTransfer.types.includes(INTERNAL_MIME)) return;
    if ([...e.dataTransfer.types].includes('Files')) { dragDepth++; showDropOverlay(); }
  });
  window.addEventListener('dragover', (e) => {
    if (e.dataTransfer.types.includes(INTERNAL_MIME)) return;
    if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); }
  });
  window.addEventListener('dragleave', (e) => {
    if (e.dataTransfer.types.includes(INTERNAL_MIME)) return;
    if (--dragDepth <= 0) hideDropOverlay();
  });
  window.addEventListener('drop', (e) => {
    hideDropOverlay();
    if (e.dataTransfer.types.includes(INTERNAL_MIME)) return;
    const files = e.dataTransfer.files;
    if (files && files.length) {
      e.preventDefault();
      uploadFiles(files, state.path);
    }
  });

  // Context menu / search global close
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#contextMenu')) closeContextMenu();
    if (!e.target.closest('.search-wrap')) closeSearch();
  });

  $('#modalOverlay').addEventListener('click', (e) => { if (e.target === $('#modalOverlay')) closeModal(); });

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    const tag = (e.target.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea' || e.target.isContentEditable;

    if (e.key === 'Escape') {
      closeModal(); closeContextMenu(); closeNewMenu(); closeSearch();
      if (!typing) clearSelection();
      return;
    }
    if (typing) return;

    if (e.key === '/' ) { e.preventDefault(); $('#searchInput').focus(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); selectAll(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') { copySelected(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'x') { cutSelected(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') { pasteClipboard(); return; }

    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (state.selected.size) { e.preventDefault(); deletePaths([...state.selected]); }
      return;
    }
    if (e.key === 'F2') {
      if (state.selected.size === 1) {
        const item = itemAt([...state.selected][0]);
        if (item) renameItem(item);
      }
      return;
    }
    if (e.key === 'Enter') {
      if (state.selected.size === 1) {
        const item = itemAt([...state.selected][0]);
        if (item) openItem(item);
      }
      return;
    }
    if (e.key === 'ArrowLeft' && e.altKey) goBack();
    if (e.key === 'ArrowRight' && e.altKey) goForward();
  });

  // Paste image/file from clipboard
  document.addEventListener('paste', (e) => {
    if (typing) return;
    const items = [...(e.clipboardData?.items || [])];
    const files = items.filter((i) => i.kind === 'file').map((i) => i.getAsFile()).filter(Boolean);
    if (files.length) { e.preventDefault(); uploadFiles(files, state.path); }
  });
}

async function moveInto(sources, dest) {
  if (!sources.length) return;
  try {
    await api('/api/move', { method: 'POST', headers: jsonH, body: JSON.stringify({ sources, dest }) });
    toast('success', 'Moved', `${sources.length} item${sources.length > 1 ? 's' : ''} moved to ${dest === '/' ? 'Home' : dest}.`);
    state.selected.clear();
    loadDir(state.path);
    refreshStorage();
  } catch (e) { toast('error', 'Move failed', e.message); }
}

function setView(view) {
  state.view = view;
  localStorage.setItem('dexx:view', view);
  $('#viewGrid').classList.toggle('active', view === 'grid');
  $('#viewList').classList.toggle('active', view === 'list');
  renderContent();
}

/* ------------------------------------------------------------------
 * Boot
 * ------------------------------------------------------------------ */
function init() {
  const savedTheme = localStorage.getItem('dexx:theme') || 'dark';
  applyTheme(savedTheme);
  $('#sortSelect').value = state.sort;
  setView(state.view);
  wireEvents();
  navigate('/', { push: false });
  refreshStorage();
}

document.addEventListener('DOMContentLoaded', init);
