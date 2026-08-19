import { getLocalDb } from "./database";
import type { LocalDocument, LocalSyncOperation } from "./types";
import type { SyncRequest } from "@/lib/sync/protocol";
import {
  createTextPatch,
  mergeTextPatch,
  type TextPatch,
} from "@/lib/sync/text-operation";
import { syncResponseSchema } from "@/lib/validations/sync";

export type LocalSyncResult = {
  document: LocalDocument | null;
  state: "synced" | "pending" | "error";
  conflicted: boolean;
  unavailable: boolean;
  // True when the queued change can never succeed as-is. Retrying is pointless,
  // so the editor stops promising a retry and shows `message` instead.
  fatal: boolean;
  message: string | null;
};

const activeSyncs = new Map<string, Promise<LocalSyncResult>>();
const MAX_PAGES_PER_RUN = 5;

// Statuses the server only returns for a request that is wrong on its own terms
// — an oversized document, a viewer submitting an edit, a reused operation id.
// Backing off and retrying these forever burns requests and leaves the user
// staring at "retrying" for a change that will never land.
const TERMINAL_SYNC_STATUSES = new Set([400, 403, 409, 413, 415, 422]);

export function syncLocalDocument(documentId: string) {
  const activeSync = activeSyncs.get(documentId);

  if (activeSync) {
    return activeSync;
  }

  const sync = performSync(documentId);
  activeSyncs.set(documentId, sync);

  return sync.finally(() => {
    if (activeSyncs.get(documentId) === sync) {
      activeSyncs.delete(documentId);
    }
  });
}

async function performSync(documentId: string): Promise<LocalSyncResult> {
  const db = getLocalDb();

  if (!db) {
    return {
      document: null,
      state: "error",
      conflicted: false,
      unavailable: false,
      fatal: false,
      message: null,
    };
  }

  if (!navigator.onLine) {
    return {
      document: (await db.documents.get(documentId)) ?? null,
      state: "pending",
      conflicted: false,
      unavailable: false,
      fatal: false,
      message: null,
    };
  }

  let conflicted = false;

  for (let page = 0; page < MAX_PAGES_PER_RUN; page += 1) {
    const document = await db.documents.get(documentId);

    if (!document) {
      return {
        document: null,
        state: "error",
        conflicted,
        unavailable: false,
        fatal: false,
        message: null,
      };
    }

    const queuedOperation = await db.operations
      .where("documentId")
      .equals(documentId)
      .first();
    const operation =
      queuedOperation &&
      !queuedOperation.fatalError &&
      queuedOperation.nextRetryAt <= Date.now()
        ? queuedOperation
        : null;
    const request: SyncRequest = {
      knownRevision: document.serverRevision,
      operations: operation ? [toPendingOperation(operation)] : [],
    };

    let response: Response;

    try {
      response = await fetch(`/api/documents/${documentId}/sync`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(request),
      });
    } catch {
      await recordFailedAttempt(documentId, operation);

      return {
        document: (await db.documents.get(documentId)) ?? null,
        state: "error",
        conflicted,
        unavailable: false,
        fatal: false,
        message: null,
      };
    }

    if (response.status === 404) {
      return {
        document: (await db.documents.get(documentId)) ?? null,
        state: "error",
        conflicted,
        unavailable: true,
        fatal: false,
        message: null,
      };
    }

    if (!response.ok) {
      const serverMessage = await readErrorMessage(response);

      if (TERMINAL_SYNC_STATUSES.has(response.status)) {
        const reason =
          serverMessage ??
          `The server rejected this change (${response.status}).`;

        await blockOperation(documentId, operation, reason);

        return {
          document: (await db.documents.get(documentId)) ?? null,
          state: "error",
          conflicted,
          unavailable: false,
          fatal: true,
          message: reason,
        };
      }

      await recordFailedAttempt(documentId, operation);

      return {
        document: (await db.documents.get(documentId)) ?? null,
        state: "error",
        conflicted,
        unavailable: false,
        fatal: false,
        message: serverMessage,
      };
    }

    let responseBody: unknown;

    try {
      responseBody = await response.json();
    } catch {
      await recordFailedAttempt(documentId, operation);

      return {
        document: (await db.documents.get(documentId)) ?? null,
        state: "error",
        conflicted,
        unavailable: false,
        fatal: false,
        message: null,
      };
    }

    const parsed = syncResponseSchema.safeParse(responseBody);

    if (!parsed.success) {
      await recordFailedAttempt(documentId, operation);

      return {
        document: (await db.documents.get(documentId)) ?? null,
        state: "error",
        conflicted,
        unavailable: false,
        fatal: false,
        message: null,
      };
    }

    conflicted ||= parsed.data.operations.some(
      (remoteOperation) => remoteOperation.conflicted,
    );

    const reconciliation = await reconcileSyncResponse({
      documentAtRequest: document,
      operationAtRequest: operation,
      response: parsed.data,
    });
    conflicted ||= reconciliation.conflicted;

    // Only loop again for work that can actually go out now. Looping on an
    // operation that is backing off or blocked just spends the page budget on
    // pull-only requests.
    const pendingOperation = reconciliation.operation;
    const readyToPush = Boolean(
      pendingOperation &&
        !pendingOperation.fatalError &&
        pendingOperation.nextRetryAt <= Date.now(),
    );
    const continueImmediately = parsed.data.hasMore || readyToPush;

    if (!continueImmediately) {
      return {
        document: reconciliation.document,
        state: reconciliation.document?.dirty ? "pending" : "synced",
        conflicted,
        unavailable: false,
        fatal: Boolean(pendingOperation?.fatalError),
        message: pendingOperation?.fatalError ?? null,
      };
    }
  }

  const document = (await db.documents.get(documentId)) ?? null;
  const remainingOperation = await db.operations
    .where("documentId")
    .equals(documentId)
    .first();

  return {
    document,
    state: document?.dirty ? "pending" : "synced",
    conflicted,
    unavailable: false,
    fatal: Boolean(remainingOperation?.fatalError),
    message: remainingOperation?.fatalError ?? null,
  };
}

