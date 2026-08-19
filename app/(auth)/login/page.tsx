import Link from "next/link";
import { LoginForm } from "./login-form";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ registered?: string }>;
}) {
  const params = await searchParams;

  return (
    <div className="rounded-xl border border-zinc-200 bg-white p-8 shadow-sm">
      <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">
        Log in
      </h1>
      <p className="mt-2 text-sm text-zinc-600">
        Access your documents and continue editing offline.
      </p>

      {/* Wording has to hold for an address that was already registered too --
          that path deliberately looks identical so the form cannot be used to
          test which emails have accounts. */}
      {params.registered ? (
        <p className="mt-4 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">
          Your account is ready. Log in below — if you already had an account,
          use your existing password.
        </p>
      ) : null}

      <LoginForm />

      <p className="mt-6 text-center text-sm text-zinc-600">
        No account yet?{" "}
        <Link href="/register" className="font-medium text-zinc-900 hover:underline">
          Sign up
        </Link>
      </p>
    </div>
  );
}
