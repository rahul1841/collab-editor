"use server";

import { Prisma } from "@prisma/client";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { getClientIp } from "@/lib/http/client-ip";
import { hashPassword } from "@/lib/password";
import { checkRateLimit, formatRetryAfter } from "@/lib/rate-limit";
import { normalizeEmailKey, registerSchema } from "@/lib/validations/auth";

export type RegisterState = {
  error?: string;
};

// Signups are unauthenticated and each one costs a bcrypt hash, so both the
// caller and the address get a ceiling. Deliberately no instance-wide bucket:
// a single shared counter is a denial-of-service lever, because one client
// spending it blocks every genuine signup for the rest of the window.
const REGISTER_EMAIL_LIMIT = 3;
const REGISTER_EMAIL_WINDOW_MS = 60 * 60 * 1_000;
const REGISTER_IP_LIMIT = 10;
const REGISTER_IP_WINDOW_MS = 60 * 60 * 1_000;

export async function registerAction(
  _prevState: RegisterState,
  formData: FormData,
): Promise<RegisterState> {
  const parsed = registerSchema.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }

  const clientIp = await getClientIp();

  if (clientIp) {
    const ipRateLimit = checkRateLimit(
      `register:ip:${clientIp}`,
      REGISTER_IP_LIMIT,
      REGISTER_IP_WINDOW_MS,
    );

    if (!ipRateLimit.allowed) {
      return {
        error: `Too many signup attempts. Try again in ${formatRetryAfter(ipRateLimit.retryAfterSeconds)}.`,
      };
    }
  }

  const emailRateLimit = checkRateLimit(
    `register:${normalizeEmailKey(parsed.data.email)}`,
    REGISTER_EMAIL_LIMIT,
    REGISTER_EMAIL_WINDOW_MS,
  );

  if (!emailRateLimit.allowed) {
    return {
      error: `Too many signup attempts. Try again in ${formatRetryAfter(emailRateLimit.retryAfterSeconds)}.`,
    };
  }

  // Hashing before the insert keeps the taken-address path as expensive as the
  // fresh one, so response time does not leak what the message no longer does.
  const passwordHash = await hashPassword(parsed.data.password);

  try {
    await db.user.create({
      data: {
        name: parsed.data.name,
        email: parsed.data.email,
        passwordHash,
      },
    });
  } catch (error) {
    // An address that is already registered must be indistinguishable from a
    // new one: reporting the collision turns this form into a membership
    // oracle. Letting the unique index decide also closes the race a
    // check-then-insert would leave open.
    if (!isUniqueConstraintError(error)) {
      throw error;
    }
  }

  redirect("/login?registered=1");
}

function isUniqueConstraintError(error: unknown) {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}
