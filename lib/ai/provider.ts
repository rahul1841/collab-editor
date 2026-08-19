import type { AiAction } from "@/lib/validations/ai";

type GenerateSuggestionInput = {
  action: AiAction;
  title: string;
  content: string;
};

type GeminiGenerateContentResponse = {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
      }>;
    };
  }>;
};

/**
 * Why a request was answered locally instead of by the provider. Only "no-key"
 * means the deployment is unconfigured; a provider that is configured but
 * failing throws `AiProviderError` rather than degrading silently.
 */
export type AiFallbackReason = "empty-document" | "no-key";

type GenerateSuggestionResult = {
  suggestion: string;
  provider: "gemini" | "local";
  fallbackReason?: AiFallbackReason;
};

export class AiProviderError extends Error {
  readonly status?: number;

  constructor(message: string, options?: { status?: number; cause?: unknown }) {
    super(message, { cause: options?.cause });
    this.name = "AiProviderError";
    this.status = options?.status;
  }
}

const MAX_AI_INPUT_LENGTH = 6_000;
const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";
const GEMINI_TIMEOUT_MS = 15_000;

export async function generateDocumentSuggestion({
  action,
  title,
  content,
}: GenerateSuggestionInput): Promise<GenerateSuggestionResult> {
  const trimmedContent = content.trim();

  if (!trimmedContent) {
    return {
      suggestion: "This document is empty, so there is nothing to process yet.",
      provider: "local",
      fallbackReason: "empty-document",
    };
  }

  const input = trimmedContent.slice(0, MAX_AI_INPUT_LENGTH);
  const apiKey = process.env.GEMINI_API_KEY;

  // The local heuristics are a legitimate answer only when nothing is
  // configured. A configured provider that fails must surface as an error so
  // the caller can report it instead of dressing up a downgrade as a result.
  if (!apiKey) {
    return {
      suggestion: generateLocalSuggestion(action, input),
      provider: "local",
      fallbackReason: "no-key",
    };
  }

  return {
    suggestion: await requestGeminiSuggestion({ action, title, input, apiKey }),
    provider: "gemini",
  };
}

async function requestGeminiSuggestion({
  action,
  title,
  input,
  apiKey,
}: {
  action: AiAction;
  title: string;
  input: string;
  apiKey: string;
}): Promise<string> {
  const model = process.env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL;
  let response: Response;

  try {
    response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: buildPrompt(action, title, input),
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.3,
          },
        }),
        signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
      },
    );
  } catch (error) {
    throw new AiProviderError("AI provider request did not complete", {
      cause: error,
    });
  }

  if (!response.ok) {
    throw new AiProviderError(
      `AI provider request failed with ${response.status}`,
      { status: response.status },
    );
  }

  let body: GeminiGenerateContentResponse;

  try {
    body = (await response.json()) as GeminiGenerateContentResponse;
  } catch (error) {
    throw new AiProviderError("AI provider returned an unreadable response", {
      cause: error,
    });
  }

  const suggestion = body.candidates?.[0]?.content?.parts
    ?.map((part) => part.text)
    .filter(Boolean)
    .join("\n")
    .trim();

  // Usually a safety block rather than an outage, but either way there is no
  // suggestion to show and the caller needs to know the provider was tried.
  // Reporting happens once, at the route boundary that catches this.
  if (!suggestion) {
    throw new AiProviderError("AI provider returned an empty response");
  }

  return suggestion;
}

function buildPrompt(action: AiAction, title: string, content: string) {
  if (action === "summarize") {
    return `Summarize the document titled "${title}" in 3 concise bullet points.\n\nDocument:\n${content}`;
  }

  if (action === "improve") {
    return `Improve clarity, grammar, and flow while preserving the meaning of this document titled "${title}".\n\nDocument:\n${content}`;
  }

  return `Rewrite this document titled "${title}" in a clearer, more polished tone while preserving the original meaning.\n\nDocument:\n${content}`;
}

// Reached only on the "no-key" path, which is what makes the setup nudge below
// honest -- it must never be shown to a deployment that has a key configured.
function generateLocalSuggestion(action: AiAction, content: string) {
  if (action === "summarize") {
    const sentences = content
      .split(/(?<=[.!?])\s+/)
      .map((sentence) => sentence.trim())
      .filter(Boolean)
      .slice(0, 3);

    if (sentences.length === 0) {
      return `- ${content.slice(0, 240)}`;
    }

    return sentences.map((sentence) => `- ${sentence}`).join("\n");
  }

  const normalized = content
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (action === "improve") {
    return `Local draft cleanup:\n\n${normalized}\n\nSet GEMINI_API_KEY to enable full AI-powered improvements.`;
  }

  return `Local rewrite draft:\n\n${normalized}\n\nSet GEMINI_API_KEY to enable full AI-powered rewriting.`;
}
