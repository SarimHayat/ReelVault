# ReelVault — Local Social Reel Downloader & Media Studio

ReelVault is a full-stack React + Express application that inspects and batch-downloads public social media reels (Instagram Reels, TikTok, YouTube Shorts, and X) into your browser's IndexedDB local gallery with custom folders, per-clip quality and format selection, disk folder export, and an auto-updating `yt-dlp` download engine.

## Prerequisites

Make sure the following are installed on your machine and available in your `PATH`:

- **Node.js** `v22.18+` (recommended `v22+`) and `npm`
- **Python 3** (`python3` on macOS/Linux, or `python` on Windows)
- **FFmpeg** (`ffmpeg` on macOS/Linux/Windows for merging video/audio streams and converting formats)

> Note: You do **not** need to install `yt-dlp` manually — ReelVault automatically downloads and verifies the standalone `yt-dlp` binary into `.engine/yt-dlp` on first launch and updates it on click.

## Running Locally

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Start the development server** (runs Express API + Vite dev server together on port `3000`):
   ```bash
   npm run dev
   ```

3. **Open in your browser**:
   Visit [http://localhost:3000](http://localhost:3000)

## Production Build

```bash
npm run build
NODE_ENV=production npm start
```

(On Windows PowerShell: `$env:NODE_ENV="production"; npm start`)

## Project Structure

- `server.ts` — Express server entry point + API endpoints (`/api/inspect`, `/api/download`, `/api/thumbnail`, `/api/engine/*`)
- `server/engine.ts` — `yt-dlp` & `ffmpeg` media extraction, SSE progress streaming, and GitHub release auto-updater
- `server/security.ts` — SSRF URL/DNS validation, filename sanitization, and path confinement
- `src/App.tsx` — Main studio workspace shell & batch queue orchestrator
- `src/components/` — TopBar, WorkspaceSidebar, CaptureWorkspace, GalleryWorkspace, FoldersWorkspace, EngineWorkspace, EngineUpdateBanner, ReelPlayerModal
- `src/lib/` — IndexedDB vault (`db.ts`), File System Access API disk export (`diskExport.ts`), API client (`api.ts`), formatters
