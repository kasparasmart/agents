import { getConfig } from "./config";
import { getSupabase } from "./supabase";

type ToolArgs = Record<string, unknown>;

interface Service {
  id: string;
  name: string;
  description: string | null;
  duration_minutes: number;
  price_cents: number | null;
}

interface Appointment {
  id: string;
  customer_name: string;
  customer_phone: string;
  service_name: string;
  starts_at: string;
  ends_at: string;
  status: string;
}

/** Combine a local business date + time into a UTC Date using the configured offset. */
function localToDate(date: string, time: string): Date {
  const { businessUtcOffset } = getConfig();
  const d = new Date(`${date}T${time}:00${businessUtcOffset}`);
  if (Number.isNaN(d.getTime())) {
    throw new Error(`Invalid date/time: ${date} ${time}`);
  }
  return d;
}

/** Format a stored timestamp back into the business's local date and time. */
function formatLocal(iso: string): string {
  const { businessUtcOffset } = getConfig();
  const sign = businessUtcOffset.startsWith("-") ? -1 : 1;
  const [h, m] = businessUtcOffset.slice(1).split(":").map(Number);
  const offsetMs = sign * ((h ?? 0) * 60 + (m ?? 0)) * 60_000;
  const local = new Date(new Date(iso).getTime() + offsetMs);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}` +
    ` at ${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`
  );
}

function asString(args: ToolArgs, key: string): string | undefined {
  const value = args[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function requireString(args: ToolArgs, key: string): string {
  const value = asString(args, key);
  if (!value) throw new Error(`Missing required argument: ${key}`);
  return value;
}

async function findService(name: string): Promise<Service | undefined> {
  const { data, error } = await getSupabase()
    .from("services")
    .select("id, name, description, duration_minutes, price_cents")
    .eq("active", true);
  if (error) throw new Error(error.message);
  const services = (data ?? []) as Service[];
  const lower = name.toLowerCase();
  return (
    services.find((s) => s.name.toLowerCase() === lower) ??
    services.find(
      (s) => s.name.toLowerCase().includes(lower) || lower.includes(s.name.toLowerCase()),
    )
  );
}

async function appointmentsBetween(from: Date, to: Date): Promise<Appointment[]> {
  const { data, error } = await getSupabase()
    .from("appointments")
    .select("id, customer_name, customer_phone, service_name, starts_at, ends_at, status")
    .eq("status", "confirmed")
    .lt("starts_at", to.toISOString())
    .gt("ends_at", from.toISOString());
  if (error) throw new Error(error.message);
  return (data ?? []) as Appointment[];
}

async function hasConflict(startsAt: Date, endsAt: Date, ignoreId?: string): Promise<boolean> {
  const overlapping = await appointmentsBetween(startsAt, endsAt);
  return overlapping.some((a) => a.id !== ignoreId);
}

export async function listServices(): Promise<string> {
  const { data, error } = await getSupabase()
    .from("services")
    .select("name, description, duration_minutes, price_cents")
    .eq("active", true)
    .order("name");
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) {
    return "No services are configured yet. Offer to take a message so a team member can follow up.";
  }
  const lines = data.map((s) => {
    const price = s.price_cents != null ? `, ${(s.price_cents / 100).toFixed(2)}` : "";
    const description = s.description ? ` — ${s.description}` : "";
    return `- ${s.name} (${s.duration_minutes} min${price})${description}`;
  });
  return `Available services:\n${lines.join("\n")}`;
}

export async function checkAvailability(args: ToolArgs): Promise<string> {
  const config = getConfig();
  const date = requireString(args, "date");
  const serviceName = asString(args, "service_name");
  const duration = serviceName
    ? ((await findService(serviceName))?.duration_minutes ?? config.slotMinutes)
    : config.slotMinutes;

  const dayStart = localToDate(date, "00:00");
  const dayOfWeek = new Date(`${date}T12:00:00Z`).getUTCDay();
  const { data: hours, error } = await getSupabase()
    .from("business_hours")
    .select("opens_at, closes_at")
    .eq("day_of_week", dayOfWeek);
  if (error) throw new Error(error.message);
  if (!hours || hours.length === 0) {
    return `The business is closed on ${date}. Suggest another day.`;
  }

  const dayEnd = localToDate(date, "23:59");
  const booked = await appointmentsBetween(dayStart, dayEnd);

  const slots: string[] = [];
  for (const window of hours) {
    const opens = localToDate(date, (window.opens_at as string).slice(0, 5));
    const closes = localToDate(date, (window.closes_at as string).slice(0, 5));
    for (
      let t = opens.getTime();
      t + duration * 60_000 <= closes.getTime();
      t += config.slotMinutes * 60_000
    ) {
      const slotStart = new Date(t);
      const slotEnd = new Date(t + duration * 60_000);
      if (slotStart.getTime() < Date.now()) continue;
      const taken = booked.some(
        (a) =>
          new Date(a.starts_at).getTime() < slotEnd.getTime() &&
          new Date(a.ends_at).getTime() > slotStart.getTime(),
      );
      if (!taken) slots.push(formatLocal(slotStart.toISOString()).split(" at ")[1]!);
      if (slots.length >= 10) break;
    }
  }

  if (slots.length === 0) {
    return `No open slots on ${date}. Offer a different day.`;
  }
  return `Open ${duration}-minute slots on ${date}: ${slots.join(", ")}. All times are local business time.`;
}

export async function createAppointment(args: ToolArgs): Promise<string> {
  const customerName = requireString(args, "customer_name");
  const customerPhone = requireString(args, "customer_phone");
  const serviceName = requireString(args, "service_name");
  const date = requireString(args, "date");
  const time = requireString(args, "time");

  const service = await findService(serviceName);
  const duration = service?.duration_minutes ?? getConfig().slotMinutes;
  const startsAt = localToDate(date, time);
  const endsAt = new Date(startsAt.getTime() + duration * 60_000);

  if (startsAt.getTime() < Date.now()) {
    return "That time is in the past. Ask the caller for a future date and time.";
  }
  if (await hasConflict(startsAt, endsAt)) {
    return "That time is no longer available. Check availability again and offer alternatives.";
  }

  const { data, error } = await getSupabase()
    .from("appointments")
    .insert({
      customer_name: customerName,
      customer_phone: customerPhone,
      customer_email: asString(args, "customer_email") ?? null,
      service_id: service?.id ?? null,
      service_name: service?.name ?? serviceName,
      starts_at: startsAt.toISOString(),
      ends_at: endsAt.toISOString(),
      notes: asString(args, "notes") ?? null,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  return `Booked: ${service?.name ?? serviceName} for ${customerName} on ${formatLocal(startsAt.toISOString())} (reference ${data.id.slice(0, 8)}). Confirm the details back to the caller.`;
}

export async function findAppointments(args: ToolArgs): Promise<string> {
  const phone = requireString(args, "customer_phone");
  const { data, error } = await getSupabase()
    .from("appointments")
    .select("id, customer_name, service_name, starts_at, status")
    .eq("customer_phone", phone)
    .eq("status", "confirmed")
    .gte("starts_at", new Date().toISOString())
    .order("starts_at")
    .limit(5);
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) {
    return "No upcoming appointments found for that phone number.";
  }
  const lines = data.map(
    (a) =>
      `- ${a.service_name} for ${a.customer_name} on ${formatLocal(a.starts_at)} (reference ${a.id.slice(0, 8)})`,
  );
  return `Upcoming appointments:\n${lines.join("\n")}`;
}

async function resolveAppointment(args: ToolArgs): Promise<Appointment | undefined> {
  const supabase = getSupabase();
  const reference = asString(args, "appointment_reference");
  const phone = asString(args, "customer_phone");

  let query = supabase
    .from("appointments")
    .select("id, customer_name, customer_phone, service_name, starts_at, ends_at, status")
    .eq("status", "confirmed")
    .gte("starts_at", new Date().toISOString())
    .order("starts_at")
    .limit(10);
  if (phone) query = query.eq("customer_phone", phone);

  const { data, error } = await query;
  if (error) throw new Error(error.message);
  const appointments = (data ?? []) as Appointment[];
  if (reference) {
    return appointments.find((a) => a.id.startsWith(reference.toLowerCase()));
  }
  return appointments.length === 1 ? appointments[0] : undefined;
}

export async function rescheduleAppointment(args: ToolArgs): Promise<string> {
  const appointment = await resolveAppointment(args);
  if (!appointment) {
    return "Could not identify a single appointment. Ask for the caller's phone number or the booking reference, or use find_appointments first.";
  }
  const date = requireString(args, "new_date");
  const time = requireString(args, "new_time");
  const durationMs = new Date(appointment.ends_at).getTime() - new Date(appointment.starts_at).getTime();
  const startsAt = localToDate(date, time);
  const endsAt = new Date(startsAt.getTime() + durationMs);

  if (startsAt.getTime() < Date.now()) {
    return "That time is in the past. Ask for a future date and time.";
  }
  if (await hasConflict(startsAt, endsAt, appointment.id)) {
    return "That time is not available. Check availability and offer alternatives.";
  }

  const { error } = await getSupabase()
    .from("appointments")
    .update({
      starts_at: startsAt.toISOString(),
      ends_at: endsAt.toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", appointment.id);
  if (error) throw new Error(error.message);

  return `Rescheduled ${appointment.service_name} for ${appointment.customer_name} to ${formatLocal(startsAt.toISOString())}. Confirm with the caller.`;
}

export async function cancelAppointment(args: ToolArgs): Promise<string> {
  const appointment = await resolveAppointment(args);
  if (!appointment) {
    return "Could not identify a single appointment. Ask for the caller's phone number or the booking reference, or use find_appointments first.";
  }
  const { error } = await getSupabase()
    .from("appointments")
    .update({ status: "cancelled", updated_at: new Date().toISOString() })
    .eq("id", appointment.id);
  if (error) throw new Error(error.message);
  return `Cancelled the ${appointment.service_name} appointment on ${formatLocal(appointment.starts_at)} for ${appointment.customer_name}.`;
}

export async function takeMessage(args: ToolArgs): Promise<string> {
  const message = requireString(args, "message");
  const { error } = await getSupabase().from("caller_messages").insert({
    caller_name: asString(args, "caller_name") ?? null,
    caller_phone: asString(args, "caller_phone") ?? null,
    message,
  });
  if (error) throw new Error(error.message);
  return "Message recorded. A team member will follow up. Let the caller know.";
}

export async function dispatchTool(name: string, args: ToolArgs): Promise<string> {
  switch (name) {
    case "list_services":
      return listServices();
    case "check_availability":
      return checkAvailability(args);
    case "create_appointment":
      return createAppointment(args);
    case "find_appointments":
      return findAppointments(args);
    case "reschedule_appointment":
      return rescheduleAppointment(args);
    case "cancel_appointment":
      return cancelAppointment(args);
    case "take_message":
      return takeMessage(args);
    default:
      return `Unknown tool: ${name}`;
  }
}
