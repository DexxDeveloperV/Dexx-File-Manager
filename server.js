/**
 * Dexx File Manager — server
 * ---------------------------
 * A zero-dependency file manager backend built on Node's built-in `http` module.
 *
 * It exposes a small JSON API under `/api/*` and serves the static frontend
 * from `/public`. All filesystem operations are sandboxed to ROOT_DIR so the
 * app can never touch paths outside the managed storage area.
 */

'use strict';

const http = require('http');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT || 3000);

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const PUBLIC_DIR = path.join(__dirname, 'public');
const ROOT_DIR = path.resolve(process.env.DEXX_ROOT || path.join(__dirname, 'storage'));
const MAX_BODY = 200 * 1024 * 1024; // 200 MB upload ceiling
const TEXT_PREVIEW_LIMIT = 1024 * 1024; // 1 MB text preview ceiling

const MIME = {
  '.html': 'text/html', '.htm': 'text/html', '.css': 'text/css',
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.cjs': 'text/javascript',
  '.json': 'application/json', '.map': 'application/json',
  '.txt': 'text/plain', '.md': 'text/markdown', '.markdown': 'text/markdown',
  '.csv': 'text/csv', '.tsv': 'text/tab-separated-values', '.xml': 'text/xml',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.bmp': 'image/bmp', '.avif': 'image/avif',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
  '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.flac': 'audio/flac',
  '.aac': 'audio/aac', '.opus': 'audio/opus',
  '.pdf': 'application/pdf', '.zip': 'application/zip',
  '.rar': 'application/x-rar-compressed', '.7z': 'application/x-7z-compressed',
  '.tar': 'application/x-tar', '.gz': 'application/gzip', '.tgz': 'application/gzip',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.otf': 'font/otf', '.eot': 'application/vnd.ms-fontobject',
  '.apk': 'application/vnd.android.package-archive',
  '.iso': 'application/x-iso9660-image', '.exe': 'application/x-msdownload',
  '.wasm': 'application/wasm',
};

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'js', 'mjs', 'cjs', 'ts',
  'tsx', 'jsx', 'html', 'htm', 'css', 'xml', 'yml', 'yaml', 'toml', 'ini',
  'log', 'sh', 'bash', 'zsh', 'bat', 'cmd', 'ps1', 'py', 'java', 'c', 'cpp',
  'cc', 'h', 'hpp', 'cs', 'go', 'rs', 'php', 'rb', 'sql', 'env', 'gitignore',
  'conf', 'config', 'properties', 'sass', 'scss', 'less', 'vue', 'svelte',
  'svg', 'lock', 'rc', 'plist', 'tex', 'rst', 'gradle', 'kt', 'swift', 'dart',
  'lua', 'r', 'pl', 'asm', 'make', 'dockerfile', 'editorconfig',
]);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function send(res, status, data, headers = {}) {
  const body = typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data);
  const isJson = !(typeof data === 'string' || Buffer.isBuffer(data));
  res.writeHead(status, {
    ...(isJson ? { 'Content-Type': 'application/json; charset=utf-8' } : {}),
    ...headers,
  });
  res.end(body);
}

function fail(res, status, message) {
  send(res, status, { error: message });
}

/** Resolve a user-supplied relative path safely inside ROOT_DIR. */
function resolveSafe(relPath) {
  const decoded = decodeURIComponent(String(relPath || '/'));
  const normalized = path.posix.normalize('/' + decoded.replace(/\\/g, '/')).replace(/^\/+/, '');
  const abs = path.join(ROOT_DIR, normalized);
  const rootWithSep = ROOT_DIR.endsWith(path.sep) ? ROOT_DIR : ROOT_DIR + path.sep;
  if (abs !== ROOT_DIR && !abs.startsWith(rootWithSep)) {
    return null;
  }
  return abs;
}

function relFromAbs(abs) {
  const rel = path.relative(ROOT_DIR, abs).split(path.sep).join('/');
  return '/' + rel;
}

function extOf(name) {
  return path.extname(name).toLowerCase();
}

function mimeOf(name) {
  return MIME[extOf(name)] || 'application/octet-stream';
}

function isTextFile(name) {
  const ext = extOf(name).replace(/^\./, '').toLowerCase();
  if (ext === 'svg') return true;
  return TEXT_EXTENSIONS.has(ext);
}

