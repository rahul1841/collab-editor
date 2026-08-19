import type { TextPatch } from "@/lib/sync/text-operation";

export type LocalDocument = {
  id: string;
  title: string;
  content: string;
  syncedContent: string;
  serverRevision: number;
  updatedAt: number;
  dirty: boolean;
};

export type LocalSyncOperation = {
  id: string;
  documentId: string;
  clientId: string;
  baseRevision: number;
  patch: TextPatch;
  createdAt: number;
  attemptCount: number;
  nextRetryAt: number;
  // Set when the server rejected this operation for a reason that retrying
  // cannot fix. A blocked operation is never sent again; editing the document
  // replaces it with a fresh one, which is the intended way to recover.
  fatalError?: string;
};
