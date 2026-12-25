import { useCallback, useRef, useState } from 'react';
import { api, ownApiUrl } from '../api/http';

export interface UploadEntry { id: string; name: string; status: 'uploading' | 'done' | 'error'; progress: number; key?: string; previewUrl?: string; error?: string }

/** Uploads straight to storage: ask the API for a presigned URL, PUT the file from the browser, return the file key. */
export async function uploadFile(file: File, kind: string, onProgress: (pct: number) => void): Promise<string> {
  // The API asks for `purpose` and `size`. Receipts can be a photo or a PDF, so the file decides.
  const purpose = kind === 'size-chart' ? 'size_chart' : kind === 'receipt' ? (file.type === 'application/pdf' ? 'pdf' : 'image') : kind;
  const { uploadUrl, key } = await api.post<{ uploadUrl: string; key: string }>('/uploads/presign', { purpose, filename: file.name, contentType: file.type || 'application/octet-stream', size: file.size });
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', ownApiUrl(uploadUrl));
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? (onProgress(100), resolve()) : reject(new Error(`Upload failed (${xhr.status})`)));
    xhr.onerror = () => reject(new Error('Upload failed. Check your connection.'));
    xhr.send(file);
  });
  return key;
}

interface Media { imageKeys: string[]; colorKeys?: Record<string, string[]>; videoKey: string | null; sizeChartKey: string | null }

