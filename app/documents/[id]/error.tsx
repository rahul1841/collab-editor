"use client";

import Link from "next/link";
import { useEffect } from "react";

type DocumentErrorProps = {
  error: Error & { digest?: string };
  unstable_retry: () => void;
};

export default function DocumentError({
  error,
  unstable_retry,
}: DocumentErrorProps) {
  // Keep the raw message out of the UI — it can expose query or session detail.
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-4 py-12 sm:px-6">
      <Link
        href="/dashboard"
        className="text-sm text-zinc-600 hover:text-zinc-900"
      >
        ← Back to dashboard
      </Link>

      <div className="mt-8 rounded-lg border border-zinc-200 bg-white p-6">
        <h1 className="text-lg font-semibold tracking-tight text-zinc-900">
          This document could not be opened.
        </h1>
        <p className="mt-2 text-sm leading-6 text-zinc-600">
          The document may still be loading on the server, or your access may
          have changed. Unsynced edits stay in this browser until the document
          opens again.
        </p>

        {error.digest ? (
          <p className="mt-4 text-xs text-zinc-500">
            Reference:{" "}
            <span className="font-mono text-zinc-600">{error.digest}</span>
          </p>
        ) : null}

        <button
          type="button"
          onClick={() => unstable_retry()}
          className="mt-6 rounded-md border border-zinc-300 px-3 py-1.5 text-sm text-zinc-900 transition hover:bg-zinc-50"
        >
          Try again
        </button>
      </div>
    </div>
  );
}
