function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export function getConfig() {
  return {
    companyName: process.env.COMPANY_NAME ?? "our company",
    // Fixed UTC offset for the business's local time, e.g. "+02:00" or "-05:00".
    // Callers speak in local time; appointments are stored as timestamptz.
    businessUtcOffset: process.env.BUSINESS_UTC_OFFSET ?? "+00:00",
    slotMinutes: Number(process.env.SLOT_MINUTES ?? 30),
    supabaseUrl: required("SUPABASE_URL"),
    supabaseServiceRoleKey: required("SUPABASE_SERVICE_ROLE_KEY"),
    vapiWebhookSecret: process.env.VAPI_WEBHOOK_SECRET ?? "",
  };
}
