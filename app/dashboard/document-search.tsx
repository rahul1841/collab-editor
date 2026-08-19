import Form from "next/form";
import Link from "next/link";

type DocumentSearchProps = {
  query: string;
};

export function DocumentSearch({ query }: DocumentSearchProps) {
  return (
    <Form
      action="/dashboard"
      className="flex w-full items-center gap-2 sm:w-auto"
    >
      <label htmlFor="q" className="sr-only">
        Search documents by title
      </label>
      {/*
        Submitting drops every field the form does not own, so a new search
        always lands back on page one. The key remounts the uncontrolled input
        when the URL changes, otherwise "Clear" would empty the query string
        while the stale text stayed on screen.
      */}
      <input
        key={query}
        id="q"
        name="q"
        type="search"
        defaultValue={query}
        placeholder="Search titles..."
        className="w-full rounded-xl border border-zinc-300 bg-white px-4 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 outline-none transition focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 sm:w-64"
      />
      <button
        type="submit"
        className="rounded-xl border border-zinc-300 bg-white px-4 py-2 text-sm font-medium text-zinc-700 shadow-sm transition hover:border-zinc-400 hover:text-zinc-950 sm:shrink-0"
      >
        Search
      </button>
      {query ? (
        <Link
          href="/dashboard"
          className="px-1 text-sm text-zinc-500 transition hover:text-zinc-900 sm:shrink-0"
        >
          Clear
        </Link>
      ) : null}
    </Form>
  );
}