async function readErrorMessage(response: Response) {
  try {
    const body: unknown = await response.json();

    if (
      body &&
      typeof body === "object" &&
      "error" in body &&
      typeof (body as { error: unknown }).error === "string"
    ) {
      return (body as { error: string }).error;
    }
  } catch {
    // A non-JSON error body is not worth surfacing; the caller falls back to a
    // generic message built from the status code.
  }

  return null;
}

async function reconcileSyncResponse({
  documentAtRequest,
  operationAtRequest,
  response,
}: {
  documentAtRequest: LocalDocument;
  operationAtRequest: LocalSyncOperation | null;
  response: ReturnType<typeof syncResponseSchema.parse>;
}) {
  const db = getLocalDb();

  if (!db) {
    return {
      document: null,
      conflicted: false,
      operation: null,
    };
  }

  return db.transaction("rw", db.documents, db.operations, async () => {
    const currentDocument = await db.documents.get(documentAtRequest.id);

    if (!currentDocument) {
      return {
        document: null,
        conflicted: false,
        operation: null,
      };
    }

    const currentOperation = await db.operations
      .where("documentId")
      .equals(documentAtRequest.id)
      .first();
    const operationWasAcknowledged = Boolean(
      operationAtRequest &&
        response.acknowledgedOperationIds.includes(operationAtRequest.id),
    );
    // Compare content rather than `updatedAt`: both writes stamp Date.now(),
    // so a local save landing in the same millisecond as the document it edits
    // is invisible to a timestamp check, and the edit is dropped from the
    // rebase and overwritten by the server content below.
    const localChangedDuringRequest =
      currentDocument.content !== documentAtRequest.content;
    let nextContent = response.document.content;
    let pendingPatch: TextPatch | null = null;
    let localConflict = false;

    if (operationAtRequest && localChangedDuringRequest) {
      const followUpPatch = createTextPatch(
        documentAtRequest.content,
        currentDocument.content,
      );

      if (followUpPatch) {
        const rebased = mergeTextPatch(
          documentAtRequest.content,
          followUpPatch,
          response.document.content,
        );
        nextContent = rebased.content;
        pendingPatch = createTextPatch(
          response.document.content,
          rebased.content,
        );
        localConflict = rebased.conflicted;
      }
    } else if (!operationWasAcknowledged && currentOperation) {
      const rebased = mergeTextPatch(
        currentDocument.syncedContent,
        currentOperation.patch,
        response.document.content,
      );
      nextContent = rebased.content;
      pendingPatch = createTextPatch(
        response.document.content,
        rebased.content,
      );
      localConflict = rebased.conflicted;
    }

    await db.operations.where("documentId").equals(documentAtRequest.id).delete();

    // The re-queued patch continues the existing operation unless the server
    // acknowledged it. Resetting the retry metadata unconditionally meant a
    // successful pull-only sync — which happens every few seconds while an
    // operation backs off — wiped the backoff and re-armed an immediate push,
    // so attemptCount could never climb and the delay cap was unreachable.
    const continuesCurrentOperation = Boolean(
      currentOperation && !operationWasAcknowledged,
    );
    let requeuedOperation: LocalSyncOperation | null = null;

    if (pendingPatch) {
      requeuedOperation = {
        id: currentOperation?.id ?? crypto.randomUUID(),
        documentId: documentAtRequest.id,
        clientId:
          currentOperation?.clientId ??
          operationAtRequest?.clientId ??
          crypto.randomUUID(),
        baseRevision: response.document.revision,
        patch: pendingPatch,
        createdAt: Date.now(),
        attemptCount: continuesCurrentOperation
          ? (currentOperation?.attemptCount ?? 0)
          : 0,
        nextRetryAt: continuesCurrentOperation
          ? (currentOperation?.nextRetryAt ?? 0)
          : 0,
        ...(continuesCurrentOperation && currentOperation?.fatalError
          ? { fatalError: currentOperation.fatalError }
          : {}),
      };

      await db.operations.put(requeuedOperation);
    }

    const updatedDocument: LocalDocument = {
      ...currentDocument,
      content: nextContent,
      syncedContent: response.document.content,
      serverRevision: response.document.revision,
      updatedAt: Date.now(),
      dirty: Boolean(pendingPatch),
    };

    await db.documents.put(updatedDocument);

    return {
      document: updatedDocument,
      conflicted: localConflict,
      operation: requeuedOperation,
    };
  });
}

