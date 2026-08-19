"use client";

import { useEffect } from "react";

type GlobalErrorProps = {
  error: Error & { digest?: string };
  unstable_retry: () => void;
};

/**
 * Catches failures in the root layout itself — the header, the font loaders,
 * the session read — which `app/error.tsx` sits inside and therefore cannot
 * handle. It replaces the root layout entirely, so it renders its own document
 * and cannot rely on the stylesheet that layout imports; the styles here are
 * inline for that reason.
 */
export default function GlobalError({
  error,
  unstable_retry,
}: GlobalErrorProps) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "2rem",
          backgroundColor: "#fafafa",
          color: "#18181b",
          fontFamily:
            "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif",
        }}
      >
        <main style={{ maxWidth: "32rem" }}>
          <p style={{ margin: 0, fontSize: "0.875rem", color: "#71717a" }}>
            Something went wrong
          </p>
          <h1
            style={{
              margin: "0.5rem 0 0",
              fontSize: "1.5rem",
              fontWeight: 600,
              letterSpacing: "-0.02em",
            }}
          >
            The app failed to load.
          </h1>
          <p
            style={{
              margin: "0.75rem 0 0",
              fontSize: "0.875rem",
              lineHeight: 1.6,
              color: "#52525b",
            }}
          >
            This is a failure on our side, not a problem with your document.
            Anything you were writing is still saved in this browser and will
            sync once the app recovers.
          </p>

          {error.digest ? (
            <p
              style={{
                margin: "1rem 0 0",
                fontSize: "0.75rem",
                color: "#71717a",
              }}
            >
              Reference:{" "}
              <span style={{ fontFamily: "ui-monospace, monospace" }}>
                {error.digest}
              </span>
            </p>
          ) : null}

          <button
            type="button"
            onClick={() => unstable_retry()}
            style={{
              marginTop: "1.5rem",
              padding: "0.625rem 1.25rem",
              borderRadius: "9999px",
              border: "none",
              backgroundColor: "#09090b",
              color: "#ffffff",
              fontSize: "0.875rem",
              fontWeight: 500,
              cursor: "pointer",
            }}
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
