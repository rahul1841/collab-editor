import Link from "next/link";
import { requireUser } from "@/lib/auth/require-user";
import { formatRole } from "@/lib/documents/permissions";
import {
  DOCUMENTS_PAGE_SIZE,
  getDocumentsForUser,
} from "@/lib/documents/queries";
import { CreateDocumentForm } from "./create-document-form";
import { DocumentSearch } from "./document-search";

type DashboardPageProps = {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
};

export default async function DashboardPage({
  searchParams,
}: DashboardPageProps) {
  const user = await requireUser();
  const { q, page } = await searchParams;
  const {
    documents,
    total,
    page: currentPage,
    pageCount,
    query,
  } = await getDocumentsForUser(user.id, { q, page });

  const rangeStart = (currentPage - 1) * DOCUMENTS_PAGE_SIZE + 1;
  const rangeEnd = rangeStart + documents.length - 1;

  const pageHref = (targetPage: number) => {
    const params = new URLSearchParams();
    if (query) {
      params.set("q", query);
    }
    if (targetPage > 1) {
      params.set("page", String(targetPage));
    }
    const search = params.toString();
    return search ? `/dashboard?${search}` : "/dashboard";
  };

  const pageLinkClass =
    "rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 shadow-sm transition hover:border-zinc-300 hover:text-zinc-950";
  const pageLinkDisabledClass =
    "rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs font-medium text-zinc-400";

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 py-10 sm:px-6">
      <div className="rounded-3xl border border-white/70 bg-[linear-gradient(135deg,#18181b,#3f3f46)] p-6 text-white shadow-xl shadow-zinc-950/10 sm:p-8">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="text-sm font-medium text-zinc-300">Workspace</p>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">
              Welcome back, {user.name ?? user.email}.
            </h1>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-300">
              Create documents, collaborate with your team, and keep writing
              through spotty connections.
            </p>
          </div>
          <div className="rounded-2xl bg-white/10 px-4 py-3 text-sm text-zinc-200 ring-1 ring-white/15">
            {total} {query ? "matching " : ""}
            {total === 1 ? "document" : "documents"}
          </div>
        </div>
      </div>

      <div className="mt-6">
        <CreateDocumentForm />
      </div>

      <section className="mt-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-zinc-950">
              Your documents
            </h2>
            <p className="mt-1 text-sm text-zinc-500">
              {query ? `Titles matching “${query}”` : "Sorted by recent activity"}
            </p>
          </div>
          <DocumentSearch query={query} />
        </div>

        {documents.length === 0 ? (
          <div className="mt-4 rounded-3xl border border-dashed border-zinc-300 bg-white p-10 text-center shadow-sm">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-zinc-100 text-zinc-500">
              ✦
            </div>
            {query ? (
              <>
                <h3 className="mt-4 font-medium text-zinc-950">
                  No documents match “{query}”
                </h3>
                <p className="mt-2 text-sm text-zinc-600">
                  Try a shorter title, or clear the search to see everything you
                  have access to.
                </p>
                <Link
                  href="/dashboard"
                  className="mt-5 inline-block rounded-xl bg-zinc-950 px-5 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-zinc-800"
                >
                  Clear search
                </Link>
              </>
            ) : (
              <>
                <h3 className="mt-4 font-medium text-zinc-950">
                  No documents yet
                </h3>
                <p className="mt-2 text-sm text-zinc-600">
                  Create your first shared document to start testing
                  collaboration.
                </p>
              </>
            )}
          </div>
        ) : (
          <>
            <ul className="mt-4 grid gap-4 md:grid-cols-2">
              {documents.map((document) => (
                <li key={document.id}>
                  <Link
                    href={`/documents/${document.id}`}
                    className="group block rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:border-zinc-300 hover:shadow-md"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <p className="font-medium text-zinc-950 group-hover:text-zinc-700">
                          {document.title}
                        </p>
                        <p className="mt-2 text-xs text-zinc-500">
                          Updated {document.updatedAt.toLocaleDateString()}
                        </p>
                      </div>
                      <span className="rounded-full bg-zinc-100 px-2.5 py-1 text-xs font-medium text-zinc-700">
                        {formatRole(document.role)}
                      </span>
                    </div>
                    <p className="mt-5 text-sm text-zinc-500">
                      Open document →
                    </p>
                  </Link>
                </li>
              ))}
            </ul>

            {/* The nav landmark wraps only the page links, so an account with
                a single page does not get a navigation landmark holding
                nothing but a count. */}
            <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-zinc-500">
                Showing {rangeStart}-{rangeEnd} of {total}
              </p>
              {pageCount > 1 ? (
                <nav
                  aria-label="Document pages"
                  className="flex items-center gap-2"
                >
                  {currentPage > 1 ? (
                    <Link
                      href={pageHref(currentPage - 1)}
                      className={pageLinkClass}
                    >
                      ← Previous
                    </Link>
                  ) : (
                    <span className={pageLinkDisabledClass}>← Previous</span>
                  )}
                  <span className="text-xs text-zinc-500">
                    Page {currentPage} of {pageCount}
                  </span>
                  {currentPage < pageCount ? (
                    <Link
                      href={pageHref(currentPage + 1)}
                      className={pageLinkClass}
                    >
                      Next →
                    </Link>
                  ) : (
                    <span className={pageLinkDisabledClass}>Next →</span>
                  )}
                </nav>
              ) : null}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
