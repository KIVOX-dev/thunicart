/**
 * Shown the moment a product is tapped, while its page loads on the server (about 1.5 to 3 seconds).
 * Without it the tapped card looked frozen, so shoppers thought touching the photo did nothing.
 */
export default function ProductLoading() {
  return (
    <div className="mx-auto max-w-7xl px-4 pt-3 pb-32 md:px-6 md:py-10 md:pb-10" role="status" aria-live="polite" aria-label="Loading the product">
      <div className="grid animate-pulse gap-8 md:grid-cols-[1.2fr_1fr] md:gap-12">
        <div className="aspect-[4/3] w-full rounded-lg bg-navy-50 md:aspect-[3/4]" />
        <div className="flex flex-col gap-4 rounded-2xl bg-navy-50 p-5 md:p-8">
          <div className="h-3 w-32 rounded bg-white" />
          <div className="h-8 w-4/5 rounded bg-white" />
          <div className="h-6 w-24 rounded bg-white" />
          <div className="flex gap-2">{[0, 1, 2, 3].map((n) => <div key={n} className="h-11 w-11 rounded-full bg-white" />)}</div>
          <div className="flex gap-2">{[0, 1, 2, 3, 4].map((n) => <div key={n} className="h-11 w-14 rounded-full bg-white" />)}</div>
          <div className="h-12 w-full rounded-full bg-white" />
        </div>
      </div>
      <span className="sr-only">Loading the product…</span>
    </div>
  );
}
