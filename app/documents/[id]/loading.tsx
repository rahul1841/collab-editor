export default function Loading() {
  return (
    <div
      role="status"
      aria-label="Loading document"
      className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-4 py-12 sm:px-6"
    >
      <div aria-hidden className="animate-pulse">
        <div className="h-4 w-40 rounded-full bg-zinc-200" />

        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="h-7 w-64 rounded-lg bg-zinc-200" />
            <div className="mt-3 h-4 w-32 rounded-full bg-zinc-100" />
          </div>
          <div className="h-8 w-28 rounded-md bg-zinc-100" />
        </div>

        <div className="mt-8 grid gap-6 lg:grid-cols-[2fr_1fr]">
          <div className="rounded-lg border border-zinc-200 bg-white p-6">
            <div className="h-4 w-20 rounded-full bg-zinc-200" />
            <div className="mt-3 h-3 w-3/4 rounded-full bg-zinc-100" />
            <div className="mt-4 h-64 rounded-md bg-zinc-100" />
          </div>

          <div className="space-y-6">
            {[0, 1, 2].map((index) => (
              <div
                key={index}
                className="rounded-lg border border-zinc-200 bg-white p-6"
              >
                <div className="h-4 w-24 rounded-full bg-zinc-200" />
                <div className="mt-4 space-y-3">
                  <div className="h-3 w-full rounded-full bg-zinc-100" />
                  <div className="h-3 w-2/3 rounded-full bg-zinc-100" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
