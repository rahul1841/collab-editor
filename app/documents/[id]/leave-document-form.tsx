"use client";

import { useActionState } from "react";
import { leaveDocumentAction, type LeaveDocumentState } from "./actions";

type LeaveDocumentFormProps = {
  documentId: string;
};

const initialState: LeaveDocumentState = {};

export function LeaveDocumentForm({ documentId }: LeaveDocumentFormProps) {
  const [state, formAction, pending] = useActionState(
    leaveDocumentAction,
    initialState,
  );

  return (
    <form action={formAction} className="space-y-2">
      <input type="hidden" name="documentId" value={documentId} />
      <button
        type="submit"
        disabled={pending}
        onClick={(event) => {
          if (
            !window.confirm(
              "Leave this document? You will lose access until someone invites you again.",
            )
          ) {
            event.preventDefault();
          }
        }}
        className="rounded-md border border-red-200 px-3 py-1.5 text-sm text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {pending ? "Leaving..." : "Leave document"}
      </button>
      {state.error ? <p className="text-xs text-red-600">{state.error}</p> : null}
    </form>
  );
}
