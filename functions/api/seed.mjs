// Optional demo data so a fresh installation can be explored. Admin only, and only on an empty database.
import { one, tx } from './db.mjs';
import { fail, need } from './core.mjs';
import { advance } from './maintenance.mjs';

const day = (offset) => new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);
const ts = (offset, hour = 9) => { const d = new Date(Date.now() + offset * 864e5); d.setUTCHours(hour, 0, 0, 0); return d.toISOString(); };

export const actions = {
  'admin.seedDemo': async (u) => {
    need(u, 'admin');
    const has = await one('SELECT (SELECT count(*) FROM customers) + (SELECT count(*) FROM work_orders) AS n');
    if (Number(has.n) > 0) fail(409, 'Demo data can only be loaded into an empty system');
    await tx(async (c) => {
      const ins = async (sql, p) => (await c.query(sql, p)).rows[0].id;
      const customers = [];
      for (const [name, contact, email, phone, addr] of [
        ['Harbor Point Offices', 'Dana Whitfield', 'facilities@harborpoint.example', '+1 555 0101', '200 Harbor Blvd'],
        ['Northgate Medical Center', 'Luis Ortega', 'ops@northgate.example', '+1 555 0144', '75 Northgate Ave'],
        ['Cedar Ridge Mall', 'Priya Nair', 'maintenance@cedarridge.example', '+1 555 0190', '1 Cedar Ridge Way'],
      ]) customers.push(await ins(
        `INSERT INTO customers (name, contact_name, email, phone, address) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [name, contact, email, phone, addr]));
      const locs = [];
      for (const [ci, name, addr, city] of [
        [0, 'Tower A', '200 Harbor Blvd', 'Bayview'], [0, 'Parking Structure', '210 Harbor Blvd', 'Bayview'],
        [1, 'Main Building', '75 Northgate Ave', 'Northgate'], [1, 'Outpatient Clinic', '81 Northgate Ave', 'Northgate'],
        [2, 'East Wing', '1 Cedar Ridge Way', 'Cedar Falls'], [2, 'Food Court', '1 Cedar Ridge Way', 'Cedar Falls'],
      ]) locs.push({ id: await ins(
        `INSERT INTO locations (customer_id, name, address, city) VALUES ($1,$2,$3,$4) RETURNING id`,
        [customers[ci], name, addr, city]), ci });
      const techs = [];
      for (const [name, trade, skills, avail] of [
        ['Marco Reyes', 'HVAC Technician', ['HVAC', 'Chillers', 'Refrigeration'], 'busy'],
        ['Aisha Bello', 'Electrician', ['Electrical', 'Generators', 'Lighting'], 'available'],
        ['Tom Kowalski', 'Plumber', ['Plumbing', 'Pumps', 'Boilers'], 'available'],
        ['Jin Park', 'General Maintenance', ['Carpentry', 'Doors', 'Painting'], 'off_duty'],
      ]) techs.push(await ins(
        `INSERT INTO technicians (name, trade, skills, availability, email, phone) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [name, trade, skills, avail, name.toLowerCase().replace(/ /g, '.') + '@mitrox.example', '+1 555 02' + (10 + techs.length)]));
      const eq = [];
      for (const [li, name, cat, mfr, model, serial, status] of [
        [0, 'Rooftop Chiller #1', 'HVAC', 'Carrier', '30XA-252', 'CX2214A8891', 'operational'],
        [0, 'Passenger Elevator 2', 'Elevators', 'Otis', 'Gen2', 'OT-77812-B', 'needs_attention'],
        [1, 'Exhaust Fan Bank', 'Ventilation', 'Greenheck', 'SQ-160', 'GH-55102', 'operational'],
        [2, 'Emergency Generator', 'Electrical', 'Caterpillar', 'C18 600kW', 'CAT0C18PX01', 'operational'],
        [2, 'Medical Air Compressor', 'Medical Gas', 'BeaconMedaes', 'Lifeline 10HP', 'BM-10-33219', 'operational'],
        [3, 'Boiler B-1', 'Plumbing', 'Lochinvar', 'Crest FBN1500', 'LV-150-99812', 'out_of_service'],
        [4, 'Escalator E-3', 'Elevators', 'Schindler', '9300AE', 'SC-9300-4471', 'operational'],
        [5, 'Walk-in Freezer', 'Refrigeration', 'Kolpak', 'QS7-1010', 'KP-QS7-21877', 'operational'],
      ]) eq.push({ id: await ins(
        `INSERT INTO equipment (asset_tag, name, category, manufacturer, model, serial_number, customer_id, location_id, install_date, warranty_until, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [`EQ-${String(eq.length + 1).padStart(5, '0')}`, name, cat, mfr, model, serial, customers[locs[li].ci], locs[li].id,
          day(-900 - eq.length * 40), day(200 - eq.length * 90), status]), li });
      const pms = [
        [0, 'Chiller quarterly inspection', 'monthly', 3, 0, -4, ['Check refrigerant pressures', 'Inspect condenser coils', 'Verify controls and alarms', 'Log amperage readings']],
        [3, 'Generator weekly run test', 'weekly', 1, 1, 2, ['Run under load 30 min', 'Check fuel level', 'Inspect battery and charger', 'Record output voltage']],
        [4, 'Medical air daily check', 'daily', 1, 2, 0, ['Check dew point', 'Verify alarm panel', 'Drain receiver']],
        [5, 'Boiler annual service', 'yearly', 1, 2, -12, ['Combustion analysis', 'Clean heat exchanger', 'Test safety controls']],
        [6, 'Escalator monthly safety check', 'monthly', 1, 3, 9, ['Test emergency stop', 'Inspect comb plates', 'Lubricate drive chain']],
        [7, 'Freezer coil cleaning', 'monthly', 1, 0, 1, ['Clean evaporator coil', 'Check door gaskets', 'Verify temperature log']],
      ];
      for (const [ei, title, freq, n, ti, due, list] of pms) {
        const e = eq[ei];
        const pid = await ins(
          `INSERT INTO pm_schedules (title, equipment_id, customer_id, location_id, technician_id, frequency, interval_count, start_date, next_due, checklist, estimated_hours, reminder_days)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,2,3) RETURNING id`,
          [title, e.id, customers[locs[e.li].ci], locs[e.li].id, techs[ti], freq, n, day(-200), day(due), JSON.stringify(list)]);
        const prevDue = advance(day(due), freq, -n);
        await c.query(
          `INSERT INTO pm_completions (pm_schedule_id, due_date, completed_at, technician_id, checklist_results, notes, labor_hours, outcome)
           VALUES ($1,$2,$3,$4,$5,'Routine service completed, no defects found.',1.5,'ok')`,
          [pid, prevDue, prevDue + 'T14:00:00Z', techs[ti], JSON.stringify(list.map((item) => ({ item, done: true, note: '' })))]);
        await c.query('UPDATE pm_schedules SET last_completed = $1 WHERE id = $2', [prevDue, pid]);
      }
      const wos = [
        ['Chiller tripping on high head pressure', 'Unit trips every afternoon, tenants on floors 10-14 report warm air.', 'HVAC', 'emergency', 'in_progress', 0, 0, 0, -1, 0],
        ['Elevator 2 door not closing smoothly', 'Doors re-open several times before closing. Noise from door operator.', 'Elevators', 'high', 'assigned', 0, 1, 3, 0, 1],
        ['Parking lights out on level P2', 'About 12 fixtures out along the north ramp.', 'Electrical', 'medium', 'new', 1, null, null, -0.2, 3],
        ['Leaking pipe above ward 3 ceiling', 'Water stain spreading on ceiling tiles near nurse station.', 'Plumbing', 'high', 'waiting_parts', 2, null, 2, -3, -1],
        ['Boiler B-1 no ignition', 'Boiler locked out, backup boiler carrying load.', 'Plumbing', 'emergency', 'pending', 3, 5, null, -0.1, 0],
        ['Replace damaged fire door closer', 'Door closer on stairwell 2 leaking oil.', 'Doors', 'low', 'completed', 4, null, 3, -9, -4],
        ['Freezer temperature alarm', 'Freezer reading -8°C, should be -18°C.', 'Refrigeration', 'high', 'completed', 5, 7, 0, -6, -5],
        ['Generator battery charger fault', 'Fault light on charger panel.', 'Electrical', 'medium', 'completed', 2, 3, 1, -20, -15],
        ['Repaint lobby feature wall', 'Scuffs and marks along the reception wall.', 'Painting', 'low', 'cancelled', 0, null, null, -12, -5],
        ['Escalator handrail squeal', 'Loud squealing noise at the top landing.', 'Elevators', 'medium', 'assigned', 4, 6, 3, -1, 4],
      ];
      for (const [title, desc, cat, prio, status, li, ei, ti, created, dueOff] of wos) {
        const createdAt = ts(created, 8);
        const completed = status === 'completed' ? ts(dueOff - 0.5, 15) : null;
        const started = ['in_progress', 'waiting_parts', 'completed'].includes(status) ? ts(created + 0.3, 10) : null;
        const id = await ins(
          `INSERT INTO work_orders (title, description, category, priority, status, customer_id, location_id, equipment_id, technician_id,
              requested_by, created_at, updated_at, due_date, scheduled_start, started_at, completed_at, resolution, labor_hours)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
          [title, desc, cat, prio, status, customers[locs[li].ci], locs[li].id, ei === null ? null : eq[ei].id,
            ti === null ? null : techs[ti], u.id, createdAt, ts(dueOff, 17), ti === null ? null : ts(Math.max(created, -1) + 1, 9),
            started, completed, status === 'completed' ? 'Replaced faulty component and tested — operating normally.' : null,
            status === 'completed' ? 2.5 : null]);
        await c.query(`INSERT INTO work_order_events (work_order_id, user_id, type, to_status, message, created_at) VALUES ($1,$2,'created',$3,'Work order created',$4)`,
          [id, u.id, 'new', createdAt]);
        if (status !== 'new') await c.query(
          `INSERT INTO work_order_events (work_order_id, user_id, type, from_status, to_status, created_at) VALUES ($1,$2,'status','new',$3,$4)`,
          [id, u.id, status, completed || started || createdAt]);
      }
    });
    return { ok: true };
  },
};
