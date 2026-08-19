"use client";

import Link from "next/link";
import { useEffect } from "react";

type AppErrorProps = {
  error: Error & { digest?: string };
  unstable_retry: () => void;
};

export default function AppError({ error, unstable_retry }: AppErrorProps) {
  // error.message can carry internal detail (query text, paths), so it is logged
  // for the developer instead of rendered for the user.
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-4 py-16 sm:px-6">
      <div className="rounded-2xl border border-zinc-200 bg-white p-8 shadow-sm">
        <p className="text-sm font-medium text-zinc-500">Something went wrong</p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-zinc-900">
          We could not load this page.
        </h1>
        <p className="mt-3 text-sm leading-6 text-zinc-600">
          The failure is on our side. Anything you were writing is still saved in
          this browser and will sync once the page recovers.
        </p>

        {error.digest ? (
          <p className="mt-4 text-xs text-zinc-500">
            Reference:{" "}
            <span className="font-mono text-zinc-600">{error.digest}</span>
          </p>
        ) : null}

        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          <button
            type="button"
            onClick={() => unstable_retry()}
            className="rounded-full bg-zinc-950 px-5 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-zinc-800"
          >
            Try again
          </button>
          <Link
            href="/dashboard"
            className="inline-flex items-center justify-center rounded-full border border-zinc-200 bg-white px-5 py-2.5 text-sm font-medium text-zinc-900 shadow-sm transition hover:border-zinc-300"
          >
            Back to dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}
