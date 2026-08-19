export default function Loading() {
  return (
    <div
      role="status"
      aria-label="Loading your documents"
      className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 py-10 sm:px-6"
    >
      <div aria-hidden className="animate-pulse">
        <div className="h-48 rounded-3xl bg-zinc-200 sm:h-52" />

        <div className="mt-6 rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
          <div className="h-4 w-44 rounded-full bg-zinc-200" />
          <div className="mt-3 flex flex-col gap-3 sm:flex-row">
            <div className="h-12 w-full rounded-xl bg-zinc-100" />
            <div className="h-12 w-full rounded-xl bg-zinc-200 sm:w-28 sm:shrink-0" />
          </div>
        </div>

        <div className="mt-8">
          <div className="flex items-center justify-between">
            <div className="h-4 w-36 rounded-full bg-zinc-200" />
            <div className="h-4 w-40 rounded-full bg-zinc-100" />
          </div>

          <div className="mt-4 grid gap-4 md:grid-cols-2">
            {[0, 1, 2, 3].map((index) => (
              <div
                key={index}
                className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm"
              >
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="h-4 w-40 rounded-full bg-zinc-200" />
                    <div className="mt-3 h-3 w-28 rounded-full bg-zinc-100" />
                  </div>
                  <div className="h-6 w-16 rounded-full bg-zinc-100" />
                </div>
                <div className="mt-5 h-3 w-32 rounded-full bg-zinc-100" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
