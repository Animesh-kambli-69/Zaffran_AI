import { query } from "../db/index.js";
import { HttpError } from "../utils/httpError.js";
import { canonPhone, faultsEnabled, todayStr } from "../utils/helpers.js";

const VALID_TRANSFER_STATUSES = [
  "requested",
  "completed",
  "failed_callback_scheduled",
  "callback_scheduled",
];

// ---------- Human Handoff Tickets ----------

export async function createHandoff({
  call_id,
  customer_phone,
  reason,
  summary,
  transfer_status = "requested",
  simulate_fault,
} = {}) {
  if (!call_id || !reason || !summary) {
    throw new HttpError(400, "call_id, reason and summary are required.");
  }

  let status = transfer_status;
  if (faultsEnabled() && String(simulate_fault).toLowerCase() === "transfer_failure") {
    status = "failed_callback_scheduled";
  }

  const [{ n }] = await query("SELECT nextval('ticket_seq')::int AS n");
  const ticketId = `TKT-${n}`;
  const phone = customer_phone ? canonPhone(customer_phone) : null;

  await query(
    `INSERT INTO handoff_tickets (id, call_id, customer_phone, reason, summary, transfer_status)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [ticketId, call_id, phone, reason, summary, status]
  );

  return { ticket_id: ticketId, transfer_status: status };
}

export async function updateHandoff(id, { transfer_status }) {
  if (!VALID_TRANSFER_STATUSES.includes(transfer_status)) {
    throw new HttpError(400, "Invalid transfer_status.");
  }

  const rows = await query(
    "UPDATE handoff_tickets SET transfer_status = $2, updated_at = now() WHERE id = $1 RETURNING id",
    [id, transfer_status]
  );
  if (!rows.length) throw new HttpError(404, "Ticket not found.");

  return { ticket_id: id, transfer_status };
}

export async function listHandoffs() {
  const tickets = await query("SELECT * FROM handoff_tickets ORDER BY created_at DESC LIMIT 200");
  return { tickets };
}

// ---------- Call Logs & Telemetry ----------

export async function upsertCall(call = {}) {
  if (!call.call_id) throw new HttpError(400, "call_id required");

  await query(
    `INSERT INTO call_logs (
       call_id, channel, caller_number, customer_name, workflow, handoff_status,
       resolved, turn_count, p95_latency_ms, total_cost_usd, guard_blocks,
       turn_latencies_ms, transcript, tool_logs
     )
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     ON CONFLICT (call_id) DO UPDATE SET
       channel           = EXCLUDED.channel,
       caller_number     = EXCLUDED.caller_number,
       customer_name     = COALESCE(EXCLUDED.customer_name, call_logs.customer_name),
       workflow          = EXCLUDED.workflow,
       handoff_status    = COALESCE(EXCLUDED.handoff_status, call_logs.handoff_status),
       resolved          = EXCLUDED.resolved,
       turn_count        = EXCLUDED.turn_count,
       p95_latency_ms    = EXCLUDED.p95_latency_ms,
       total_cost_usd    = EXCLUDED.total_cost_usd,
       guard_blocks      = EXCLUDED.guard_blocks,
       turn_latencies_ms = EXCLUDED.turn_latencies_ms,
       transcript        = EXCLUDED.transcript,
       tool_logs         = EXCLUDED.tool_logs,
       updated_at        = now()`,
    [
      call.call_id,
      call.channel || "web",
      call.caller_number || null,
      call.customer_name || null,
      call.workflow || null,
      call.handoff_status || null,
      Boolean(call.resolved),
      call.turn_count || 0,
      call.p95_latency_ms || 0,
      call.total_cost_usd || 0,
      call.guard_blocks || 0,
      JSON.stringify(call.turn_latencies_ms || []),
      JSON.stringify(call.transcript || []),
      JSON.stringify(call.tool_logs || []),
    ]
  );

  return { status: "recorded", call_id: call.call_id };
}

export async function listCalls() {
  const calls = await query("SELECT * FROM call_logs ORDER BY updated_at DESC LIMIT 200");
  return { count: calls.length, calls };
}

// ---------- Dashboard KPIs & Audit Trail ----------

export async function stats() {
  const [callStats] = await query(`
    SELECT
      COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE channel = 'phone')::int AS phone,
      COUNT(*) FILTER (WHERE resolved)::int AS resolved,
      COALESCE(SUM(total_cost_usd), 0)::float AS cost,
      COALESCE(SUM(guard_blocks), 0)::int AS guard_blocks
    FROM call_logs
  `);

  const [latencyStats] = await query(`
    SELECT percentile_cont(0.95) WITHIN GROUP (ORDER BY v::float)::float AS p95
    FROM call_logs, jsonb_array_elements_text(turn_latencies_ms) v
  `);

  const [handoffStats] = await query(`
    SELECT
      COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE transfer_status = 'completed')::int AS ok,
      COUNT(*) FILTER (WHERE transfer_status IN ('completed', 'failed_callback_scheduled'))::int AS attempted
    FROM handoff_tickets
  `);

  const [apptStats] = await query(`
    SELECT
      COUNT(*) FILTER (WHERE status <> 'cancelled')::int AS active,
      COUNT(*)::int AS total
    FROM appointments
  `);

  const [slotStats] = await query(
    "SELECT COUNT(*)::int AS open FROM slots WHERE is_booked = false AND date_str >= $1",
    [todayStr()]
  );

  return {
    total_calls: callStats.total,
    phone_calls: callStats.phone,
    resolved_calls: callStats.resolved,
    task_completion_rate: callStats.total ? Number((callStats.resolved / callStats.total).toFixed(4)) : 0,
    p95_latency_ms: Number((latencyStats?.p95 || 0).toFixed(1)),
    total_cost_usd: Number(callStats.cost.toFixed(6)),
    cost_per_resolved_call_usd: callStats.resolved ? Number((callStats.cost / callStats.resolved).toFixed(6)) : 0,
    guard_blocks: callStats.guard_blocks,
    handoffs: handoffStats.total,
    transfer_success_rate: handoffStats.attempted ? Number((handoffStats.ok / handoffStats.attempted).toFixed(4)) : 0,
    appointments_active: apptStats.active,
    appointments_total: apptStats.total,
    open_slots: slotStats.open,
  };
}

export async function listAudit() {
  const events = await query("SELECT * FROM audit_log ORDER BY id DESC LIMIT 200");
  return { events };
}
