import { z } from "zod";

export const loginSchema = z.object({
  email: z.string().email("Enter a valid email address"),
  password: z.string().min(1, "Password is required"),
});

export const registerSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
  email: z.string().email("Enter a valid email address"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(72, "Password is too long"),
});

/**
 * Collapses casing and padding for rate-limit keys so "User@Example.com" and
 * "user@example.com" share a bucket. Stored addresses are deliberately left
 * untouched: credential lookups compare them verbatim.
 */
export function normalizeEmailKey(email: string) {
  return email.trim().toLowerCase();
}

export type LoginInput = z.infer<typeof loginSchema>;
export type RegisterInput = z.infer<typeof registerSchema>;
