"use server";

import { AuthError } from "next-auth";
import { signIn } from "@/auth";
import { getClientIp } from "@/lib/http/client-ip";
import {
  checkRateLimit,
  formatRetryAfter,
  peekRateLimit,
} from "@/lib/rate-limit";
import { loginSchema, normalizeEmailKey } from "@/lib/validations/auth";

export type LoginState = {
  error?: string;
};

// Keyed on caller *and* address. Keying on the address alone would let anyone
// who knows an email lock its owner out of their own account for the whole
// window, from anywhere -- trading a brute-force risk for a griefing one. With
// the caller in the key, only your own wrong passwords can lock you out.
// This slows guessing against one account from one source; it is not a defence
// against credential stuffing, which spreads one guess across many accounts and
// needs a per-caller ceiling at the edge.
const LOGIN_FAILURE_LIMIT = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1_000;

export async function loginAction(
  _prevState: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }

  const clientIp = await getClientIp();
  const rateLimitKey = `login:${clientIp ?? "no-ip"}:${normalizeEmailKey(parsed.data.email)}`;
  const rateLimit = peekRateLimit(rateLimitKey, LOGIN_FAILURE_LIMIT);

  if (!rateLimit.allowed) {
    return {
      error: `Too many failed login attempts. Try again in ${formatRetryAfter(rateLimit.retryAfterSeconds)}.`,
    };
  }

  try {
    await signIn("credentials", {
      email: parsed.data.email,
      password: parsed.data.password,
      redirectTo: "/dashboard",
    });
  } catch (error) {
    if (error instanceof AuthError) {
      // Only failures count against the limit, so a correct password never
      // spends the allowance.
      checkRateLimit(rateLimitKey, LOGIN_FAILURE_LIMIT, LOGIN_WINDOW_MS);
      return { error: "Invalid email or password" };
    }
    throw error;
  }

  return {};
}
