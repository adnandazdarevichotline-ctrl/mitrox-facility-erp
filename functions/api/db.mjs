import pg from 'pg';

// Keep DATE columns as 'YYYY-MM-DD' strings instead of shifting them through local-time Date objects.
pg.types.setTypeParser(1082, (v) => v);

let pool;
let migrated = false;

export function getPool() {
  if (!pool) {
    pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      max: 1,
      idleTimeoutMillis: 60_000,
      connectionTimeoutMillis: 8_000,
    });
    pool.on('error', (err) => console.error('[pg] idle connection dropped:', err.message));
  }
  return pool;
}

export async function q(text, params) {
  return getPool().query(text, params);
}

export async function one(text, params) {
  const r = await q(text, params);
  return r.rows[0] || null;
}

export async function tx(fn) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS customers (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  contact_name TEXT, email TEXT, phone TEXT, address TEXT, notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS locations (
  id SERIAL PRIMARY KEY,
  customer_id INT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  address TEXT, city TEXT, contact_name TEXT, contact_phone TEXT, notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS locations_customer_idx ON locations (customer_id);

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','manager','technician','customer')),
  phone TEXT,
  customer_id INT REFERENCES customers(id) ON DELETE SET NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  token_version INT NOT NULL DEFAULT 0,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS technicians (
  id SERIAL PRIMARY KEY,
  user_id INT UNIQUE REFERENCES users(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  email TEXT, phone TEXT,
  trade TEXT,
  skills TEXT[] NOT NULL DEFAULT '{}',
  availability TEXT NOT NULL DEFAULT 'available'
    CHECK (availability IN ('available','busy','off_duty','on_leave')),
  work_days INT[] NOT NULL DEFAULT '{1,2,3,4,5}',
  shift_start TEXT NOT NULL DEFAULT '08:00',
  shift_end TEXT NOT NULL DEFAULT '17:00',
  hourly_rate NUMERIC(10,2),
  notes TEXT,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS equipment (
  id SERIAL PRIMARY KEY,
  asset_tag TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT, manufacturer TEXT, model TEXT, serial_number TEXT,
  customer_id INT REFERENCES customers(id) ON DELETE SET NULL,
  location_id INT REFERENCES locations(id) ON DELETE SET NULL,
  install_date DATE, warranty_until DATE,
  status TEXT NOT NULL DEFAULT 'operational'
    CHECK (status IN ('operational','needs_attention','out_of_service','retired')),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS equipment_customer_idx ON equipment (customer_id);
CREATE INDEX IF NOT EXISTS equipment_location_idx ON equipment (location_id);

CREATE TABLE IF NOT EXISTS pm_schedules (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  equipment_id INT REFERENCES equipment(id) ON DELETE CASCADE,
  customer_id INT REFERENCES customers(id) ON DELETE CASCADE,
  location_id INT REFERENCES locations(id) ON DELETE SET NULL,
  technician_id INT REFERENCES technicians(id) ON DELETE SET NULL,
  frequency TEXT NOT NULL CHECK (frequency IN ('daily','weekly','monthly','yearly')),
  interval_count INT NOT NULL DEFAULT 1 CHECK (interval_count > 0),
  start_date DATE NOT NULL DEFAULT CURRENT_DATE,
  next_due DATE NOT NULL,
  last_completed DATE,
  reminder_days INT NOT NULL DEFAULT 3,
  checklist JSONB NOT NULL DEFAULT '[]',
  estimated_hours NUMERIC(6,2),
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pm_next_due_idx ON pm_schedules (active, next_due);
CREATE INDEX IF NOT EXISTS pm_equipment_idx ON pm_schedules (equipment_id);
CREATE INDEX IF NOT EXISTS pm_customer_idx ON pm_schedules (customer_id);
CREATE INDEX IF NOT EXISTS pm_tech_idx ON pm_schedules (technician_id);

CREATE TABLE IF NOT EXISTS work_orders (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  category TEXT,
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high','emergency')),
  status TEXT NOT NULL DEFAULT 'new'
    CHECK (status IN ('new','pending','assigned','in_progress','waiting_parts','completed','cancelled')),
  customer_id INT REFERENCES customers(id) ON DELETE SET NULL,
  location_id INT REFERENCES locations(id) ON DELETE SET NULL,
  equipment_id INT REFERENCES equipment(id) ON DELETE SET NULL,
  technician_id INT REFERENCES technicians(id) ON DELETE SET NULL,
  pm_schedule_id INT REFERENCES pm_schedules(id) ON DELETE SET NULL,
  contact_name TEXT, contact_phone TEXT,
  requested_by INT REFERENCES users(id) ON DELETE SET NULL,
  scheduled_start TIMESTAMPTZ,
  due_date TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  resolution TEXT,
  labor_hours NUMERIC(6,2),
  parts_used TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wo_status_idx ON work_orders (status, created_at DESC);
CREATE INDEX IF NOT EXISTS wo_customer_idx ON work_orders (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS wo_tech_idx ON work_orders (technician_id, status);
CREATE INDEX IF NOT EXISTS wo_equipment_idx ON work_orders (equipment_id, created_at DESC);
CREATE INDEX IF NOT EXISTS wo_completed_idx ON work_orders (completed_at);
CREATE INDEX IF NOT EXISTS wo_created_idx ON work_orders (created_at);
CREATE INDEX IF NOT EXISTS wo_pm_idx ON work_orders (pm_schedule_id);

CREATE TABLE IF NOT EXISTS work_order_events (
  id SERIAL PRIMARY KEY,
  work_order_id INT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  user_id INT REFERENCES users(id) ON DELETE SET NULL,
  type TEXT NOT NULL,
  from_status TEXT, to_status TEXT,
  message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS woe_wo_idx ON work_order_events (work_order_id, created_at);

CREATE TABLE IF NOT EXISTS pm_completions (
  id SERIAL PRIMARY KEY,
  pm_schedule_id INT NOT NULL REFERENCES pm_schedules(id) ON DELETE CASCADE,
  work_order_id INT REFERENCES work_orders(id) ON DELETE SET NULL,
  due_date DATE NOT NULL,
  completed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_by INT REFERENCES users(id) ON DELETE SET NULL,
  technician_id INT REFERENCES technicians(id) ON DELETE SET NULL,
  checklist_results JSONB NOT NULL DEFAULT '[]',
  notes TEXT,
  labor_hours NUMERIC(6,2),
  outcome TEXT NOT NULL DEFAULT 'ok' CHECK (outcome IN ('ok','issues_found','not_completed'))
);
CREATE INDEX IF NOT EXISTS pmc_schedule_idx ON pm_completions (pm_schedule_id, completed_at DESC);
CREATE INDEX IF NOT EXISTS pmc_completed_idx ON pm_completions (completed_at);

CREATE TABLE IF NOT EXISTS attachments (
  id SERIAL PRIMARY KEY,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('work_order','equipment','pm_completion')),
  entity_id INT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'document' CHECK (kind IN ('before','after','photo','document','report')),
  file_key TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime TEXT, size INT,
  caption TEXT,
  uploaded_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS att_entity_idx ON attachments (entity_type, entity_id);
`;

export async function migrate() {
  if (migrated) return;
  await q(SCHEMA);
  migrated = true;
}
