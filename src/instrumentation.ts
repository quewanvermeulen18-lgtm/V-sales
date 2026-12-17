import type { Instrumentation } from "next";

/** Sends server errors (pages, route handlers, server actions) to the built-in error log. */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // Expected control flow (redirect / notFound) is not an error.
  const digest = typeof err === "object" && err !== null && "digest" in err ? String((err as { digest: unknown }).digest) : "";
  if (digest.startsWith("NEXT_REDIRECT") || digest.startsWith("NEXT_HTTP_ERROR_FALLBACK") || digest === "NEXT_NOT_FOUND") return;
  const { reportError } = await import("@/server/error-log");
  await reportError({ kind: context.routeType, error: err, path: request.path, context: context.routePath });
};