async function blockOperation(
  documentId: string,
  attemptedOperation: LocalSyncOperation | null,
  reason: string,
) {
  if (!attemptedOperation) {
    return;
  }

  const db = getLocalDb();

  if (!db) {
    return;
  }

  await db.transaction("rw", db.operations, async () => {
    const currentOperation = await db.operations.get(attemptedOperation.id);

    if (!currentOperation || currentOperation.documentId !== documentId) {
      return;
    }

    await db.operations.update(currentOperation.id, { fatalError: reason });
  });
}

async function recordFailedAttempt(
  documentId: string,
  attemptedOperation: LocalSyncOperation | null,
) {
  if (!attemptedOperation) {
    return;
  }

  const db = getLocalDb();

  if (!db) {
    return;
  }

  await db.transaction("rw", db.operations, async () => {
    const currentOperation = await db.operations.get(attemptedOperation.id);

    if (!currentOperation || currentOperation.documentId !== documentId) {
      return;
    }

    const attemptCount = currentOperation.attemptCount + 1;
    const retryDelay = Math.min(30_000, 1_000 * 2 ** (attemptCount - 1));

    await db.operations.update(currentOperation.id, {
      attemptCount,
      nextRetryAt: Date.now() + retryDelay,
    });
  });
}

function toPendingOperation(operation: LocalSyncOperation) {
  return {
    id: operation.id,
    clientId: operation.clientId,
    baseRevision: operation.baseRevision,
    patch: operation.patch,
  };
}
