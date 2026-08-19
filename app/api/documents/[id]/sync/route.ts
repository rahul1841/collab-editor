import { auth } from "@/auth";
import {
  PayloadTooLargeError,
  readLimitedJson,
} from "@/lib/http/read-limited-json";
import { checkRateLimit, formatRetryAfter } from "@/lib/rate-limit";
import {
  syncRequestSchema,
  MAX_SYNC_PAYLOAD_BYTES,
} from "@/lib/validations/sync";
import { syncDocument, SyncServerError } from "@/lib/sync/server";
import { documentIdSchema } from "@/lib/validations/document";

type SyncRouteContext = {
  params: Promise<{ id: string }>;
};

// One open document polls every 5s and may issue up to five requests in a
// single pass while draining a backlog, so ~60 requests per minute per document
// is normal. The ceiling is set to ten documents' worth so that a user with
// several tabs open, or one catching up after being offline, never trips it.
const SYNC_REQUEST_LIMIT = 600;
const SYNC_WINDOW_MS = 60_000;

export async function POST(request: Request, context: SyncRouteContext) {
  const { id } = await context.params;
  const parsedDocumentId = documentIdSchema.safeParse(id);

  if (!parsedDocumentId.success) {
    return Response.json({ error: "Invalid document id" }, { status: 400 });
  }

  const contentType = request.headers.get("content-type");

  if (!contentType?.toLowerCase().includes("application/json")) {
    return Response.json(
      { error: "Content-Type must be application/json" },
      { status: 415 },
    );
  }

  const declaredLength = Number(request.headers.get("content-length"));

  if (
    Number.isFinite(declaredLength) &&
    declaredLength > MAX_SYNC_PAYLOAD_BYTES
  ) {
    return Response.json(
      { error: "Sync payload is too large" },
      { status: 413 },
    );
  }

  const session = await auth();

  if (!session?.user?.id) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rateLimit = checkRateLimit(
    `sync:${session.user.id}`,
    SYNC_REQUEST_LIMIT,
    SYNC_WINDOW_MS,
  );

  if (!rateLimit.allowed) {
    return Response.json(
      {
        error: `Too many sync requests. Try again in ${formatRetryAfter(rateLimit.retryAfterSeconds)}.`,
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(rateLimit.retryAfterSeconds),
        },
      },
    );
  }

  let body: unknown;

  try {
    body = await readLimitedJson(request, MAX_SYNC_PAYLOAD_BYTES);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      return Response.json(
        { error: "Sync payload is too large" },
        { status: 413 },
      );
    }

    return Response.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const parsed = syncRequestSchema.safeParse(body);

  if (!parsed.success) {
    return Response.json({ error: "Invalid sync payload" }, { status: 400 });
  }

  try {
    const result = await syncDocument({
      documentId: parsedDocumentId.data,
      userId: session.user.id,
      ...parsed.data,
    });

    return Response.json(result, {
      headers: {
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof SyncServerError) {
      return Response.json(
        { error: error.message },
        { status: error.status },
      );
    }

    console.error("Document sync failed", error);
    return Response.json(
      { error: "Synchronization failed" },
      { status: 500 },
    );
  }
}
