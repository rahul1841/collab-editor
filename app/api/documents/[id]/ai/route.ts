import { auth } from "@/auth";
import { AiProviderError, generateDocumentSuggestion } from "@/lib/ai/provider";
import { canEditDocument } from "@/lib/documents/permissions";
import { getDocumentMembership } from "@/lib/documents/queries";
import {
  PayloadTooLargeError,
  readLimitedJson,
} from "@/lib/http/read-limited-json";
import { checkRateLimit, formatRetryAfter } from "@/lib/rate-limit";
import { aiRequestSchema } from "@/lib/validations/ai";
import { documentIdSchema } from "@/lib/validations/document";

type AiRouteContext = {
  params: Promise<{ id: string }>;
};

// The only valid body is `{"action":"summarize"}` and friends, well under 100
// bytes; anything larger is either a broken client or an attempt to make the
// server buffer a payload it has no use for.
const MAX_AI_PAYLOAD_BYTES = 1_024;

// Every accepted request can turn into a billed provider call.
const AI_REQUEST_LIMIT = 10;
const AI_WINDOW_MS = 60 * 60 * 1_000;

export async function POST(request: Request, context: AiRouteContext) {
  const session = await auth();

  if (!session?.user?.id) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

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

  if (Number.isFinite(declaredLength) && declaredLength > MAX_AI_PAYLOAD_BYTES) {
    return Response.json(
      { error: "AI request payload is too large" },
      { status: 413 },
    );
  }

  let body: unknown;

  try {
    body = await readLimitedJson(request, MAX_AI_PAYLOAD_BYTES);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      return Response.json(
        { error: "AI request payload is too large" },
        { status: 413 },
      );
    }

    return Response.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const parsed = aiRequestSchema.safeParse(body);

  if (!parsed.success) {
    return Response.json({ error: "Invalid AI request" }, { status: 400 });
  }

  const membership = await getDocumentMembership(
    session.user.id,
    parsedDocumentId.data,
  );

  if (!membership) {
    return Response.json({ error: "Document not found" }, { status: 404 });
  }

  if (
    parsed.data.action !== "summarize" &&
    !canEditDocument(membership.role)
  ) {
    return Response.json(
      { error: "Only owners and editors can rewrite document content" },
      { status: 403 },
    );
  }

  // Counted only once the request is known to be valid and authorized, so a
  // malformed client never burns the caller's hourly allowance.
  const rateLimit = checkRateLimit(
    `ai:${session.user.id}`,
    AI_REQUEST_LIMIT,
    AI_WINDOW_MS,
  );

  if (!rateLimit.allowed) {
    return Response.json(
      {
        error: `AI request limit reached. Try again in ${formatRetryAfter(rateLimit.retryAfterSeconds)}.`,
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(rateLimit.retryAfterSeconds),
        },
      },
    );
  }

  try {
    const result = await generateDocumentSuggestion({
      action: parsed.data.action,
      title: membership.document.title,
      content: membership.document.content,
    });

    return Response.json(
      {
        action: parsed.data.action,
        suggestion: result.suggestion,
        provider: result.provider,
        fallbackReason: result.fallbackReason,
      },
      {
        headers: {
          "Cache-Control": "no-store",
        },
      },
    );
  } catch (error) {
    console.error("AI suggestion failed", error);

    // Only an upstream failure is a bad gateway. Anything else is a fault on
    // our side, and reporting it as 502 would hide our own bugs behind an
    // apparent provider outage.
    if (error instanceof AiProviderError) {
      return Response.json(
        { error: "AI suggestion failed. Please try again." },
        { status: 502 },
      );
    }

    return Response.json(
      { error: "AI suggestion failed. Please try again." },
      { status: 500 },
    );
  }
}
