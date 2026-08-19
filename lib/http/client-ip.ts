import { headers } from "next/headers";

/**
 * The calling client's address, or null when no proxy header is present.
 *
 * Callers must treat null as "skip the per-caller limit" rather than falling
 * back to a shared key: one bucket that every anonymous caller shares is a
 * lockout lever, not a defence. Vercel and most reverse proxies always set
 * `x-forwarded-for`, so null in practice means local development.
 */
export async function getClientIp() {
  const headerList = await headers();
  const forwardedFor = headerList.get("x-forwarded-for");

  if (forwardedFor) {
    // Left-most entry is the original client; the rest are proxy hops.
    const clientEntry = forwardedFor.split(",")[0]?.trim();

    if (clientEntry) {
      return clientEntry;
    }
  }

  return headerList.get("x-real-ip")?.trim() || null;
}
