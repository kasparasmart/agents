/**
 * Vapi tool definitions. Each tool is attached to the assistant's model and
 * points at our webhook (server.url) — Vapi calls it mid-conversation and
 * reads the returned result back into the model.
 */
export function buildTools(serverUrl: string, secret?: string) {
  const server = secret ? { url: serverUrl, secret } : { url: serverUrl };

  const tool = (
    name: string,
    description: string,
    properties: Record<string, unknown>,
    required: string[],
  ) => ({
    type: "function" as const,
    async: false,
    server,
    function: {
      name,
      description,
      parameters: { type: "object", properties, required },
    },
  });

  const phone = {
    type: "string",
    description: "Caller's phone number, digits with country code if given",
  };

  return [
    tool("list_services", "List the services the business offers, with duration and price.", {}, []),
    tool(
      "check_availability",
      "Check open appointment slots for a given date. Call before offering or booking any time.",
      {
        date: { type: "string", description: "Date to check, format YYYY-MM-DD" },
        service_name: { type: "string", description: "Requested service, if known" },
      },
      ["date"],
    ),
    tool(
      "create_appointment",
      "Book an appointment. Only call after the caller has confirmed the summarized details.",
      {
        customer_name: { type: "string", description: "Caller's full name" },
        customer_phone: phone,
        customer_email: { type: "string", description: "Caller's email, if provided" },
        service_name: { type: "string", description: "Requested service" },
        date: { type: "string", description: "Appointment date, format YYYY-MM-DD" },
        time: { type: "string", description: "Appointment start time, 24h format HH:MM, local business time" },
        notes: { type: "string", description: "Any additional notes from the caller" },
      },
      ["customer_name", "customer_phone", "service_name", "date", "time"],
    ),
    tool(
      "find_appointments",
      "Look up a caller's upcoming appointments by phone number.",
      { customer_phone: phone },
      ["customer_phone"],
    ),
    tool(
      "reschedule_appointment",
      "Move an existing appointment to a new date and time. Confirm the new time with the caller first.",
      {
        customer_phone: phone,
        appointment_reference: { type: "string", description: "Booking reference, if the caller has it" },
        new_date: { type: "string", description: "New date, format YYYY-MM-DD" },
        new_time: { type: "string", description: "New start time, 24h format HH:MM, local business time" },
      },
      ["new_date", "new_time"],
    ),
    tool(
      "cancel_appointment",
      "Cancel an existing appointment. Confirm with the caller before calling this.",
      {
        customer_phone: phone,
        appointment_reference: { type: "string", description: "Booking reference, if the caller has it" },
      },
      [],
    ),
    tool(
      "take_message",
      "Record a message for the team when the caller's request can't be resolved on the call.",
      {
        caller_name: { type: "string", description: "Caller's name" },
        caller_phone: phone,
        message: { type: "string", description: "The message to pass on to the team" },
      },
      ["message"],
    ),
  ];
}
