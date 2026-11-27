import type {
  DownloadJobEvent,
  EngineStatus,
  InspectedReel,
  MediaFormat,
  VideoQuality,
} from '../types/reel';

export async function fetchEngineStatus(force = false): Promise<EngineStatus> {
  const res = await fetch(`/api/engine/status${force ? '?force=1' : ''}`);
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to check engine status.');
  }
  return data as EngineStatus;
}

export async function triggerEngineUpdate(): Promise<EngineStatus> {
  const res = await fetch('/api/engine/update', { method: 'POST' });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to update download engine.');
  }
  return data as EngineStatus;
}

export async function saveEngineCookiesApi(
  cookies: string
): Promise<{ hasCookies: boolean; cookieCount: number }> {
  const res = await fetch('/api/engine/cookies', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cookies }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to save session cookies.');
  }
  return data as { hasCookies: boolean; cookieCount: number };
}

export async function clearEngineCookiesApi(): Promise<void> {
  const res = await fetch('/api/engine/cookies', { method: 'DELETE' });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data?.error || 'Failed to clear session cookies.');
  }
}

export async function inspectUrlApi(url: string): Promise<InspectedReel> {
  const res = await fetch('/api/inspect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Unable to inspect reel URL.');
  }
  return data as InspectedReel;
}

export async function startDownloadJobApi(params: {
  url: string;
  quality: VideoQuality;
  format: MediaFormat;
  title?: string;
}): Promise<string> {
  const res = await fetch('/api/download', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!res.ok || !data?.jobId) {
    throw new Error(data?.error || 'Failed to start download job.');
  }
  return data.jobId as string;
}

export function waitForJobCompletion(
  jobId: string,
  onProgress: (event: DownloadJobEvent) => void
): Promise<DownloadJobEvent> {
  return new Promise((resolve, reject) => {
    const source = new EventSource(`/api/download/${encodeURIComponent(jobId)}/events`);

    source.onmessage = (msg) => {
      try {
        const event = JSON.parse(msg.data) as DownloadJobEvent;
        onProgress(event);
        if (event.status === 'ready') {
          source.close();
          resolve(event);
        } else if (event.status === 'error') {
          source.close();
          reject(new Error(event.errorMessage || 'Download job failed.'));
        }
      } catch {
        // Ignore malformed heartbeat
      }
    };

    source.onerror = () => {
      source.close();
      reject(new Error('Lost connection to download engine stream.'));
    };
  });
}

export async function fetchDownloadedBlob(jobId: string): Promise<{
  blob: Blob;
  mimeType: string;
}> {
  const res = await fetch(`/api/download/${encodeURIComponent(jobId)}/file`);
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(text || 'Failed to transfer downloaded video to local gallery.');
  }
  const mimeType = res.headers.get('content-type') || 'video/mp4';
  const blob = await res.blob();
  return { blob, mimeType };
}

export async function fetchThumbnailBlob(thumbnailUrl: string | null): Promise<Blob | null> {
  if (!thumbnailUrl) return null;
  try {
    const res = await fetch(thumbnailUrl);
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.type.startsWith('image/')) return null;
    return blob;
  } catch {
    return null;
  }
}
