<div align="center">

# 📁 Dexx File Manager

**A modern, self-hosted web file manager — zero runtime dependencies.**

Built on pure Node.js (`http` module) with a vanilla HTML/CSS/JS frontend.
No frameworks, no build step, no `node_modules`.

</div>

---

## ✨ Features

- **Browse & navigate** — grid and list views, breadcrumbs, back/forward/up, sort by name / date / size / type.
- **Full file operations** — create folders & files, rename, duplicate, delete, copy, cut & paste, move (drag & drop onto folders).
- **Multi-select** — Ctrl/Cmd-click, Shift-click range, `Ctrl+A` select-all, plus a selection toolbar for batch actions.
- **Live preview** — images, video, audio, and PDFs preview inline; text & code files open in a built-in editor with save.
- **Upload** — click to upload, or drag & drop files anywhere (and paste images straight from the clipboard).
- **Search** — instant filename search across the whole storage tree (press `/`).
- **Storage meter** — real-time disk usage readout in the sidebar.
- **Dark / light theme** — with a violet → indigo → cyan "Dexx" brand identity.
- **Keyboard shortcuts** — `/` search, `F2` rename, `Delete` remove, `Enter` open, `Ctrl/Cmd+A/C/X/V` select/cut/copy/paste, `Esc` close.
- **Safe by design** — every path is resolved and sandboxed to the storage root, so the app can never touch files outside it.

## 🚀 Quick start

Requires **Node.js ≥ 18**.

```bash
npm start          # or: node server.js
```

Then open <http://localhost:3000>.

The app creates a `storage/` folder on first run and seeds it with a few example
folders and files (including the sample images in `samples/`).

### Configuration

| Variable    | Default                  | Description                          |
|-------------|--------------------------|--------------------------------------|
| `PORT`      | `3000`                   | Port to listen on                    |
| `HOST`      | `0.0.0.0`                | Bind address                         |
| `DEXX_ROOT` | `./storage`              | Managed storage directory            |

## 📂 Project structure

```
Dexx-File-Manager/
├── server.js          # zero-dependency HTTP server + JSON API
├── public/
│   ├── index.html     # app shell
│   ├── styles.css     # full styling (dark + light themes)
│   ├── app.js         # frontend logic (no libraries)
│   └── favicon.svg    # Dexx brand mark
├── samples/           # sample images seeded into Pictures/
└── storage/           # user files at runtime (gitignored)
```

## 🔌 API

| Method | Endpoint                          | Description                          |
|--------|-----------------------------------|--------------------------------------|
| GET    | `/api/list?path=/`                | List a directory                     |
| GET    | `/api/read?path=/x/file.txt`      | Read a text file                     |
| POST   | `/api/write`                      | Write text to a file                 |
| POST   | `/api/mkdir`                      | Create a folder                      |
| POST   | `/api/create`                     | Create an empty file                 |
| POST   | `/api/rename`                     | Rename a file or folder              |
| POST   | `/api/move` / `/api/copy`         | Move / copy items                    |
| POST   | `/api/duplicate`                  | Duplicate an item                    |
| DELETE | `/api/remove?path=/x`             | Delete an item                       |
| POST   | `/api/upload-raw?path=/&name=f`   | Stream-upload a file (raw body)      |
| GET    | `/api/raw?path=/x`                | Stream a file inline (for preview)   |
| GET    | `/api/download?path=/x`           | Download a file                      |
| GET    | `/api/search?q=term`              | Search filenames recursively         |
| GET    | `/api/storage`                    | Storage usage statistics             |

## 🛠 Tech

- **Backend:** Node.js built-in `http`, `fs`, `path` — no npm dependencies.
- **Frontend:** vanilla JavaScript, CSS custom properties (theming), SVG icons.
- **Fonts:** Inter & JetBrains Mono via Google Fonts (with system fallbacks).

## 📄 License

[MIT](LICENSE) © 2026 Dexx Developer
