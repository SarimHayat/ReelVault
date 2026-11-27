import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  cleanupJob,
  clearEngineCookies,
  ensureEngineReady,
  getCompletedJobFile,
  getEngineStatus,
  getJobSnapshot,
  inspectMediaUrl,
  saveEngineCookies,
  startDownloadJob,
  subscribeToJob,
  updateDownloadEngine,
} from './server/engine.ts';
import { validateMediaUrl } from './server/security.ts';
import type { MediaFormat, VideoQuality } from './src/types/reel.ts';

const PORT = Number.parseInt(process.env.PORT || '3000', 10) || 3000;
const VALID_QUALITIES = new Set<VideoQuality>(['2160p', '1080p', '720p', '480p', 'audio']);
const VALID_FORMATS = new Set<MediaFormat>(['mp4', 'webm', 'mov', 'mp3', 'm4a']);

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Health & Engine status
  app.get('/api/engine/status', async (req, res) => {
    try {
      const force = req.query.force === '1' || req.query.force === 'true';
      const status = await getEngineStatus(force);
      res.json(status);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to read engine status.',
      });
    }
  });

  app.post('/api/engine/update', async (_req, res) => {
    try {
      const updated = await updateDownloadEngine();
      res.json(updated);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Engine update failed.',
      });
    }
  });

  app.post('/api/engine/cookies', async (req, res) => {
    const rawCookies = req.body?.cookies;
    if (typeof rawCookies !== 'string') {
      res.status(400).json({ error: 'Cookies text is required.' });
      return;
    }
    try {
      const result = await saveEngineCookies(rawCookies);
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to save session cookies.',
      });
    }
  });

  app.delete('/api/engine/cookies', async (_req, res) => {
    try {
      await clearEngineCookies();
      res.json({ hasCookies: false, cookieCount: 0 });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to clear session cookies.',
      });
    }
  });

  // Inspect single or batch URLs
  app.post('/api/inspect', async (req, res) => {
    const rawUrl = req.body?.url;
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
      res.status(400).json({ error: 'A valid video URL is required.' });
      return;
    }
    try {
      const inspected = await inspectMediaUrl(rawUrl);
      res.json(inspected);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to inspect video URL.',
      });
    }
  });

  // Start a media extraction/transcode job
  app.post('/api/download', async (req, res) => {
    const { url, quality, format, title } = req.body || {};
    if (typeof url !== 'string' || !url.trim()) {
      res.status(400).json({ error: 'A valid video URL is required.' });
      return;
    }

    const safeQuality: VideoQuality = VALID_QUALITIES.has(quality) ? quality : '1080p';
    const safeFormat: MediaFormat = VALID_FORMATS.has(format) ? format : 'mp4';

    try {
      const jobId = await startDownloadJob({
        url,
        quality: safeQuality,
        format: safeFormat,
        title: typeof title === 'string' ? title : undefined,
      });
      res.json({ jobId });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to start download job.',
      });
    }
  });

  // Stream live job progress via SSE
  app.get('/api/download/:jobId/events', (req, res) => {
    const { jobId } = req.params;
    const snapshot = getJobSnapshot(jobId);
    if (!snapshot) {
      res.status(404).json({ error: 'Download job not found.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(`data: ${JSON.stringify(snapshot)}\n\n`);

    if (snapshot.status === 'ready' || snapshot.status === 'error') {
      res.end();
      return;
    }

    const unsubscribe = subscribeToJob(jobId, (event) => {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
      if (event.status === 'ready' || event.status === 'error') {
        unsubscribe?.();
        res.end();
      }
    });

    req.on('close', () => {
      unsubscribe?.();
    });
  });

  // Stream completed media binary to browser for IndexedDB storage
  app.get('/api/download/:jobId/file', (req, res) => {
    const { jobId } = req.params;
    const fileInfo = getCompletedJobFile(jobId);
    if (!fileInfo) {
      res.status(404).json({ error: 'Completed media file not available.' });
      return;
    }

    res.setHeader('Content-Type', fileInfo.mimeType);
    res.setHeader('Content-Length', String(fileInfo.fileSizeBytes));
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${encodeURIComponent(fileInfo.fileName)}"`
    );

    const stream = fs.createReadStream(fileInfo.filePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(500).json({ error: 'Error reading media stream.' });
      } else {
        res.end();
      }
    });
    stream.on('close', () => {
      void cleanupJob(jobId);
    });
    stream.pipe(res);
  });

  // Safe SSRF-checked thumbnail proxy
  app.get('/api/thumbnail', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    if (!rawUrl) {
      res.status(400).end();
      return;
    }

    try {
      let currentUrl = await validateMediaUrl(rawUrl);
      let upstream: Response | null = null;

      for (let hop = 0; hop < 3; hop++) {
        const resHop = await fetch(currentUrl.toString(), {
          redirect: 'manual',
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
          },
          signal: AbortSignal.timeout(10000),
        });

        if (resHop.status >= 300 && resHop.status < 400) {
          const location = resHop.headers.get('location');
          if (!location) break;
          currentUrl = await validateMediaUrl(new URL(location, currentUrl).toString());
          continue;
        }

        upstream = resHop;
        break;
      }

      if (!upstream || !upstream.ok) {
        res.status(404).end();
        return;
      }

      const contentType = upstream.headers.get('content-type') || '';
      if (!contentType.startsWith('image/')) {
        res.status(415).end();
        return;
      }

      const buf = Buffer.from(await upstream.arrayBuffer());
      if (buf.byteLength > 8 * 1024 * 1024) {
        res.status(413).end();
        return;
      }

      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(buf);
    } catch {
      res.status(404).end();
    }
  });

  // Mount Vite in dev, or serve compiled dist/ in production
  const isProd = process.env.NODE_ENV === 'production';
  const distPath = path.resolve(process.cwd(), 'dist');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distPath)) {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ReelVault studio server listening on http://0.0.0.0:${PORT}`);
    // Pre-warm yt-dlp binary quietly in background if not yet cached
    void ensureEngineReady().catch((err) => {
      console.warn('Initial engine bootstrap deferred:', err instanceof Error ? err.message : err);
    });
  });
}

void startServer();
