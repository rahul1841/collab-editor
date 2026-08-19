"use client";

import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ConnectionStatus } from "@/components/documents/connection-status";
import {
  loadOrSeedDocument,
  saveLocalContent,
} from "@/lib/local-db/document-store";
import { syncLocalDocument } from "@/lib/local-db/sync-engine";
import {
  createTextPatch,
  mapOffsetThroughPatch,
  mergeTextPatch,
} from "@/lib/sync/text-operation";

type DocumentEditorProps = {
  documentId: string;
  serverTitle: string;
  serverContent: string;
  serverRevision: number;
  currentUserLabel: string;
  canEdit: boolean;
};

type LocalSaveStatus = "saved" | "pending" | "saving" | "error";
type SyncStatus =
  | "synced"
  | "syncing"
  | "pending"
  | "error"
  | "conflict"
  | "blocked";

export function DocumentEditor({
  documentId,
  serverTitle,
  serverContent,
  serverRevision,
  currentUserLabel,
  canEdit,
}: DocumentEditorProps) {
  const router = useRouter();
  const [content, setContent] = useState(serverContent);
  const [ready, setReady] = useState(false);
  const [storageAvailable, setStorageAvailable] = useState(true);
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [saveStatus, setSaveStatus] = useState<LocalSaveStatus>("saved");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("pending");
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const editVersion = useRef(0);
  const saveTimer = useRef<number | null>(null);
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Editor state is a third copy of the document alongside the local database's
  // `content` and `syncedContent`. These refs make the relationship explicit so
  // sync never adopts over edits the database has not seen yet.
  //   latestContent    — what the editor is showing right now
  //   persistedContent — what the local database holds
  //   adoptedContent   — a value that came *from* the database and needs no save
  const latestContent = useRef(serverContent);
  const persistedContent = useRef(serverContent);
  const adoptedContent = useRef(serverContent);
  const syncInFlight = useRef(false);
  const scheduleSaveRef = useRef<() => void>(() => {});
  const pendingSelection = useRef<{
    start: number;
    end: number;
    scrollTop: number;
  } | null>(null);
  const serverSnapshot = useRef({
    title: serverTitle,
    content: serverContent,
    revision: serverRevision,
  });

  // Carry the caret and scroll position across content that arrives from sync.
  // Only meaningful while the textarea has focus; an unfocused caret is not
  // worth restoring and would fight the user's next click.
  const captureSelection = useCallback(
    (previousContent: string, nextContent: string) => {
      const textarea = textareaRef.current;

      if (!textarea || document.activeElement !== textarea) {
        return;
      }

      const patch = createTextPatch(previousContent, nextContent);

      if (!patch) {
        return;
      }

      pendingSelection.current = {
        start: mapOffsetThroughPatch(textarea.selectionStart, patch),
        end: mapOffsetThroughPatch(textarea.selectionEnd, patch),
        scrollTop: textarea.scrollTop,
      };
    },
    [],
  );

  useLayoutEffect(() => {
    const selection = pendingSelection.current;

    if (!selection) {
      return;
    }

    pendingSelection.current = null;

    const textarea = textareaRef.current;

    if (!textarea) {
      return;
    }

    textarea.setSelectionRange(selection.start, selection.end);
    textarea.scrollTop = selection.scrollTop;
  }, [content]);

  const writeLocal = useCallback(
    async (value: string, version: number) => {
      if (version === editVersion.current) {
        setSaveStatus("saving");
      }

      const save = saveQueue.current.then(() =>
        saveLocalContent(documentId, value),
      );
      saveQueue.current = save.catch(() => undefined);

      try {
        await save;
        persistedContent.current = value;

        if (version === editVersion.current) {
          setLastSavedAt(Date.now());
          setSaveStatus("saved");
          setSaveError(null);
        }

        return true;
      } catch (error) {
        if (version === editVersion.current) {
          setSaveStatus("error");
          setSaveError(error instanceof Error ? error.message : null);
        }

        return false;
      }
    },
    [documentId],
  );

  // Keystrokes still sitting in the debounce must reach the local database
  // before a sync goes out: reconciliation uses the stored document as its
  // merge base, so anything unflushed would be silently overwritten.
  const flushPendingSave = useCallback(async () => {
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }

    if (latestContent.current === persistedContent.current) {
      return;
    }

    await writeLocal(latestContent.current, editVersion.current);
  }, [writeLocal]);

  const runSync = useCallback(async () => {
    // Hold the debounce for the whole run. A local save landing mid-request
    // would be merged into the response by the sync engine and merged again by
    // the rebase below, applying the same edit twice.
    syncInFlight.current = true;

    try {
      await flushPendingSave();

      const baseContent = persistedContent.current;

      setSyncStatus(navigator.onLine ? "syncing" : "pending");

      const result = await syncLocalDocument(documentId);

      if (result.unavailable) {
        router.replace("/dashboard");
        return;
      }

      const syncedDocument = result.document;
      let conflicted = result.conflicted;

      if (syncedDocument) {
        persistedContent.current = syncedDocument.content;

        if (latestContent.current === baseContent) {
          // Nothing was typed while the request was in flight, so the local
          // database is authoritative and the editor can adopt it directly.
          if (syncedDocument.content !== latestContent.current) {
            captureSelection(latestContent.current, syncedDocument.content);
            adoptedContent.current = syncedDocument.content;
            latestContent.current = syncedDocument.content;
            setContent(syncedDocument.content);
          }
        } else {
          // Keystrokes landed during the request and exist only in editor
          // state. Rebase them onto the synced content rather than dropping
          // either side: adopting would revert them, and skipping would leave
          // the editor forked, so the next save would diff post-merge content
          // against that fork and queue a deletion of the remote edit.
          const localPatch = createTextPatch(
            baseContent,
            latestContent.current,
          );

          if (localPatch) {
            const rebased = mergeTextPatch(
              baseContent,
              localPatch,
              syncedDocument.content,
            );
            conflicted = conflicted || rebased.conflicted;

            if (rebased.content !== latestContent.current) {
              captureSelection(latestContent.current, rebased.content);
              latestContent.current = rebased.content;
              setContent(rebased.content);
            }
          }
        }
      }

      // A fatal result means retrying cannot help, so stop implying one.
      if (result.fatal) {
        setSyncStatus("blocked");
        setSyncMessage(result.message);
      } else {
        setSyncStatus(conflicted ? "conflict" : result.state);
        setSyncMessage(result.state === "error" ? result.message : null);
      }
    } finally {
      syncInFlight.current = false;
    }

    // A rebase leaves the editor ahead of the database, and any keystroke held
    // back during the run still needs persisting.
    if (latestContent.current !== persistedContent.current) {
      scheduleSaveRef.current();
    }
  }, [documentId, router, flushPendingSave, captureSelection]);

  const persistLocally = useCallback(
    async (value: string, version: number) => {
      const saved = await writeLocal(value, version);

      if (saved) {
        runSync().catch(() => setSyncStatus("error"));
      }
    },
    [writeLocal, runSync],
  );

  const scheduleSave = useCallback(() => {
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current);
    }

    const version = editVersion.current;
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = null;
      persistLocally(latestContent.current, version);
    }, 400);
  }, [persistLocally]);

  useEffect(() => {
    scheduleSaveRef.current = scheduleSave;
  }, [scheduleSave]);

  useEffect(() => {
    serverSnapshot.current = {
      title: serverTitle,
      content: serverContent,
      revision: serverRevision,
    };
  }, [serverTitle, serverContent, serverRevision]);

  // Seeded once per document. Keying this on the server props would re-run it
  // on every router.refresh() from the member and restore actions, discarding
  // whatever the user was typing at the time.
  useEffect(() => {
    let cancelled = false;

    loadOrSeedDocument(documentId, serverSnapshot.current)
      .then((localDocument) => {
        if (cancelled) {
          return;
        }

        latestContent.current = localDocument.content;
        persistedContent.current = localDocument.content;
        adoptedContent.current = localDocument.content;
        setContent(localDocument.content);
        setLastSavedAt(localDocument.dirty ? localDocument.updatedAt : null);
        setSaveStatus("saved");
        setSyncStatus(localDocument.dirty ? "pending" : "synced");
        setReady(true);
      })
      .catch(() => {
        if (cancelled) {
          return;
        }

        // Private browsing, an evicted database, a denied quota, or a failed
        // upgrade. Every save and every sync reads the local database first, so
        // there is no path to persist anything — presenting a writable editor
        // here is how a session's work disappears.
        setStorageAvailable(false);
        setSaveStatus("error");
        setReady(true);
      });

    return () => {
      cancelled = true;
    };
  }, [documentId]);

  useEffect(() => {
    if (!ready || !storageAvailable) {
      return;
    }

    const sync = () => {
      runSync().catch(() => setSyncStatus("error"));
    };

    sync();
    const interval = window.setInterval(sync, 5_000);
    window.addEventListener("online", sync);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener("online", sync);
    };
  }, [ready, storageAvailable, runSync]);

  useEffect(() => {
    if (!ready || !canEdit || !storageAvailable) {
      return;
    }

    // Compare values rather than tracking a "skip" flag: a flag set inside a
    // state updater can be consumed by the wrong render and strand an edit.
    if (adoptedContent.current === content) {
      return;
    }

    if (syncInFlight.current) {
      // runSync schedules the save itself once it settles.
      return;
    }

    scheduleSave();

    return () => {
      if (saveTimer.current !== null) {
        window.clearTimeout(saveTimer.current);
        saveTimer.current = null;
      }
    };
  }, [content, ready, canEdit, storageAvailable, scheduleSave]);

  useEffect(() => {
    if (!ready || !canEdit || !storageAvailable) {
      return;
    }

    const handleSaveShortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();

        if (saveTimer.current !== null) {
          window.clearTimeout(saveTimer.current);
          saveTimer.current = null;
        }

        persistLocally(latestContent.current, editVersion.current);
      }
    };

    window.addEventListener("keydown", handleSaveShortcut);
    return () => window.removeEventListener("keydown", handleSaveShortcut);
  }, [ready, canEdit, storageAvailable, persistLocally]);

  // beforeunload only warns; it cannot save. Flush on tab close and on client
  // navigation, both of which can happen inside the 400 ms debounce window.
  useEffect(() => {
    if (!ready || !canEdit || !storageAvailable) {
      return;
    }

    const flushToLocalDb = () => {
      if (latestContent.current === persistedContent.current) {
        return;
      }

      // Fire-and-forget: an unmount cleanup cannot await, and Dexie writes
      // outlive the component.
      void saveLocalContent(documentId, latestContent.current).catch(
        () => undefined,
      );
    };

    window.addEventListener("pagehide", flushToLocalDb);

    return () => {
      window.removeEventListener("pagehide", flushToLocalDb);
      flushToLocalDb();
    };
  }, [documentId, ready, canEdit, storageAvailable]);

  useEffect(() => {
    if (!["pending", "saving", "error"].includes(saveStatus)) {
      return;
    }

    const warnAboutUnsavedChanges = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };

    window.addEventListener("beforeunload", warnAboutUnsavedChanges);
    return () =>
      window.removeEventListener("beforeunload", warnAboutUnsavedChanges);
  }, [saveStatus]);

  const saveNow = () => {
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }

    persistLocally(latestContent.current, editVersion.current);
  };

  const insertAuthorPrefix = () => {
    const prefix = `${currentUserLabel}: `;
    const needsNewLine = content.length > 0 && !content.endsWith("\n");
    const nextContent = `${content}${needsNewLine ? "\n" : ""}${prefix}`;

    editVersion.current += 1;
    latestContent.current = nextContent;
    setContent(nextContent);
    setSaveStatus("pending");
  };

  const saveStatusText =
    saveStatus === "error" && saveError
      ? saveError
      : {
          saved: lastSavedAt
            ? `Saved locally${lastSavedAt ? ` · ${new Date(lastSavedAt).toLocaleTimeString()}` : ""}`
            : "Loaded from local storage",
          pending: "Unsaved changes",
          saving: "Saving locally...",
          error: "Local save failed — keep this tab open",
        }[saveStatus];

  const syncStatusText =
    syncStatus === "blocked"
      ? (syncMessage ?? "This change was rejected and will not be retried")
      : {
          synced: "All changes synced",
          syncing: "Syncing...",
          pending: "Waiting to sync",
          error: "Sync failed — retrying",
          conflict: "Conflict merged — review the document",
          blocked: "",
        }[syncStatus];

  if (!ready) {
    return (
      <p className="mt-4 text-sm text-zinc-500">Loading from local storage...</p>
    );
  }

  if (!storageAvailable) {
    return (
      <div className="mt-4 space-y-3">
        <div
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-800"
        >
          <p className="font-medium">
            Local storage is unavailable, so editing is turned off.
          </p>
          <p className="mt-1 text-red-700">
            This browser blocked the offline database, which every save and sync
            depends on. Nothing you type here could be stored or sent. Private
            browsing and a full disk are the usual causes — try a normal window
            or free up space, then reload.
          </p>
        </div>
        <pre className="min-h-40 whitespace-pre-wrap rounded-md border border-zinc-200 bg-zinc-50 p-4 text-sm text-zinc-800">
          {content || "Empty document"}
        </pre>
      </div>
    );
  }

  if (!canEdit) {
    return (
      <div className="mt-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <ConnectionStatus />
          <p
            role="status"
            aria-live="polite"
            className="text-xs text-zinc-500"
          >
            {syncStatusText}
          </p>
        </div>
        <pre className="min-h-40 whitespace-pre-wrap rounded-md border border-zinc-200 bg-zinc-50 p-4 text-sm text-zinc-800">
          {content || "Empty document"}
        </pre>
      </div>
    );
  }

  return (
    <div className="mt-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <ConnectionStatus />
          <p
            id="sync-status"
            role="status"
            aria-live="polite"
            className={
              syncStatus === "blocked"
                ? "text-xs text-red-700"
                : syncStatus === "error" || syncStatus === "conflict"
                  ? "text-xs text-amber-700"
                  : "text-xs text-zinc-500"
            }
          >
            {syncStatusText}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <p
            id="local-save-status"
            role="status"
            aria-live="polite"
            className={
              saveStatus === "error"
                ? "text-xs text-red-700"
                : saveStatus === "pending"
                  ? "text-xs text-amber-700"
                  : "text-xs text-zinc-500"
            }
          >
            {saveStatusText}
          </p>
          <button
            type="button"
            onClick={saveNow}
            disabled={saveStatus === "saving"}
            aria-keyshortcuts="Control+S Meta+S"
            className="rounded-md border border-zinc-200 px-2 py-1 text-xs text-zinc-600 hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Save now
          </button>
          <button
            type="button"
            onClick={insertAuthorPrefix}
            className="rounded-md border border-zinc-200 px-2 py-1 text-xs text-zinc-600 hover:bg-zinc-50"
          >
            Add my name
          </button>
        </div>
      </div>

      <textarea
        ref={textareaRef}
        value={content}
        onChange={(event) => {
          editVersion.current += 1;
          latestContent.current = event.target.value;
          setContent(event.target.value);
          setSaveStatus("pending");
        }}
        rows={16}
        placeholder={`Start typing, or click "Add my name" to write as ${currentUserLabel}...`}
        aria-describedby="local-save-status sync-status"
        className="w-full resize-y rounded-md border border-zinc-300 bg-white px-3 py-3 text-sm text-zinc-900 placeholder:text-zinc-400 outline-none focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/20"
      />
      <p className="text-xs text-zinc-400">
        Press Ctrl/Cmd + S to save immediately. Use “Add my name” for
        chat-style notes like “{currentUserLabel}: hello”.
      </p>
    </div>
  );
}
