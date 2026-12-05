import * as svc from "./index.js";

export const MCP_TOOLS = [
  {
    name: "calendar_list_slots",
    description: "List open appointment slots (optionally by date_str YYYY-MM-DD and service_type).",
    inputSchema: { type: "object", properties: { date_str: { type: "string" }, service_type: { type: "string" }, limit: { type: "number" } } },
  },
  {
    name: "identity_start",
    description: "Check a caller's full_name, phone_number and date_of_birth (YYYY-MM-DD). Sends an SMS code when OTP is required.",
    inputSchema: {
      type: "object",
      properties: { full_name: { type: "string" }, phone_number: { type: "string" }, date_of_birth: { type: "string" } },
      required: ["full_name", "phone_number", "date_of_birth"],
    },
  },
  {
    name: "identity_confirm_otp",
    description: "Confirm the 6-digit SMS code. Returns a verification_token on success.",
    inputSchema: { type: "object", properties: { phone_number: { type: "string" }, code: { type: "string" } }, required: ["phone_number", "code"] },
  },
  {
    name: "booking_list_mine",
    description: "List the verified caller's active appointments.",
    inputSchema: { type: "object", properties: { verification_token: { type: "string" } }, required: ["verification_token"] },
  },
  {
    name: "booking_create",
    description: "Create an appointment. Existing patients must pass a verification_token.",
    inputSchema: {
      type: "object",
      properties: {
        slot_id: { type: "string" }, full_name: { type: "string" }, phone_number: { type: "string" },
        date_of_birth: { type: "string" }, verification_token: { type: "string" },
      },
      required: ["slot_id", "full_name", "phone_number"],
    },
  },
  {
    name: "booking_reschedule",
    description: "Move a verified caller's appointment to a new slot.",
    inputSchema: {
      type: "object",
      properties: { booking_id: { type: "string" }, new_slot_id: { type: "string" }, verification_token: { type: "string" } },
      required: ["booking_id", "new_slot_id", "verification_token"],
    },
  },
  {
    name: "booking_cancel",
    description: "Cancel a verified caller's appointment and release its slot.",
    inputSchema: {
      type: "object",
      properties: { booking_id: { type: "string" }, reason: { type: "string" }, verification_token: { type: "string" } },
      required: ["booking_id", "verification_token"],
    },
  },
  {
    name: "support_create_handoff_ticket",
    description: "Create a human handoff ticket with a call summary.",
    inputSchema: {
      type: "object",
      properties: {
        call_id: { type: "string" }, customer_phone: { type: "string" }, reason: { type: "string" },
        summary: { type: "string" }, transfer_status: { type: "string" },
      },
      required: ["call_id", "reason", "summary"],
    },
  },
  {
    name: "restaurant_check_availability",
    description: "Check available restaurant dining tables for party_size, ISO reservation_time, and optional zone ('indoor'|'patio').",
    inputSchema: {
      type: "object",
      properties: { party_size: { type: "number" }, reservation_time: { type: "string" }, zone: { type: "string" } },
      required: ["party_size", "reservation_time"],
    },
  },
  {
    name: "restaurant_create_booking",
    description: "Book a dining table in PostgreSQL.",
    inputSchema: {
      type: "object",
      properties: {
        table_id: { type: "number" }, customer_name: { type: "string" }, customer_phone: { type: "string" },
        party_size: { type: "number" }, reservation_time: { type: "string" }, special_requests: { type: "string" },
      },
      required: ["table_id", "customer_name", "customer_phone", "party_size", "reservation_time"],
    },
  },
  {
    name: "restaurant_cancel_booking",
    description: "Cancel a restaurant table booking by booking_id (e.g. TBL-1) and customer_phone.",
    inputSchema: {
      type: "object",
      properties: { booking_id: { type: "string" }, customer_phone: { type: "string" } },
      required: ["booking_id", "customer_phone"],
    },
  },
  {
    name: "restaurant_join_waitlist",
    description: "Add a guest to the restaurant waitlist when no tables are available; auto-notifies via SMS on cancellation.",
    inputSchema: {
      type: "object",
      properties: {
        customer_name: { type: "string" }, customer_phone: { type: "string" },
        party_size: { type: "number" }, preferred_time: { type: "string" }, zone: { type: "string" },
      },
      required: ["customer_name", "customer_phone", "party_size", "preferred_time"],
    },
  },
];

export const MCP_HANDLERS = {
  calendar_list_slots: svc.listSlots,
  identity_start: svc.identityStart,
  identity_confirm_otp: svc.identityConfirmOtp,
  booking_list_mine: svc.listMyBookings,
  booking_create: (a) => svc.createBooking(a, { type: "agent" }),
  booking_reschedule: (a) => svc.rescheduleBooking(a, { type: "agent" }),
  booking_cancel: (a) => svc.cancelBooking(a, { type: "agent" }),
  support_create_handoff_ticket: svc.createHandoff,
  restaurant_check_availability: svc.checkTableAvailability,
  restaurant_create_booking: svc.createTableBooking,
  restaurant_cancel_booking: svc.cancelTableBooking,
  restaurant_join_waitlist: svc.joinTableWaitlist,
};

/** JSON-RPC 2.0 dispatcher for Model Context Protocol tools/list + tools/call. */
export async function handleMcp(body = {}) {
  const { id = 1, method, params = {} } = body;
  if (method === "tools/list") return { jsonrpc: "2.0", id, result: { tools: MCP_TOOLS } };
  if (method === "tools/call") {
    const fn = MCP_HANDLERS[params.name];
    if (!fn) return { jsonrpc: "2.0", id, error: { code: -32601, message: `Unknown MCP tool: ${params.name}` } };
    try {
      const content = await fn(params.arguments || {});
      return { jsonrpc: "2.0", id, result: { isError: false, content } };
    } catch (e) {
      const status = e.status || 500;
      if (status >= 500) console.error("[mcp]", params.name, e);
      return { jsonrpc: "2.0", id, result: { isError: true, statusCode: status, content: { detail: e.detail || "Internal error" } } };
    }
  }
  return { jsonrpc: "2.0", id, error: { code: -32601, message: `Unsupported method: ${method}` } };
}
