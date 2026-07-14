import type { VercelRequest, VercelResponse } from "@vercel/node";
import { getConfig } from "../src/config";
import { dispatchTool } from "../src/handlers";
import { getSupabase } from "../src/supabase";

interface ToolCall {
  id: string;
  name?: string;
  arguments?: unknown;
  function?: { name: string; arguments: unknown };
}

function parseArgs(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object") return raw as Record<string, unknown>;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return {};
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  const { vapiWebhookSecret } = getConfig();
  if (vapiWebhookSecret && req.headers["x-vapi-secret"] !== vapiWebhookSecret) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const message = (req.body as { message?: Record<string, unknown> } | undefined)?.message;
  if (!message) {
    res.status(400).json({ error: "Missing message" });
    return;
  }

  try {
    switch (message.type) {
      case "tool-calls": {
        const calls = (message.toolCallList ?? []) as ToolCall[];
        const results = await Promise.all(
          calls.map(async (call) => {
            const name = call.name ?? call.function?.name ?? "";
            const args = parseArgs(call.arguments ?? call.function?.arguments);
            let result: string;
            try {
              result = await dispatchTool(name, args);
            } catch (err) {
              result = `Error: ${err instanceof Error ? err.message : "tool failed"}. Apologize and offer to take a message.`;
            }
            return { toolCallId: call.id, result };
          }),
        );
        res.status(200).json({ results });
        return;
      }

      case "end-of-call-report": {
        const call = message.call as Record<string, unknown> | undefined;
        const customer = call?.customer as Record<string, unknown> | undefined;
        const artifact = message.artifact as Record<string, unknown> | undefined;
        await getSupabase().from("call_logs").upsert(
          {
            vapi_call_id: (call?.id as string) ?? null,
            caller_phone: (customer?.number as string) ?? null,
            summary: (message.summary as string) ?? null,
            transcript: (message.transcript as string) ?? (artifact?.transcript as string) ?? null,
            recording_url: (message.recordingUrl as string) ?? null,
            ended_reason: (message.endedReason as string) ?? null,
            started_at: (message.startedAt as string) ?? null,
            ended_at: (message.endedAt as string) ?? null,
          },
          { onConflict: "vapi_call_id" },
        );
        res.status(200).json({});
        return;
      }

      default:
        // Status updates, transcripts, etc. — acknowledge and ignore.
        res.status(200).json({});
        return;
    }
  } catch (err) {
    console.error("Webhook error:", err);
    res.status(500).json({ error: "Internal error" });
  }
}
