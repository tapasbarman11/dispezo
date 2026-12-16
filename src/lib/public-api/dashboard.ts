import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import pool from "@/lib/db";

export async function getOwnedOrganization(request: Request): Promise<
  | { organizationId: string; userId: string }
  | { response: Response }
> {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (origin && host) {
    try {
      if (new URL(origin).host !== host) {
        return { response: Response.json({ error: "Forbidden" }, { status: 403 }) };
      }
    } catch {
      return { response: Response.json({ error: "Forbidden" }, { status: 403 }) };
    }
  }

  const session = await getServerSession(authOptions);
  const email = session?.user?.email;
  const organizationId = (session?.user as { organizationId?: string } | undefined)?.organizationId;
  if (!email || !organizationId) {
    return { response: Response.json({ error: "Unauthorized" }, { status: 401 }) };
  }

  const result = await pool.query(
    `
      SELECT u.id AS user_id, o.id AS organization_id
      FROM users u
      JOIN organizations o ON o.owner_user_id = u.id
      WHERE u.email = $1 AND o.id::text = $2 AND o.is_active = TRUE
      LIMIT 1
    `,
    [email, organizationId],
  );
  if (!result.rows.length) return { response: Response.json({ error: "Forbidden" }, { status: 403 }) };

  return { organizationId: String(result.rows[0].organization_id), userId: String(result.rows[0].user_id) };
}
