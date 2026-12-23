import { NextResponse } from "next/server";
import { decrypt } from "@/lib/crypto";
import { metaGET } from "@/lib/meta/client";
import { getConnectionByOrganization } from "@/lib/api/whatsapp/service";
import { apiError, authenticateApiKey } from "@/lib/public-api/auth";

export const runtime = "nodejs";

type MetaTemplate = {
  id: string;
  name: string;
  language: string;
  category: string;
  status: string;
  components?: Array<{
    type: string;
    format?: string;
    text?: string;
    buttons?: Array<{ type: string; text?: string; url?: string }>;
  }>;
};

export async function GET(request: Request) {
  const auth = await authenticateApiKey(request, "messages:send");
  if ("response" in auth) return auth.response;
  try {
    const account = await getConnectionByOrganization(auth.key.organizationId);
    if (!account) return apiError("whatsapp_not_connected", "No WhatsApp account is connected to this organization.", 409);
    const response = await metaGET<{ data?: MetaTemplate[] }>(
      `/${account.waba_id}/message_templates?fields=id,name,status,category,language,components&limit=250`,
      decrypt(account.access_token),
    );
    const templates = (response.data ?? [])
      .filter((template) => template.status === "APPROVED")
      .map((template) => ({
        id: template.id,
        name: template.name,
        language: template.language,
        category: template.category,
        status: template.status,
        components: (template.components ?? []).map((component) => ({
          type: component.type,
          ...(component.format ? { format: component.format } : {}),
          ...(component.text ? { text: component.text } : {}),
          ...(component.buttons ? { buttons: component.buttons.map(({ type, text, url }) => ({ type, text, url })) } : {}),
        })),
      }));
    return NextResponse.json({ templates }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return apiError("template_lookup_failed", "WhatsApp templates could not be loaded.", 502);
  }
}
