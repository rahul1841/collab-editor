import "fake-indexeddb/auto";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { getLocalDb } from "./database";
import { loadOrSeedDocument, saveLocalContent } from "./document-store";
import { syncLocalDocument } from "./sync-engine";
import type { PendingSyncOperation, SyncResponse } from "@/lib/sync/protocol";
import { MAX_DOCUMENT_LENGTH } from "@/lib/validations/sync";

const documentId = "document-1";

describe("syncLocalDocument", () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal("window", {
      localStorage: createMemoryStorage(),
    });

    const db = getLocalDb();
    await db?.documents.clear();
    await db?.operations.clear();
  });

  it("pushes a queued local edit and marks the document clean after acknowledgement", async () => {
    await loadOrSeedDocument(documentId, {
      title: "Planning Notes",
      content: "Hello",
      revision: 0,
    });
    await saveLocalContent(documentId, "Hello world");

    const db = getLocalDb();
    const queuedOperation = await db?.operations
      .where("documentId")
      .equals(documentId)
      .first();

    expect(queuedOperation).toBeDefined();

    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as {
        knownRevision: number;
        operations: PendingSyncOperation[];
      };

      expect(request.knownRevision).toBe(0);
      expect(request.operations).toHaveLength(1);

      return jsonResponse({
        document: {
          content: "Hello world",
          revision: 1,
        },
        operations: [
          {
            ...request.operations[0].patch,
            id: request.operations[0].id,
            clientId: request.operations[0].clientId,
            revision: 1,
            conflicted: false,
            createdAt: new Date().toISOString(),
          },
        ],
        acknowledgedOperationIds: [request.operations[0].id],
        hasMore: false,
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await syncLocalDocument(documentId);
    const document = await db?.documents.get(documentId);
    const remainingOperation = await db?.operations
      .where("documentId")
      .equals(documentId)
      .first();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.state).toBe("synced");
    expect(document?.content).toBe("Hello world");
    expect(document?.syncedContent).toBe("Hello world");
    expect(document?.serverRevision).toBe(1);
    expect(document?.dirty).toBe(false);
    expect(remainingOperation).toBeUndefined();
  });

  it("records retry metadata when a push request fails", async () => {
    await loadOrSeedDocument(documentId, {
      title: "Planning Notes",
      content: "Draft",
      revision: 0,
    });
    await saveLocalContent(documentId, "Draft with local edits");

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({}, 500)));

    const result = await syncLocalDocument(documentId);
    const db = getLocalDb();
    const operation = await db?.operations
      .where("documentId")
      .equals(documentId)
      .first();

    expect(result.state).toBe("error");
    expect(operation?.attemptCount).toBe(1);
    expect(operation?.nextRetryAt).toBeGreaterThan(Date.now());
  });

  it("reports when the document is no longer available", async () => {
    await loadOrSeedDocument(documentId, {
      title: "Planning Notes",
      content: "Draft",
      revision: 0,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ error: "Document not found" }, 404)),
    );

    const result = await syncLocalDocument(documentId);

    expect(result.state).toBe("error");
    expect(result.unavailable).toBe(true);
  });

  it("keeps backoff metadata when a later pull-only sync succeeds", async () => {
    await loadOrSeedDocument(documentId, {
      title: "Planning Notes",
      content: "Draft",
      revision: 0,
    });
    await saveLocalContent(documentId, "Draft with local edits");

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({}, 500)));
    await syncLocalDocument(documentId);

    const db = getLocalDb();
    const backedOff = await db?.operations
      .where("documentId")
      .equals(documentId)
      .first();

    expect(backedOff?.attemptCount).toBe(1);
    expect(backedOff?.nextRetryAt).toBeGreaterThan(Date.now());

    // The operation is now backing off, so the next run sends a pull-only
    // request. Reconciling that response must not look like a fresh start:
    // resetting the metadata here is what kept attemptCount pinned near zero
    // and turned a failing document into a permanent five-second retry loop.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          document: { content: "Draft", revision: 0 },
          operations: [],
          acknowledgedOperationIds: [],
          hasMore: false,
        }),
      ),
    );

    await syncLocalDocument(documentId);

    const stillBackedOff = await db?.operations
      .where("documentId")
      .equals(documentId)
      .first();

    expect(stillBackedOff?.attemptCount).toBe(1);
    expect(stillBackedOff?.nextRetryAt).toBe(backedOff?.nextRetryAt);
  });

  it("stops retrying an operation the server rejected outright", async () => {
    await loadOrSeedDocument(documentId, {
      title: "Planning Notes",
      content: "Draft",
      revision: 0,
    });
    await saveLocalContent(documentId, "Draft with local edits");

    const reject = vi.fn(async () =>
      jsonResponse({ error: "Viewers cannot submit document changes" }, 403),
    );
    vi.stubGlobal("fetch", reject);

    const result = await syncLocalDocument(documentId);

    expect(result.fatal).toBe(true);
    expect(result.message).toBe("Viewers cannot submit document changes");
    expect(reject).toHaveBeenCalledTimes(1);

    const db = getLocalDb();
    const blocked = await db?.operations
      .where("documentId")
      .equals(documentId)
      .first();

    expect(blocked?.fatalError).toBe("Viewers cannot submit document changes");

    // A blocked operation must never be pushed again, however long we wait.
    let pushedOperations: PendingSyncOperation[] | null = null;
    const afterBlock = vi.fn(async (_url: string, init?: RequestInit) => {
      pushedOperations = (
        JSON.parse(String(init?.body)) as {
          operations: PendingSyncOperation[];
        }
      ).operations;

      return jsonResponse({
        document: { content: "Draft", revision: 0 },
        operations: [],
        acknowledgedOperationIds: [],
        hasMore: false,
      });
    });
    vi.stubGlobal("fetch", afterBlock);

    const followUp = await syncLocalDocument(documentId);

    expect(pushedOperations).toHaveLength(0);
    expect(followUp.fatal).toBe(true);

    const stillBlocked = await db?.operations
      .where("documentId")
      .equals(documentId)
      .first();

    expect(stillBlocked?.fatalError).toBe(
      "Viewers cannot submit document changes",
    );
  });

  it("clears a block when the document is edited again", async () => {
    await loadOrSeedDocument(documentId, {
      title: "Planning Notes",
      content: "Draft",
      revision: 0,
    });
    await saveLocalContent(documentId, "Draft with local edits");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ error: "Rejected" }, 409)),
    );
    await syncLocalDocument(documentId);

    const db = getLocalDb();
    const blocked = await db?.operations
      .where("documentId")
      .equals(documentId)
      .first();

    expect(blocked?.fatalError).toBe("Rejected");

    await saveLocalContent(documentId, "Draft with different local edits");

    const reissued = await db?.operations
      .where("documentId")
      .equals(documentId)
      .first();

    expect(reissued?.fatalError).toBeUndefined();
    expect(reissued?.attemptCount).toBe(0);
  });

  it("rejects a local save that exceeds the document size limit", async () => {
    await loadOrSeedDocument(documentId, {
      title: "Planning Notes",
      content: "Draft",
      revision: 0,
    });

    await expect(
      saveLocalContent(documentId, "x".repeat(MAX_DOCUMENT_LENGTH + 1)),
    ).rejects.toThrow("character limit");

    const db = getLocalDb();
    const operation = await db?.operations
      .where("documentId")
      .equals(documentId)
      .first();

    expect(operation).toBeUndefined();
  });

  it("rebases an edit made while the previous sync request is in flight", async () => {
    await loadOrSeedDocument(documentId, {
      title: "Planning Notes",
      content: "Alpha",
      revision: 0,
    });
    await saveLocalContent(documentId, "Alpha beta");

    let firstRequestSent: (() => void) | null = null;
    const firstRequestStarted = new Promise<void>((resolve) => {
      firstRequestSent = resolve;
    });
    const firstResponseReady = createDeferred<void>();
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async (_url: string, init?: RequestInit) => {
        const request = JSON.parse(String(init?.body)) as {
          operations: PendingSyncOperation[];
        };

        firstRequestSent?.();
        await firstResponseReady.promise;

        return jsonResponse({
          document: {
            content: "Alpha beta",
            revision: 1,
          },
          operations: [
            {
              ...request.operations[0].patch,
              id: request.operations[0].id,
              clientId: request.operations[0].clientId,
              revision: 1,
              conflicted: false,
              createdAt: new Date().toISOString(),
            },
          ],
          acknowledgedOperationIds: [request.operations[0].id],
          hasMore: false,
        });
      })
      .mockImplementationOnce(async (_url: string, init?: RequestInit) => {
        const request = JSON.parse(String(init?.body)) as {
          knownRevision: number;
          operations: PendingSyncOperation[];
        };

        expect(request.knownRevision).toBe(1);
        expect(request.operations).toHaveLength(1);

        return jsonResponse({
          document: {
            content: "Alpha beta gamma",
            revision: 2,
          },
          operations: [
            {
              ...request.operations[0].patch,
              id: request.operations[0].id,
              clientId: request.operations[0].clientId,
              revision: 2,
              conflicted: false,
              createdAt: new Date().toISOString(),
            },
          ],
          acknowledgedOperationIds: [request.operations[0].id],
          hasMore: false,
        });
      });
    vi.stubGlobal("fetch", fetchMock);

    const sync = syncLocalDocument(documentId);
    await firstRequestStarted;
    await saveLocalContent(documentId, "Alpha beta gamma");
    firstResponseReady.resolve();

    const result = await sync;
    const db = getLocalDb();
    const document = await db?.documents.get(documentId);
    const remainingOperation = await db?.operations
      .where("documentId")
      .equals(documentId)
      .first();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.state).toBe("synced");
    expect(document?.content).toBe("Alpha beta gamma");
    expect(document?.syncedContent).toBe("Alpha beta gamma");
    expect(document?.serverRevision).toBe(2);
    expect(document?.dirty).toBe(false);
    expect(remainingOperation).toBeUndefined();
  });
});

function jsonResponse(body: SyncResponse | object, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
    },
  });
}

function createMemoryStorage(): Storage {
  const values = new Map<string, string>();

  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => values.delete(key),
    setItem: (key, value) => values.set(key, value),
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((promiseResolve) => {
    resolve = promiseResolve;
  });

  return {
    promise,
    resolve,
  };
}
