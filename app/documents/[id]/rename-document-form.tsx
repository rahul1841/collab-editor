"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { renameDocumentAction, type RenameDocumentState } from "./actions";

type RenameDocumentFormProps = {
  documentId: string;
  title: string;
};

const initialState: RenameDocumentState = {};

export function RenameDocumentForm({
  documentId,
  title,
}: RenameDocumentFormProps) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(
    renameDocumentAction,
    initialState,
  );
  const [editing, setEditing] = useState(false);
  const [settledSuccess, setSettledSuccess] = useState(state.success);

  // Collapse back to the heading once a save reports success. Adjusting state
  // during render is React's documented alternative to an effect here; setting
  // it inside one would schedule an extra render pass on every save.
  if (state.success !== settledSuccess) {
    setSettledSuccess(state.success);

    if (state.success) {
      setEditing(false);
    }
  }

  useEffect(() => {
    if (state.success) {
      router.refresh();
    }
  }, [state.success, router]);

  if (!editing) {
    return (
      <div className="flex items-center gap-2">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">
          {title}
        </h1>
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="rounded-md border border-zinc-200 px-2 py-1 text-xs text-zinc-600 hover:bg-zinc-50"
        >
          Rename
        </button>
      </div>
    );
  }

  return (
    <form action={formAction} className="space-y-2">
      <input type="hidden" name="documentId" value={documentId} />
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="document-title" className="sr-only">
          Document title
        </label>
        <input
          id="document-title"
          name="title"
          type="text"
          defaultValue={title}
          maxLength={120}
          required
          autoFocus
          disabled={pending}
          className="rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-lg font-semibold text-zinc-900 outline-none focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/20 disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={pending}
          className="rounded-md border border-zinc-300 px-2 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {pending ? "Saving..." : "Save"}
        </button>
        <button
          type="button"
          onClick={() => setEditing(false)}
          disabled={pending}
          className="rounded-md px-2 py-1 text-xs text-zinc-500 hover:text-zinc-900 disabled:opacity-60"
        >
          Cancel
        </button>
      </div>

      {state.error ? <p className="text-xs text-red-600">{state.error}</p> : null}
    </form>
  );
}
