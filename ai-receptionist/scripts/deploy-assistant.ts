/**
 * Creates or updates the Vapi assistant from system-prompt.md.
 *
 * Usage:  npm run deploy:assistant
 *
 * Required env: VAPI_API_KEY, SERVER_URL, COMPANY_NAME
 * Optional env: VAPI_MODEL, VAPI_VOICE_ID, VAPI_WEBHOOK_SECRET, ASSISTANT_NAME
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildTools } from "../src/tools";

const VAPI_BASE = "https://api.vapi.ai";

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing required environment variable: ${name}`);
    process.exit(1);
  }
  return value;
}

const apiKey = required("VAPI_API_KEY");
const serverUrl = required("SERVER_URL"); // e.g. https://your-app.vercel.app/api/vapi
const companyName = required("COMPANY_NAME");
// Anthropic model served through Vapi. claude-haiku-4-5 keeps per-turn latency
// low for phone calls; switch to claude-sonnet-5 or claude-opus-4-8 for more
// complex reasoning. If Vapi rejects the id, pick one from their model list.
const model = process.env.VAPI_MODEL ?? "claude-haiku-4-5";
const voiceId = process.env.VAPI_VOICE_ID ?? "Elliot";
const secret = process.env.VAPI_WEBHOOK_SECRET;
const assistantName = process.env.ASSISTANT_NAME ?? `${companyName} Receptionist`;

const here = dirname(fileURLToPath(import.meta.url));
const systemPrompt = readFileSync(join(here, "..", "system-prompt.md"), "utf8")
  .replaceAll("{{COMPANY_NAME}}", companyName);

async function vapi(path: string, init?: RequestInit): Promise<any> {
  const response = await fetch(`${VAPI_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`Vapi ${init?.method ?? "GET"} ${path} failed (${response.status}): ${body}`);
  }
  return body ? JSON.parse(body) : undefined;
}

const assistantConfig = {
  name: assistantName,
  firstMessage: `Thank you for calling ${companyName}! How can I help you today?`,
  model: {
    provider: "anthropic",
    model,
    messages: [{ role: "system", content: systemPrompt }],
    tools: buildTools(serverUrl, secret),
  },
  voice: { provider: "vapi", voiceId },
  transcriber: { provider: "deepgram", model: "nova-3" },
  server: secret ? { url: serverUrl, secret } : { url: serverUrl },
  serverMessages: ["tool-calls", "end-of-call-report"],
  endCallMessage: `Thank you for calling ${companyName}. Have a great day!`,
};

async function main() {
  const existing: Array<{ id: string; name?: string }> = await vapi("/assistant?limit=100");
  const match = existing.find((a) => a.name === assistantName);

  const assistant = match
    ? await vapi(`/assistant/${match.id}`, {
        method: "PATCH",
        body: JSON.stringify(assistantConfig),
      })
    : await vapi("/assistant", {
        method: "POST",
        body: JSON.stringify(assistantConfig),
      });

  console.log(`${match ? "Updated" : "Created"} assistant "${assistantName}"`);
  console.log(`Assistant ID: ${assistant.id}`);
  console.log(`Model: anthropic/${model}`);
  console.log(`Webhook: ${serverUrl}`);
  console.log(
    "\nNext: attach a phone number in the Vapi dashboard (Phone Numbers → Create) " +
      "and assign this assistant to it, or test in the dashboard's web call widget.",
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
