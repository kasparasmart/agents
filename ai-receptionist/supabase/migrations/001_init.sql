-- AI Receptionist — initial schema
-- Apply with the Supabase SQL editor, or: supabase db push

create extension if not exists "pgcrypto";

-- Services the business offers (the receptionist reads these to answer
-- questions and to size appointment slots).
create table if not exists services (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  description text,
  duration_minutes integer not null default 30 check (duration_minutes > 0),
  price_cents integer,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Weekly opening hours. day_of_week: 0 = Sunday … 6 = Saturday.
create table if not exists business_hours (
  id uuid primary key default gen_random_uuid(),
  day_of_week integer not null check (day_of_week between 0 and 6),
  opens_at time not null,
  closes_at time not null,
  unique (day_of_week, opens_at)
);

create table if not exists appointments (
  id uuid primary key default gen_random_uuid(),
  customer_name text not null,
  customer_phone text not null,
  customer_email text,
  service_id uuid references services (id),
  service_name text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'confirmed' check (status in ('confirmed', 'cancelled', 'completed', 'no_show')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists appointments_starts_at_idx on appointments (starts_at);
create index if not exists appointments_phone_idx on appointments (customer_phone);

-- Messages taken for staff when the receptionist can't resolve something.
create table if not exists caller_messages (
  id uuid primary key default gen_random_uuid(),
  caller_name text,
  caller_phone text,
  message text not null,
  handled boolean not null default false,
  created_at timestamptz not null default now()
);

-- End-of-call reports pushed by Vapi (transcript, summary, recording URL).
create table if not exists call_logs (
  id uuid primary key default gen_random_uuid(),
  vapi_call_id text unique,
  caller_phone text,
  summary text,
  transcript text,
  recording_url text,
  ended_reason text,
  started_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null default now()
);

-- The webhook server uses the service-role key, which bypasses RLS.
-- Enabling RLS with no policies keeps these tables closed to anon/public keys.
alter table services enable row level security;
alter table business_hours enable row level security;
alter table appointments enable row level security;
alter table caller_messages enable row level security;
alter table call_logs enable row level security;

-- Example seed data — edit to match the business, then uncomment.
-- insert into services (name, description, duration_minutes, price_cents) values
--   ('Consultation', 'Initial consultation', 30, 5000),
--   ('Standard appointment', null, 60, 10000);
-- insert into business_hours (day_of_week, opens_at, closes_at) values
--   (1, '09:00', '17:00'),
--   (2, '09:00', '17:00'),
--   (3, '09:00', '17:00'),
--   (4, '09:00', '17:00'),
--   (5, '09:00', '17:00');
