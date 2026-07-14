# AI Receptionist

A phone receptionist that answers real calls: **Vapi** handles the phone number, speech-to-text, and text-to-speech; **Claude** (via Vapi) runs the conversation using [`system-prompt.md`](./system-prompt.md); this repo's **webhook server** executes the booking tools against **Supabase**.

```
Caller ──phone──▶ Vapi (STT + TTS + Claude)
                    │  tool calls (check availability, book, cancel, …)
                    ▼
              /api/vapi webhook (Vercel)
                    │
                    ▼
                Supabase (services, hours, appointments, messages, call logs)
```

## What the agent can do on a call

- Answer questions about services, prices, and durations (`list_services`)
- Check open slots for a date (`check_availability`)
- Book, look up, reschedule, and cancel appointments
- Take messages for staff (`take_message`)
- Log every call's summary/transcript to `call_logs` (end-of-call reports)

## Setup

### 1. Database (Supabase)

Run [`supabase/migrations/001_init.sql`](./supabase/migrations/001_init.sql) in your project's SQL editor (or `supabase db push`). Then add real data:

- `services` — what the business offers (name, duration, price)
- `business_hours` — weekly opening hours (0 = Sunday … 6 = Saturday)

The migration includes commented seed examples.

### 2. Deploy the webhook (Vercel)

Import this repo into Vercel with **Root Directory = `ai-receptionist`**, and set these environment variables: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `COMPANY_NAME`, `BUSINESS_UTC_OFFSET`, `VAPI_WEBHOOK_SECRET`.

The webhook will be live at `https://<your-app>.vercel.app/api/vapi`.

### 3. Create the Vapi assistant

1. Create an account at [vapi.ai](https://vapi.ai) and grab an API key.
2. Copy `.env.example` to `.env` and fill it in (`SERVER_URL` is the Vercel URL from step 2).
3. ```bash
   npm install
   npm run deploy:assistant
   ```

The script creates (or updates, if re-run) an assistant with the system prompt, the Claude model, and all seven tools wired to your webhook. Re-run it any time you edit `system-prompt.md`.

### 4. Attach a phone number

In the Vapi dashboard: **Phone Numbers → Create** (free US numbers available, or import a Twilio number), then assign the assistant to it. You can also test without a number using the dashboard's web-call widget.

Call the number — the agent answers.

## Model choice

The assistant's brain is set by `VAPI_MODEL`:

| Model | When to use |
|---|---|
| `claude-haiku-4-5` (default) | Lowest per-turn latency — best for natural phone conversations |
| `claude-sonnet-5` | More complex reasoning with good latency |
| `claude-opus-4-8` | Maximum capability; noticeably slower turns on a live call |

If Vapi rejects a model id, pick the closest one from the model list in their dashboard.

## Notes

- **Timezones**: times are handled with a fixed UTC offset (`BUSINESS_UTC_OFFSET`). If the business observes daylight saving time, update the offset when clocks change (or swap `localToDate`/`formatLocal` in `src/handlers.ts` for a proper IANA-timezone implementation).
- **Security**: set `VAPI_WEBHOOK_SECRET` — the webhook rejects requests without the matching `x-vapi-secret` header. The Supabase service-role key stays server-side only; RLS keeps the tables closed to public keys.
- **Prompt changes**: `system-prompt.md` is the single source of truth for the agent's behavior. Edit it, re-run `npm run deploy:assistant`.
