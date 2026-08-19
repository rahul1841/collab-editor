export class PayloadTooLargeError extends Error {}

/**
 * Reads a JSON request body while streaming it, cancelling as soon as
 * `maxBytes` is exceeded. `Content-Length` is a client-supplied hint and may be
 * absent or a lie, so the cap has to be enforced on the bytes actually read.
 */
export async function readLimitedJson(
  request: Request,
  maxBytes: number,
): Promise<unknown> {
  if (!request.body) {
    throw new Error("Request body is missing");
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();

    if (done) {
      break;
    }

    totalBytes += value.byteLength;

    if (totalBytes > maxBytes) {
      await reader.cancel();
      throw new PayloadTooLargeError();
    }

    chunks.push(value);
  }

  const body = new Uint8Array(totalBytes);
  let offset = 0;

  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
}
