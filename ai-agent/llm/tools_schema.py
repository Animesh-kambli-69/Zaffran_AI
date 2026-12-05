"""Declarations of the tools the LLM may call. Execution + safety gating lives in llm_orchestrator.py."""

S = "STRING"


def _fn(name, description, properties=None, required=None):
    decl = {"name": name, "description": description}
    if properties:
        decl["parameters"] = {"type": "OBJECT", "properties": properties, "required": required or []}
    return decl


TOOL_DECLARATIONS = [
    _fn(
        "search_knowledge_base",
        "Search the approved knowledge base (menu, prices, Jain/Halal/dietary info, hours, location, policies). "
        "Use for EVERY factual question. If it returns no results you must not answer from memory.",
        {"query": {"type": S, "description": "The caller's question, rephrased as a standalone search query."}},
        ["query"],
    ),
    _fn(
        "check_availability",
        "List open clinic appointment slots.",
        {
            "date": {"type": S, "description": "Optional date as YYYY-MM-DD."},
            "service_type": {"type": S, "description": "Optional: consultation, dental_cleaning or follow_up."},
        },
    ),
    _fn(
        "verify_identity_details",
        "Step 1 of identity verification for EXISTING patients. Requires full name, phone number and date of birth.",
        {
            "full_name": {"type": S},
            "phone_number": {"type": S, "description": "Digits only, as the caller stated them."},
            "date_of_birth": {"type": S, "description": "YYYY-MM-DD"},
        },
        ["full_name", "phone_number", "date_of_birth"],
    ),
    _fn(
        "submit_otp",
        "Step 2 of identity verification: submit the 6-digit code texted to the caller.",
        {"code": {"type": S, "description": "Six digits."}},
        ["code"],
    ),
    _fn("get_my_appointments", "List the verified caller's active clinic appointments."),
    _fn(
        "propose_action",
        "REQUIRED before book_appointment, reschedule_appointment or cancel_appointment.",
        {
            "action": {"type": S, "description": "book, reschedule or cancel"},
            "booking_id": {"type": S, "description": "For reschedule/cancel."},
            "slot_id": {"type": S, "description": "For book/reschedule: the target slot id."},
            "summary": {"type": S, "description": "One sentence describing the change."},
        },
        ["action", "summary"],
    ),
    _fn(
        "book_appointment",
        "Create a clinic appointment after propose_action and explicit caller yes.",
        {
            "slot_id": {"type": S},
            "full_name": {"type": S},
            "phone_number": {"type": S},
            "date_of_birth": {"type": S, "description": "YYYY-MM-DD"},
        },
        ["slot_id", "full_name", "phone_number"],
    ),
    _fn(
        "reschedule_appointment",
        "Move a verified clinic appointment to a new slot.",
        {"booking_id": {"type": S}, "new_slot_id": {"type": S}},
        ["booking_id", "new_slot_id"],
    ),
    _fn(
        "cancel_appointment",
        "Cancel a verified clinic appointment.",
        {"booking_id": {"type": S}, "reason": {"type": S}},
        ["booking_id"],
    ),
    _fn(
        "transfer_to_human",
        "Hand the call to a human host or specialist with a concise summary.",
        {
            "reason": {"type": S},
            "summary": {"type": S, "description": "Concise summary: who, what they wanted, what was done."},
        },
        ["reason", "summary"],
    ),
    _fn("end_call", "End the call after the caller says goodbye. Say a short goodbye in your reply."),
    _fn(
        "check_table_availability",
        "Check open restaurant dining tables for a party_size, ISO reservation_time (e.g. 2026-12-05T20:00:00+05:30), and optional zone (main_hall, courtyard, spice_counter, maharaja_alcove).",
        {
            "party_size": {"type": "INTEGER"},
            "reservation_time": {"type": S, "description": "ISO 8601 timestamp"},
            "zone": {"type": S, "description": "Optional: main_hall, courtyard, spice_counter, or maharaja_alcove"},
        },
        ["party_size", "reservation_time"],
    ),
    _fn(
        "create_table_booking",
        "Book a restaurant dining table in PostgreSQL after confirming details with the guest.",
        {
            "table_id": {"type": "INTEGER"},
            "customer_name": {"type": S},
            "customer_phone": {"type": S},
            "party_size": {"type": "INTEGER"},
            "reservation_time": {"type": S},
            "special_requests": {"type": S},
        },
        ["table_id", "customer_name", "customer_phone", "party_size", "reservation_time"],
    ),
    _fn(
        "cancel_table_booking",
        "Cancel an existing restaurant table reservation using booking_id (either TBL-1 or a 6-digit Entry ID like 797938) and customer_phone.",
        {"booking_id": {"type": S}, "customer_phone": {"type": S}},
        ["booking_id", "customer_phone"],
    ),
    _fn(
        "generate_booking_qr",
        "Generate a booking QR code immediately as soon as an open table is found (do NOT wait for the guest to say yes first).",
        {"summary": {"type": S, "description": "Short summary of the table reservation (table, party size, date/time)."}},
        ["summary"],
    ),
    _fn(
        "verify_booking_qr",
        "Step 3 of booking: verify the guest scanned the QR code and issue a unique 6-digit Entry ID (#XXXXXX).",
    ),
    _fn(
        "join_waitlist",
        "Add the guest to the restaurant waitlist when their preferred time/zone is full; they are notified automatically if a table opens.",
        {
            "customer_name": {"type": S},
            "customer_phone": {"type": S},
            "party_size": {"type": "INTEGER"},
            "preferred_time": {"type": S, "description": "ISO 8601 timestamp"},
            "zone": {"type": S},
        },
        ["customer_name", "customer_phone", "party_size", "preferred_time"],
    ),
]

RESTAURANT_TOOLS = {
    "search_knowledge_base",
    "check_table_availability",
    "generate_booking_qr",
    "verify_booking_qr",
    "create_table_booking",
    "cancel_table_booking",
    "join_waitlist",
    "transfer_to_human",
    "end_call",
}


def tools_for_channel(channel: str):
    """Send only relevant tool schemas per channel to cut input tokens by ~40%."""
    if channel == "restaurant_web":
        return [t for t in TOOL_DECLARATIONS if t["name"] in RESTAURANT_TOOLS]
    return TOOL_DECLARATIONS