function formatBytes(n) {
  if (!Number.isFinite(n) || n < 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

async function statToItem(abs) {
  const st = await fsp.lstat(abs);
  const name = path.basename(abs);
  const isDir = st.isDirectory();
  const isSymlink = st.isSymbolicLink();
  let resolvedType = isDir ? 'dir' : (isSymlink ? 'symlink' : 'file');
  let size = st.size;
  if (isSymlink) {
    try {
      const target = await fsp.stat(abs);
      resolvedType = target.isDirectory() ? 'dir' : 'file';
      size = target.size;
    } catch { /* dangling symlink */ }
  }
  return {
    name,
    path: relFromAbs(abs),
    type: resolvedType,
    isDir: resolvedType === 'dir',
    size,
    sizeLabel: formatBytes(size),
    mtime: st.mtimeMs,
    mtimeLabel: new Date(st.mtimeMs).toISOString(),
    ext: isDir ? '' : extOf(name),
    symlink: isSymlink,
  };
}

async function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function parseQuery(url) {
  const q = {};
  const idx = url.indexOf('?');
  if (idx === -1) return q;
  for (const [k, v] of new URLSearchParams(url.slice(idx + 1))) q[k] = v;
  return q;
}

/** Recursively compute storage usage + counts. */
async function computeStorage() {
  let size = 0;
  let files = 0;
  let dirs = 0;
  async function walk(abs) {
    let entries;
    try {
      entries = await fsp.readdir(abs, { withFileTypes: true });
    } catch { return; }
    for (const e of entries) {
      const p = path.join(abs, e.name);
      if (e.isDirectory()) {
        dirs++;
        await walk(p);
      } else if (e.isFile()) {
        files++;
        try { size += (await fsp.stat(p)).size; } catch { /* ignore */ }
      }
    }
  }
  await walk(ROOT_DIR);
  let total = 0, free = 0, used = 0;
  try {
    const s = fs.statfsSync(ROOT_DIR);
    total = (s.blocks * s.bsize) || 0;
    free = (s.bfree * s.bsize) || 0;
    used = Math.max(0, total - free);
  } catch { /* statfs unavailable */ }
  return {
    size, sizeLabel: formatBytes(size), files, dirs,
    total, totalLabel: formatBytes(total), free, freeLabel: formatBytes(free),
    used, usedLabel: formatBytes(used),
    pct: total ? Math.round((used / total) * 100) : 0,
  };
}

let storageCache = { at: 0, value: null };
async function storageInfo() {
  if (!storageCache.value || Date.now() - storageCache.at > 5000) {
    storageCache.value = await computeStorage();
    storageCache.at = Date.now();
  }
  return storageCache.value;
}

async function recursiveSearch(query, max = 200) {
  const q = String(query).toLowerCase();
  const results = [];
  async function walk(abs) {
    if (results.length >= max) return;
    let entries;
    try {
      entries = await fsp.readdir(abs, { withFileTypes: true });
    } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (results.length >= max) break;
      if (!e.name.toLowerCase().includes(q)) continue;
      try { results.push(await statToItem(path.join(abs, e.name))); } catch { /* ignore */ }
    }
    for (const e of entries) {
      if (results.length >= max) break;
      if (e.isDirectory()) await walk(path.join(abs, e.name));
    }
  }
  await walk(ROOT_DIR);
  return results;
}

async function ensureRoot() {
  await fsp.mkdir(ROOT_DIR, { recursive: true });
}

// ---------------------------------------------------------------------------
// Seeding (first run)
// ---------------------------------------------------------------------------

async function seedIfNeeded() {
  await ensureRoot();
  const entries = await fsp.readdir(ROOT_DIR);
  if (entries.length > 0) return;

  const mkdir = (p) => fsp.mkdir(path.join(ROOT_DIR, p), { recursive: true });
  const write = (p, content) => fsp.writeFile(path.join(ROOT_DIR, p), content);

  await mkdir('Documents');
  await mkdir('Pictures');
  await mkdir('Music');
  await mkdir('Videos');
  await mkdir('Downloads');
  await mkdir('Projects/dexx-app');

  await write('Welcome to Dexx.txt',
`Welcome to Dexx File Manager! 👋
================================

This is your personal storage space. A few quick tips:

• Double-click a folder to open it.
• Use the toolbar (or right-click) to create folders and files.
• Drag & drop files anywhere to upload them.
• Double-click a text file to edit it right in the browser.
• Press Ctrl/Cmd + click to select multiple items.

Happy organizing!
— Dexx Developer
`);

  await write('Documents/notes.md',
`# Notes

- Buy coffee ☕
- Review the Dexx File Manager roadmap
- Ship version 1.0
`);

  await write('Documents/todo.csv',
'Task,Status,Due\nDesign logo,done,2026-08-01\nBuild UI,in-progress,2026-09-05\nWrite docs,todo,2026-09-20\n');

  await write('Projects/dexx-app/README.md',
`# dexx-app

Example project inside Dexx File Manager.
`);

  // Copy any bundled sample images into Pictures (if present).
  const samplesDir = path.join(__dirname, 'samples');
  try {
    const samples = await fsp.readdir(samplesDir);
    for (const s of samples) {
      if (/\.(png|jpe?g|webp|gif|svg)$/i.test(s)) {
        await fsp.copyFile(path.join(samplesDir, s), path.join(ROOT_DIR, 'Pictures', s));
      }
    }
  } catch { /* no samples directory */ }
}

// ---------------------------------------------------------------------------
// API handlers
// ---------------------------------------------------------------------------

const handlers = {
  // GET /api/list?path=/
  async list(q, res) {
    const abs = resolveSafe(q.path);
    if (!abs) return fail(res, 400, 'Invalid path');
    let st;
    try { st = await fsp.stat(abs); } catch { return fail(res, 404, 'Path not found'); }
    if (!st.isDirectory()) return fail(res, 400, 'Not a directory');
    const entries = await fsp.readdir(abs, { withFileTypes: true });
    const items = [];
    for (const e of entries) {
      try { items.push(await statToItem(path.join(abs, e.name))); } catch { /* skip unreadable */ }
    }
    const parent = relFromAbs(abs) === '/' ? null : relFromAbs(path.dirname(abs));
    send(res, 200, {
      path: relFromAbs(abs),
      name: relFromAbs(abs) === '/' ? 'Home' : path.basename(abs),
      parent,
      items,
    });
  },

  // GET /api/read?path=...
  async read(q, res) {
    const abs = resolveSafe(q.path);
    if (!abs) return fail(res, 400, 'Invalid path');
    let st;
    try { st = await fsp.stat(abs); } catch { return fail(res, 404, 'File not found'); }
    if (st.isDirectory()) return fail(res, 400, 'Is a directory');
    if (!isTextFile(abs)) return fail(res, 415, 'Not a text file');
    if (st.size > TEXT_PREVIEW_LIMIT) return fail(res, 413, 'File too large to preview');
    const content = await fsp.readFile(abs, 'utf8');
    send(res, 200, { path: relFromAbs(abs), name: path.basename(abs), content, size: st.size, sizeLabel: formatBytes(st.size), mtime: st.mtimeMs });
  },

  // POST /api/write { path, content }
  async write(q, res, body) {
    const abs = resolveSafe(body.path);
    if (!abs) return fail(res, 400, 'Invalid path');
    try {
      await fsp.writeFile(abs, String(body.content ?? ''), 'utf8');
      const item = await statToItem(abs);
      storageCache.at = 0;
      send(res, 200, { ok: true, item });
    } catch (e) { fail(res, 500, e.message); }
  },

  // POST /api/mkdir { path, name }
  async mkdir(q, res, body) {
    const parent = resolveSafe(body.path);
    if (!parent) return fail(res, 400, 'Invalid path');
    const name = cleanName(body.name);
    if (!name) return fail(res, 400, 'Invalid name');
    const abs = path.join(parent, name);
    try {
      await fsp.mkdir(abs);
      storageCache.at = 0;
      send(res, 200, { ok: true, item: await statToItem(abs) });
    } catch (e) {
      fail(res, e.code === 'EEXIST' ? 409 : 500, e.code === 'EEXIST' ? 'Already exists' : e.message);
    }
  },

  // POST /api/create { path, name }
  async create(q, res, body) {
    const parent = resolveSafe(body.path);
    if (!parent) return fail(res, 400, 'Invalid path');
    const name = cleanName(body.name);
    if (!name) return fail(res, 400, 'Invalid name');
    const abs = path.join(parent, name);
    try {
      await fsp.writeFile(abs, '', { flag: 'wx' });
      storageCache.at = 0;
      send(res, 200, { ok: true, item: await statToItem(abs) });
    } catch (e) {
      fail(res, e.code === 'EEXIST' ? 409 : 500, e.code === 'EEXIST' ? 'Already exists' : e.message);
    }
  },

  // POST /api/rename { path, name }
  async rename(q, res, body) {
    const abs = resolveSafe(body.path);
    if (!abs) return fail(res, 400, 'Invalid path');
    if (abs === ROOT_DIR) return fail(res, 400, 'Cannot rename root');
    const name = cleanName(body.name);
    if (!name) return fail(res, 400, 'Invalid name');
    const target = path.join(path.dirname(abs), name);
    try {
      await fsp.rename(abs, target);
      storageCache.at = 0;
      send(res, 200, { ok: true, item: await statToItem(target), path: relFromAbs(target) });
    } catch (e) {
      fail(res, e.code === 'EEXIST' ? 409 : 500, e.code === 'EEXIST' ? 'Already exists' : e.message);
    }
  },

  // POST /api/move { sources: [], dest }
  async move(q, res, body) {
    const dest = resolveSafe(body.dest);
    if (!dest) return fail(res, 400, 'Invalid destination');
    const sources = Array.isArray(body.sources) ? body.sources : [];
    const moved = [];
    for (const s of sources) {
      const src = resolveSafe(s);
      if (!src || src === ROOT_DIR) continue;
      const target = path.join(dest, path.basename(src));
      try {
        await fsp.rename(src, target);
        moved.push(await statToItem(target));
      } catch (e) { /* skip */ }
    }
    storageCache.at = 0;
    send(res, 200, { ok: true, moved });
  },

  // POST /api/copy { sources: [], dest }
  async copy(q, res, body) {
    const dest = resolveSafe(body.dest);
    if (!dest) return fail(res, 400, 'Invalid destination');
    const sources = Array.isArray(body.sources) ? body.sources : [];
    const copied = [];
    const copyRecursive = async (src, target) => {
      const st = await fsp.lstat(src);
      if (st.isDirectory()) {
        await fsp.mkdir(target, { recursive: true });
        const entries = await fsp.readdir(src);
        for (const e of entries) await copyRecursive(path.join(src, e), path.join(target, e));
      } else {
        await fsp.copyFile(src, target);
      }
    };
    for (const s of sources) {
      const src = resolveSafe(s);
      if (!src || src === ROOT_DIR) continue;
      const target = uniqueTarget(dest, path.basename(src));
      try {
        await copyRecursive(src, target);
        copied.push(await statToItem(target));
      } catch (e) { /* skip */ }
    }
    storageCache.at = 0;
    send(res, 200, { ok: true, copied });
  },

  // POST /api/duplicate { path }
  async duplicate(q, res, body) {
    const abs = resolveSafe(body.path);
    if (!abs || abs === ROOT_DIR) return fail(res, 400, 'Invalid path');
    const target = uniqueTarget(path.dirname(abs), path.basename(abs));
    try {
      const st = await fsp.lstat(abs);
      if (st.isDirectory()) {
        const copyRecursive = async (src, dst) => {
          const s = await fsp.lstat(src);
          if (s.isDirectory()) {
            await fsp.mkdir(dst, { recursive: true });
            for (const e of await fsp.readdir(src)) await copyRecursive(path.join(src, e), path.join(dst, e));
          } else await fsp.copyFile(src, dst);
        };
        await copyRecursive(abs, target);
      } else {
        await fsp.copyFile(abs, target);
      }
      storageCache.at = 0;
      send(res, 200, { ok: true, item: await statToItem(target) });
    } catch (e) { fail(res, 500, e.message); }
  },

  // DELETE /api/remove?path=...
  async remove(q, res) {
    const abs = resolveSafe(q.path);
    if (!abs) return fail(res, 400, 'Invalid path');
    if (abs === ROOT_DIR) return fail(res, 400, 'Cannot delete root');
    try {
      await fsp.rm(abs, { recursive: true, force: true });
      storageCache.at = 0;
      send(res, 200, { ok: true });
    } catch (e) { fail(res, 500, e.message); }
  },

  // POST /api/upload { path, name, data }
  async upload(q, res, body) {
    const parent = resolveSafe(body.path);
    if (!parent) return fail(res, 400, 'Invalid path');
    let name = cleanName(body.name);
    if (!name) return fail(res, 400, 'Invalid name');
    if (!body.data || typeof body.data !== 'string') return fail(res, 400, 'Missing file data');
    const m = /^data:([^;]*);base64,(.*)$/s.exec(body.data);
    let buf;
    if (m) {
      buf = Buffer.from(m[2], 'base64');
    } else {
      try { buf = Buffer.from(body.data, 'base64'); } catch { return fail(res, 400, 'Invalid base64'); }
    }
    let target = path.join(parent, name);
    if (body.overwrite) {
      // keep unique name instead of clobbering
      target = uniqueTarget(parent, name);
    }
    try {
      await fsp.writeFile(target, buf);
      storageCache.at = 0;
      send(res, 200, { ok: true, item: await statToItem(target) });
    } catch (e) { fail(res, 500, e.message); }
  },

  // POST /api/upload-raw?path=...&name=...  (streamed binary body)
  uploadRaw(q, req, res) {
    const parent = resolveSafe(q.path);
    if (!parent) return fail(res, 400, 'Invalid path');
    const name = cleanName(q.name);
    if (!name) return fail(res, 400, 'Invalid name');
    const target = uniqueTarget(parent, name);
    const ws = fs.createWriteStream(target);
    let size = 0;
    let aborted = false;

    const abort = (code, msg) => {
      if (aborted || res.writableEnded) return;
      aborted = true;
      ws.destroy();
      fsp.rm(target, { force: true }).catch(() => {});
      req.destroy();
      fail(res, code, msg);
    };

    ws.on('error', () => abort(500, 'Write failed'));
    req.on('data', (c) => {
      if (aborted) return;
      size += c.length;
      if (size > MAX_BODY) return abort(413, 'Payload too large');
      if (!ws.write(c)) {
        req.pause();
        ws.once('drain', () => { if (!aborted) req.resume(); });
      }
    });
    req.on('end', () => { if (!aborted) ws.end(); });
    req.on('error', () => abort(400, 'Upload aborted'));
    ws.on('finish', async () => {
      if (aborted || res.writableEnded) return;
      storageCache.at = 0;
      try {
        send(res, 200, { ok: true, item: await statToItem(target) });
      } catch (e) { fail(res, 500, e.message); }
    });
  },

  // GET /api/search?q=
  async search(q, res) {
    if (!q.q) return send(res, 200, { items: [] });
    const items = await recursiveSearch(q.q);
    send(res, 200, { items });
  },

  // GET /api/storage
  async storage(q, res) {
    send(res, 200, await storageInfo());
  },
};

function cleanName(name) {
  const n = String(name || '').trim();
  if (!n) return null;
  if (/[\/\\]/.test(n)) return null;
  if (n === '.' || n === '..') return null;
  return n;
}

function uniqueTarget(dir, name) {
  const ext = path.extname(name);
  const base = path.basename(name, ext) || name;
  let candidate = path.join(dir, name);
  let i = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${base} (${i})${ext}`);
    i++;
  }
  return candidate;
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

const STATIC_TYPES = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.json': 'application/json', '.map': 'application/json',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.otf': 'font/otf', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4',
};

async function serveStatic(res, urlPath) {
  let rel = decodeURIComponent(urlPath.split('?')[0]);
  if (rel === '/') rel = '/index.html';
  let abs = path.join(PUBLIC_DIR, rel);
  if (!abs.startsWith(PUBLIC_DIR)) return fail(res, 403, 'Forbidden');
  try {
    let st = await fsp.stat(abs);
    if (st.isDirectory()) abs = path.join(abs, 'index.html');
    st = await fsp.stat(abs);
    const ext = path.extname(abs).toLowerCase();
    const type = STATIC_TYPES[ext] || 'application/octet-stream';
    const stream = fs.createReadStream(abs);
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': st.size,
      'Cache-Control': 'no-cache',
    });
    stream.pipe(res);
  } catch {
    // SPA fallback
    try {
      const idx = path.join(PUBLIC_DIR, 'index.html');
      const st = await fsp.stat(idx);
      res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Length': st.size });
      fs.createReadStream(idx).pipe(res);
    } catch {
      fail(res, 404, 'Not found');
    }
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  try {
    // ---- API ----
    if (pathname.startsWith('/api/')) {
      const route = pathname.slice(5);
      const query = parseQuery(url.search);

      if (route === 'list' && req.method === 'GET') return await handlers.list(query, res);
      if (route === 'read' && req.method === 'GET') return await handlers.read(query, res);
      if (route === 'search' && req.method === 'GET') return await handlers.search(query, res);
      if (route === 'storage' && req.method === 'GET') return await handlers.storage(query, res);
      if (route === 'remove' && req.method === 'DELETE') return await handlers.remove(query, res);
      if (route === 'remove' && req.method === 'POST') {
        const body = await readJson(req);
        query.path = body.path;
        return await handlers.remove(query, res);
      }

      if (route === 'upload-raw' && req.method === 'POST') {
        return handlers.uploadRaw(query, req, res);
      }

      if (req.method === 'POST') {
        const body = await readJson(req);
        const map = { write: handlers.write, mkdir: handlers.mkdir, create: handlers.create, rename: handlers.rename, move: handlers.move, copy: handlers.copy, duplicate: handlers.duplicate, upload: handlers.upload };
        if (map[route]) return await map[route](query, res, body);
      }

      // Raw file streaming (for media preview)
      if (route === 'raw' && req.method === 'GET') {
        const abs = resolveSafe(query.path);
        if (!abs) return fail(res, 400, 'Invalid path');
        let st;
        try { st = await fsp.stat(abs); } catch { return fail(res, 404, 'Not found'); }
        if (st.isDirectory()) return fail(res, 400, 'Is a directory');
        res.writeHead(200, {
          'Content-Type': mimeOf(abs),
          'Content-Length': st.size,
          'Content-Disposition': 'inline',
        });
        return fs.createReadStream(abs).pipe(res);
      }

      if (route === 'download' && req.method === 'GET') {
        const abs = resolveSafe(query.path);
        if (!abs) return fail(res, 400, 'Invalid path');
        let st;
        try { st = await fsp.stat(abs); } catch { return fail(res, 404, 'Not found'); }
        if (st.isDirectory()) return fail(res, 400, 'Is a directory');
        const name = encodeURIComponent(path.basename(abs));
        res.writeHead(200, {
          'Content-Type': mimeOf(abs),
          'Content-Length': st.size,
          'Content-Disposition': `attachment; filename="${name}"; filename*=UTF-8''${name}`,
        });
        return fs.createReadStream(abs).pipe(res);
      }

      return fail(res, 404, 'Unknown API route');
    }

    // ---- Static ----
    if (req.method === 'GET' || req.method === 'HEAD') {
      return await serveStatic(res, pathname);
    }

    return fail(res, 405, 'Method not allowed');
  } catch (e) {
    if (e.message === 'Payload too large') return fail(res, 413, 'Payload too large');
    if (e.message === 'Invalid JSON body') return fail(res, 400, 'Invalid JSON body');
    return fail(res, 500, e.message || 'Internal error');
  }
});

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

(async () => {
  await seedIfNeeded();
  server.listen(PORT, HOST, () => {
    console.log('');
    console.log('  ██████╗ ███████╗██╗  ██╗██╗  ██╗');
    console.log('  ██╔══██╗██╔════╝╚██╗██╔╝╚██╗██╔╝');
    console.log('  ██║  ██║█████╗   ╚███╔╝  ╚███╔╝ ');
    console.log('  ██║  ██║██╔══╝   ██╔██╗  ██╔██╗ ');
    console.log('  ██████╔╝███████╗██╔╝ ██╗██╔╝ ██╗');
    console.log('  ╚═════╝ ╚══════╝╚═╝  ╚═╝╚═╝  ╚═╝');
    console.log('        Dexx File Manager v1.0.0');
    console.log('');
    console.log(`  ➜  Listening on http://${HOST}:${PORT}`);
    console.log(`  ➜  Storage root: ${ROOT_DIR}`);
    console.log('');
  });
})().catch((e) => {
  console.error('Failed to boot Dexx File Manager:', e);
  process.exit(1);
});
