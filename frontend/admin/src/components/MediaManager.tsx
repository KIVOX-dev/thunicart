import { useRef } from 'react';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import { Button } from '@thunikart/ui';
import { PHOTO_RULES, SIZE_CHART_RULES, type useMediaUploads } from '../features/catalog/use-uploads';
import { KeyImage } from './KeyImage';

type Media = ReturnType<typeof useMediaUploads>;
const fileName = (key: string) => key.split('/').pop() ?? key;

/**
 * Product photos, photos per colour (up to 7 each, 1 MB each, 3:4 like the product card), one video and a size chart.
 * Photos reorder by drag or the arrow buttons. Files upload straight to storage with progress and retry.
 */
export function MediaManager({ media, colors = [] }: { media: Media; colors?: string[] }) {
  const pick = (kind: 'video' | 'size-chart', accept: string) => (
    <label className="inline-flex min-h-11 cursor-pointer items-center rounded border border-navy px-4 text-sm font-medium uppercase tracking-wider hover:bg-mist focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-teal">
      {kind === 'video' ? 'Add video' : 'Add size chart'}
      <input type="file" accept={accept} className="sr-only" aria-label={kind === 'video' ? 'Add video' : 'Add size chart'} onChange={(e) => { if (e.target.files) media.add(e.target.files, kind); e.target.value = ''; }} />
    </label>
  );
  return (
    <div className="flex flex-col gap-5">
      <PhotoSet
        title="Product photos" label="Images" note="Shown for any colour that has no photos of its own. The first photo is the main one on the product card."
        keys={media.imageKeys} media={media} onAdd={(f) => media.add(f, 'image')} onMove={media.move} onRemove={media.removeImage}
      />
      {colors.length > 0 && (
        <section aria-label="Photos by colour" className="flex flex-col gap-3">
          <div>
            <h3 className="text-xs">Photos by colour</h3>
            <p className="text-xs text-muted">When a shopper taps a colour on the website, that colour&apos;s photos are shown.</p>
          </div>
          {colors.map((c) => (
            <PhotoSet key={c} title={c} label={`Photos for ${c}`} keys={media.colorKeys[c] ?? []} media={media} onAdd={(f) => media.addColor(f, c)} onMove={(a, b) => media.moveColor(c, a, b)} onRemove={(k) => media.removeColorImage(c, k)} />
          ))}
        </section>
      )}
      <section aria-label="Video" className="flex flex-wrap items-center justify-between gap-2">
        <div><h3 className="text-xs">Video</h3><p className="text-sm text-muted">{media.videoKey ? fileName(media.videoKey) : 'No video'}</p></div>
        <span className="flex gap-2">{media.videoKey && <Button onClick={media.clearVideo}>Remove</Button>}{pick('video', 'video/*')}</span>
      </section>
      <section aria-label="Size chart" className="rounded-lg border-2 border-navy-100 p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold normal-case tracking-normal">Size chart <span className="text-xs font-normal text-muted">(one for this product, every colour)</span></h3>
          <span className="flex gap-2">{media.sizeChartKey && <Button onClick={media.clearSizeChart}>Remove</Button>}{pick('size-chart', SIZE_CHART_RULES.types.join(','))}</span>
        </div>
        <p className="mb-2 text-xs text-muted" data-testid="size-chart-rules">One image or PDF · JPG, PNG, WebP or PDF · max 1 MB · {SIZE_CHART_RULES.sizing}. Shown when a shopper taps &quot;Size chart&quot; on the product page.</p>
        {!media.sizeChartKey ? <p className="rounded border border-dashed border-line p-4 text-center text-sm text-muted">No size chart yet.</p>
          : /\.pdf$/i.test(media.sizeChartKey) ? <p className="text-sm">PDF: {fileName(media.sizeChartKey)}</p>
          : <div className="max-w-md overflow-hidden rounded border-2 border-navy-100 bg-white"><KeyImage k={media.sizeChartKey} local={media.previewOf(media.sizeChartKey)} alt={`Size chart: ${fileName(media.sizeChartKey)}`} className="!h-auto !object-contain" /></div>}
      </section>
      {media.entries.length > 0 && (
        <ul aria-label="Uploads" className="flex flex-col gap-2">
          {media.entries.map((e) => (
            <li key={e.id} className="flex items-center gap-3 rounded border-2 border-navy-100 p-2 text-sm">
              {e.previewUrl && <img src={e.previewUrl} alt="" className="h-10 w-10 rounded object-cover" />}
              <span className="min-w-0 flex-1 truncate">{e.name}</span>
              {e.status === 'uploading' && <span role="progressbar" aria-valuenow={e.progress} aria-valuemin={0} aria-valuemax={100} className="text-xs text-muted">Uploading {e.progress}%</span>}
              {e.status === 'done' && <><span className="text-xs">Uploaded</span><button type="button" onClick={() => media.dismiss(e.id)} className="min-h-11 px-2 text-xs underline">Dismiss</button></>}
              {e.status === 'error' && <><span role="alert" className="text-xs text-danger">{e.error}</span>{media.canRetry(e.id) ? <Button size="sm" onClick={() => media.retry(e.id)}>Retry</Button> : <button type="button" onClick={() => media.dismiss(e.id)} className="min-h-11 px-2 text-xs underline">Dismiss</button>}</>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One set of photos (the product's, or one colour's) with the upload rules written on the card. */
function PhotoSet({ title, label, note, keys, media, onAdd, onMove, onRemove }: {
  title: string; label: string; note?: string; keys: string[]; media: Media;
  onAdd: (f: FileList) => void; onMove: (from: number, to: number) => void; onRemove: (key: string) => void;
}) {
  const drag = useRef<number | null>(null);
  const full = keys.length >= PHOTO_RULES.maxPerSet;
  return (
    <section aria-label={label} className="rounded-lg border-2 border-navy-100 p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold normal-case tracking-normal">{title} <span className="text-xs font-normal text-muted">({keys.length} of {PHOTO_RULES.maxPerSet})</span></h3>
        <label className={`inline-flex min-h-11 items-center rounded border border-navy px-4 text-sm font-medium uppercase tracking-wider focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-teal ${full ? 'cursor-not-allowed opacity-40' : 'cursor-pointer hover:bg-mist'}`}>
          Add photos
          <input type="file" accept={PHOTO_RULES.types.join(',')} multiple disabled={full} className="sr-only" aria-label={`Add photos: ${title}`} onChange={(e) => { if (e.target.files) onAdd(e.target.files); e.target.value = ''; }} />
        </label>
      </div>
      <p className="mb-2 text-xs text-muted" data-testid="photo-rules">
        Up to {PHOTO_RULES.maxPerSet} photos · JPG, PNG or WebP · max 1 MB each · card size {PHOTO_RULES.card}.{note ? ` ${note}` : ''}
      </p>
      {keys.length === 0 ? <p className="rounded border border-dashed border-line p-4 text-center text-sm text-muted">No photos yet.</p> : (
        <ul className="grid grid-cols-3 gap-2 md:grid-cols-7">
          {keys.map((k, i) => (
            <li key={k} draggable onDragStart={() => { drag.current = i; }} onDragOver={(e) => e.preventDefault()} onDrop={() => { if (drag.current !== null) onMove(drag.current, i); drag.current = null; }} className="rounded border-2 border-navy-100 p-1">
              <div className="flex aspect-[3/4] items-center justify-center overflow-hidden rounded bg-mist">
                <KeyImage k={k} local={media.previewOf(k)} alt={`${title} photo ${i + 1}: ${fileName(k)}`} />
              </div>
              <div className="mt-1 flex items-center justify-between">
                <span className="text-xs">{i === 0 ? 'Main' : `#${i + 1}`}</span>
                <span className="flex">
                  <button type="button" aria-label={`Move ${title} photo ${i + 1} earlier`} disabled={i === 0} onClick={() => onMove(i, i - 1)} className="flex h-11 w-7 items-center justify-center disabled:opacity-30"><ArrowUp size={14} /></button>
                  <button type="button" aria-label={`Move ${title} photo ${i + 1} later`} disabled={i === keys.length - 1} onClick={() => onMove(i, i + 1)} className="flex h-11 w-7 items-center justify-center disabled:opacity-30"><ArrowDown size={14} /></button>
                  <button type="button" aria-label={`Remove ${title} photo ${i + 1}`} onClick={() => onRemove(k)} className="flex h-11 w-7 items-center justify-center text-danger"><Trash2 size={14} /></button>
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
