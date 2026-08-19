import Link from "next/link";
import type { RevisionDiff } from "@/lib/documents/versions";

type RevisionDiffProps = {
  documentId: string;
  revisionDiff: RevisionDiff;
};

export function RevisionDiffView({
  documentId,
  revisionDiff,
}: RevisionDiffProps) {
  const { diff } = revisionDiff;

  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium text-zinc-900">
            Changes in revision {revisionDiff.revision}
          </h2>
          <p className="mt-1 text-xs text-zinc-500">
            Compared with revision {revisionDiff.previousRevision} ·{" "}
            {revisionDiff.createdAt.toLocaleString()} by {revisionDiff.author}
            {revisionDiff.conflicted ? " · contains conflict markers" : ""}
          </p>
        </div>

        <Link
          href={`/documents/${documentId}`}
          className="rounded-md border border-zinc-200 px-2 py-1 text-xs text-zinc-600 hover:bg-zinc-50"
        >
          Close
        </Link>
      </div>

      {diff.unchanged ? (
        <p className="mt-4 text-sm text-zinc-600">
          This revision did not change the document text.
        </p>
      ) : (
        <>
          <p className="mt-3 flex items-center gap-3 text-xs">
            <span className="font-medium text-emerald-700">
              +{diff.addedCount} added
            </span>
            <span className="font-medium text-red-700">
              −{diff.removedCount} removed
            </span>
          </p>

          <div className="mt-3 overflow-x-auto rounded-md border border-zinc-200">
            {diff.skippedBefore > 0 ? (
              <p className="border-b border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs text-zinc-500">
                {diff.skippedBefore} earlier{" "}
                {diff.skippedBefore === 1 ? "line" : "lines"} unchanged
              </p>
            ) : null}

            <table className="w-full border-collapse font-mono text-xs">
              <caption className="sr-only">
                Line by line changes in revision {revisionDiff.revision}
              </caption>
              <tbody>
                {diff.lines.map((line, index) => (
                  <tr
                    key={`${line.type}-${index}`}
                    className={
                      line.type === "added"
                        ? "bg-emerald-50"
                        : line.type === "removed"
                          ? "bg-red-50"
                          : undefined
                    }
                  >
                    <td className="w-10 select-none border-r border-zinc-200 px-2 py-0.5 text-right align-top text-zinc-400 tabular-nums">
                      {line.beforeLine ?? ""}
                    </td>
                    <td className="w-10 select-none border-r border-zinc-200 px-2 py-0.5 text-right align-top text-zinc-400 tabular-nums">
                      {line.afterLine ?? ""}
                    </td>
                    <td className="w-6 select-none px-2 py-0.5 align-top">
                      <span
                        className={
                          line.type === "added"
                            ? "text-emerald-700"
                            : line.type === "removed"
                              ? "text-red-700"
                              : "text-zinc-300"
                        }
                      >
                        {line.type === "added"
                          ? "+"
                          : line.type === "removed"
                            ? "−"
                            : " "}
                      </span>
                      <span className="sr-only">
                        {line.type === "added"
                          ? "Added line"
                          : line.type === "removed"
                            ? "Removed line"
                            : "Unchanged line"}
                      </span>
                    </td>
                    <td className="whitespace-pre-wrap break-words px-2 py-0.5 text-zinc-800">
                      {line.text === "" ? " " : line.text}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {diff.skippedAfter > 0 ? (
              <p className="border-t border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs text-zinc-500">
                {diff.skippedAfter} later{" "}
                {diff.skippedAfter === 1 ? "line" : "lines"} unchanged
              </p>
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}