/** Product photo rules, shown on the upload card and checked before anything is sent. The server refuses a product photo over 1 MB too. */
export const PHOTO_RULES = { maxPerSet: 7, maxBytes: 1024 * 1024, types: ['image/jpeg', 'image/png', 'image/webp'], card: '3:4 portrait, 900 × 1200 px' } as const;
/** The size chart: one per product (its parent code, every colour), shown behind "Size chart" on the website. */
export const SIZE_CHART_RULES = { maxBytes: 1024 * 1024, types: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'], sizing: 'at least 1000 px wide, portrait or landscape' } as const;
const chartProblem = (f: File) => (!(SIZE_CHART_RULES.types as readonly string[]).includes(f.type) ? `${f.name}: use a JPG, PNG, WebP or PDF file` : f.size > SIZE_CHART_RULES.maxBytes ? `${f.name} is ${(f.size / 1048576).toFixed(1)} MB. The size chart must be 1 MB or less.` : null);
const photoProblem = (f: File) => (!(PHOTO_RULES.types as readonly string[]).includes(f.type) ? `${f.name}: use a JPG, PNG or WebP photo` : f.size > PHOTO_RULES.maxBytes ? `${f.name} is ${(f.size / 1048576).toFixed(1)} MB. Each photo must be 1 MB or less.` : null);

/** Image, video and size chart uploads with progress, retry and image reordering. */
export function useMediaUploads(initial: Media) {
  const [imageKeys, setImageKeys] = useState<string[]>(initial.imageKeys);
  const [colorKeys, setColorKeys] = useState<Record<string, string[]>>(initial.colorKeys ?? {});
  const [videoKey, setVideoKey] = useState<string | null>(initial.videoKey);
  const [sizeChartKey, setSizeChartKey] = useState<string | null>(initial.sizeChartKey);
  const [entries, setEntries] = useState<UploadEntry[]>([]);
  const previews = useRef<Record<string, string>>({});
  const files = useRef<Record<string, { file: File; kind: string; color?: string }>>({});

  const patch = (id: string, p: Partial<UploadEntry>) => setEntries((s) => s.map((e) => (e.id === id ? { ...e, ...p } : e)));
  const run = useCallback(async (id: string, file: File, kind: string, color?: string) => {
    patch(id, { status: 'uploading', progress: 0, error: undefined });
    try {
      // Product photos (main and per colour) use the 1 MB product photo upload.
      const key = await uploadFile(file, kind === 'image' || kind === 'color-image' ? 'product_image' : kind, (progress) => patch(id, { progress }));
      if (kind === 'image') { previews.current[key] = URL.createObjectURL(file); setImageKeys((k) => [...k, key]); }
      if (kind === 'color-image' && color) { previews.current[key] = URL.createObjectURL(file); setColorKeys((m) => ({ ...m, [color]: [...(m[color] ?? []), key] })); }
      if (kind === 'video') setVideoKey(key);
      if (kind === 'size-chart') { if (file.type.startsWith('image/')) previews.current[key] = URL.createObjectURL(file); setSizeChartKey(key); }
      patch(id, { status: 'done', progress: 100, key });
    } catch (e) {
      patch(id, { status: 'error', error: (e as Error).message });
    }
  }, []);

  const fail = (name: string, error: string) => setEntries((s) => [...s, { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, name, status: 'error', progress: 0, error }]);
  const start = (file: File, kind: string, color?: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    files.current[id] = { file, kind, color };
    setEntries((s) => [...s, { id, name: color ? `${color}: ${file.name}` : file.name, status: 'uploading', progress: 0, previewUrl: file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined }]);
    void run(id, file, kind, color);
  };
  /** Photos are checked first: type, 1 MB each, and at most 7 in the set. Files past the limit are not uploaded and say why. */
  const addPhotos = (list: FileList | File[], have: number, kind: 'image' | 'color-image', color?: string) => {
    let room = PHOTO_RULES.maxPerSet - have;
    for (const file of Array.from(list)) {
      const bad = photoProblem(file);
      if (bad) { fail(file.name, bad); continue; }
      if (room <= 0) { fail(file.name, `${color ? `${color} already has` : 'This product already has'} ${PHOTO_RULES.maxPerSet} photos. Remove one first.`); continue; }
      room--; start(file, kind, color);
    }
  };
  const add = (list: FileList | File[], kind: 'image' | 'video' | 'size-chart') => {
    if (kind === 'image') return addPhotos(list, imageKeys.length + entries.filter((e) => e.status === 'uploading' && files.current[e.id]?.kind === 'image').length, 'image');
    if (kind === 'size-chart') { const file = Array.from(list)[0]; if (!file) return; const bad = chartProblem(file); return bad ? fail(file.name, bad) : start(file, kind); }
    for (const file of Array.from(list)) start(file, kind);
  };
  const addColor = (list: FileList | File[], color: string) =>
    addPhotos(list, (colorKeys[color]?.length ?? 0) + entries.filter((e) => e.status === 'uploading' && files.current[e.id]?.color === color).length, 'color-image', color);
  const moveColor = (color: string, from: number, to: number) => setColorKeys((m) => {
    const k = m[color] ?? []; if (to < 0 || to >= k.length) return m;
    const n = [...k]; const [x] = n.splice(from, 1); n.splice(to, 0, x!); return { ...m, [color]: n };
  });
  const removeColorImage = (color: string, key: string) => setColorKeys((m) => { const n = (m[color] ?? []).filter((x) => x !== key); const out = { ...m }; if (n.length) out[color] = n; else delete out[color]; return out; });
  const retry = (id: string) => { const f = files.current[id]; if (f) void run(id, f.file, f.kind, f.color); };
  const dismiss = (id: string) => setEntries((s) => s.filter((e) => e.id !== id));
  const move = (from: number, to: number) => setImageKeys((k) => {
    if (to < 0 || to >= k.length) return k;
    const n = [...k]; const [m] = n.splice(from, 1); n.splice(to, 0, m!); return n;
  });
  return {
    imageKeys, colorKeys, videoKey, sizeChartKey, entries, add, addColor, moveColor, removeColorImage, retry, dismiss, move,
    removeImage: (key: string) => setImageKeys((k) => k.filter((x) => x !== key)),
    clearVideo: () => setVideoKey(null), clearSizeChart: () => setSizeChartKey(null),
    previewOf: (key: string) => previews.current[key],
    /** A photo turned away before upload (too big, wrong type, set full) has nothing to retry. */
    canRetry: (id: string) => !!files.current[id],
    busy: entries.some((e) => e.status === 'uploading'),
  };
}
