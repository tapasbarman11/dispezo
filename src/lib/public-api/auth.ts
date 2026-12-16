import pool from "@/lib/db";
import { hashSecret, type ApiScope } from "./security";

export type AuthenticatedApiKey = {
  id: string;
  organizationId: string;
  scopes: string[];
};

export type ApiAuthResult =
  | { key: AuthenticatedApiKey; response?: never }
  | { response: Response; key?: never };

export async function authenticateApiKey(
  request: Request,
  requiredScope: ApiScope,
): Promise<ApiAuthResult> {
  const authorization = request.headers.get("authorization") ?? "";
  const match = authorization.match(/^Bearer (dpz_live_[A-Za-z0-9_-]{43})$/);
  if (!match) return { response: apiError("unauthorized", "A valid bearer API key is required.", 401) };

  const result = await pool.query(
    `
      WITH updated AS (
        UPDATE public_api_keys
        SET
          last_used_at = NOW(),
          rate_limit_count = CASE
            WHEN rate_limit_window_at <= NOW() - INTERVAL '1 minute' THEN 1
            ELSE rate_limit_count + 1
          END,
          rate_limit_window_at = CASE
            WHEN rate_limit_window_at <= NOW() - INTERVAL '1 minute' THEN NOW()
            ELSE rate_limit_window_at
          END
        WHERE key_hash = $1
          AND revoked_at IS NULL
          AND EXISTS (
            SELECT 1 FROM organizations o
            WHERE o.id::text = public_api_keys.organization_id AND o.is_active = TRUE
          )
        RETURNING id, organization_id, scopes, rate_limit_count, rate_limit_per_minute
      )
      SELECT *, rate_limit_count <= rate_limit_per_minute AS within_rate_limit
      FROM updated
    `,
    [hashSecret(match[1])],
  );

  const key = result.rows[0];
  if (!key) return { response: apiError("unauthorized", "A valid bearer API key is required.", 401) };
  if (!key.within_rate_limit) {
    return {
      response: apiError("rate_limit_exceeded", "The API key rate limit has been exceeded.", 429, {
        "Retry-After": "60",
      }),
    };
  }
  if (!Array.isArray(key.scopes) || !key.scopes.includes(requiredScope)) {
    return { response: apiError("insufficient_scope", `The API key needs the ${requiredScope} scope.`, 403) };
  }

  return {
    key: {
      id: key.id,
      organizationId: key.organization_id,
      scopes: key.scopes,
    },
  };
}

export function apiError(
  code: string,
  message: string,
  status: number,
  extraHeaders: Record<string, string> = {},
): Response {
  return Response.json(
    { error: { code, message } },
    { status, headers: { "Cache-Control": "no-store", ...extraHeaders } },
  );
}

export async function readJsonBody(request: Request, maxBytes = 32 * 1024): Promise<unknown> {
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > maxBytes) throw new Error("Request body is too large.");
  const rawBody = await request.text();
  if (Buffer.byteLength(rawBody, "utf8") > maxBytes) throw new Error("Request body is too large.");
  try {
    return JSON.parse(rawBody) as unknown;
  } catch {
    throw new Error("Request body must be valid JSON.");
  }
}
