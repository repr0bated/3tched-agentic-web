// 3tched signed statements: the hire flow's quote, acceptance and booking, each spoken by
// one container identity as canonical JSON text, so its text_hash pins every term.
//
// A statement is never trusted for what it says about itself: verifyStatement checks it
// against the speaker's own chain, with a perspective key pinned in advance.
import { IdentityClient } from "./identity.js";

export const QUOTE_VERSION = "3tched-quote/1";
export const ACCEPT_VERSION = "3tched-accept/1";
export const BOOKING_VERSION = "3tched-booking/1";

/** A reference the agents pass around in place of a statement: signed:<principal>:<seq>. */
export const REF_PATTERN = /^signed:([a-z0-9_-]{1,64}):([1-9][0-9]{0,15})$/;

/**
 * JSON with object keys sorted at every depth and no spaces, so equal statements have equal
 * bytes and equal text hashes.
 *
 * :param value: Plain JSON data.
 * :return: The canonical text.
 */
export function canonicalJson(value) {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  if (value && typeof value === "object") {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  if (typeof value === "number" && !Number.isSafeInteger(value)) {
    throw new Error("Statements hold whole numbers only.");
  }
  return JSON.stringify(value);
}

/** Cents as a decimal amount, such as 25500 as "255.00". */
export function money(cents) {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

/** The reference for a statement spoken at one chain event. */
export function refFor(principal, seq) {
  return `signed:${principal}:${seq}`;
}

/**
 * Read a reference.
 *
 * :return: {ok: true, principal, seq} or {ok: false, reason}.
 */
export function parseRef(ref) {
  const match = typeof ref === "string" && ref.match(REF_PATTERN);
  if (!match) {
    return { ok: false, reason: "That is not a reference to a signed statement (signed:<identity>:<event>)." };
  }
  return { ok: true, principal: match[1], seq: Number(match[2]) };
}

/**
 * The provider's quote, from its own price list.
 *
 * :param provider: The provider's principal.
 * :param service: One price list entry {id, name, unit_cents, currency, turnaround_working_days}.
 * :param quantity: How many items.
 * :return: The statement.
 */
export function quoteStatement(provider, service, quantity) {
  return {
    v: QUOTE_VERSION,
    provider,
    service: service.id,
    description: service.name,
    quantity,
    unit_price: money(service.unit_cents),
    total: money(service.unit_cents * quantity),
    currency: service.currency,
    turnaround_working_days: service.turnaround_working_days,
  };
}

/**
 * The buyer's acceptance of a verified quote. It names the quote by the provider's chain
 * event, so the buyer's chain records the provider's head as the buyer saw it.
 *
 * :param buyer: {principal, perspective_key} of the buyer.
 * :param provider: {principal, perspective_key} of the provider.
 * :param quote: {seq, event_hash, text_hash, terms} of the verified quote.
 * :return: The statement.
 */
export function acceptanceStatement(buyer, provider, quote) {
  return {
    v: ACCEPT_VERSION,
    buyer: buyer.principal,
    buyer_key: buyer.perspective_key,
    provider: provider.principal,
    provider_key: provider.perspective_key,
    quote: {
      seq: quote.seq,
      event_hash: quote.event_hash,
      text_hash: quote.text_hash,
      terms: quote.terms,
    },
  };
}

/**
 * The provider's booking: its promise to deliver, naming the buyer's acceptance by the
 * buyer's chain event.
 *
 * :param provider: The provider's principal.
 * :param acceptance: The verified acceptance statement.
 * :param acceptanceEvent: {seq, event_hash} of the buyer's event that recorded it.
 * :param readyBy: The promised date, YYYY-MM-DD.
 * :return: The statement.
 */
export function bookingStatement(provider, acceptance, acceptanceEvent, readyBy) {
  return {
    v: BOOKING_VERSION,
    provider,
    buyer: acceptance.buyer,
    booking: `NG-${acceptance.quote.seq}`,
    quote: { seq: acceptance.quote.seq, event_hash: acceptance.quote.event_hash },
    acceptance: { seq: acceptanceEvent.seq, event_hash: acceptanceEvent.event_hash },
    terms: acceptance.quote.terms,
    ready_by: readyBy,
  };
}

/** A date some working days (Monday to Friday) after another, as YYYY-MM-DD in UTC. */
export function addWorkingDays(date, days) {
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  let left = days;
  while (left > 0) {
    day.setUTCDate(day.getUTCDate() + 1);
    if (day.getUTCDay() !== 0 && day.getUTCDay() !== 6) {
      left -= 1;
    }
  }
  return day.toISOString().slice(0, 10);
}

const REQUIRED = {
  [QUOTE_VERSION]: ["provider", "service", "description", "quantity", "unit_price", "total", "currency", "turnaround_working_days"],
  [ACCEPT_VERSION]: ["buyer", "buyer_key", "provider", "provider_key", "quote"],
  [BOOKING_VERSION]: ["provider", "buyer", "booking", "quote", "acceptance", "terms", "ready_by"],
};

/**
 * Parse a statement's text. The text must be the statement's own canonical form, so no
 * two texts carry the same terms.
 *
 * :return: {ok: true, statement} or {ok: false, reason}.
 */
export function readStatement(text) {
  let statement;
  try {
    statement = JSON.parse(text);
  } catch {
    return { ok: false, reason: "The statement is not JSON." };
  }
  const required = statement && REQUIRED[statement.v];
  if (!required) {
    return { ok: false, reason: "The statement is not a quote, acceptance or booking." };
  }
  if (required.some((field) => statement[field] === undefined)) {
    return { ok: false, reason: `The ${statement.v} statement is missing a field.` };
  }
  if (canonicalJson(statement) !== text) {
    return { ok: false, reason: "The statement is not in canonical form." };
  }
  return { ok: true, statement };
}

/** One plain sentence for a statement, for the chat and the desktop. */
export function summarize(statement) {
  const terms = statement.v === QUOTE_VERSION ? statement : statement.terms || statement.quote?.terms;
  const work = terms ? `${terms.quantity} × ${terms.description}, ${terms.total} ${terms.currency}` : "";
  if (statement.v === QUOTE_VERSION) {
    return `Quote: ${work}, ready ${terms.turnaround_working_days} working days after booking.`;
  }
  if (statement.v === ACCEPT_VERSION) {
    return `Accepted ${statement.provider}'s quote at its chain event ${statement.quote.seq}: ${work}.`;
  }
  return `Booking ${statement.booking}: ${work}, ready by ${statement.ready_by}.`;
}

/**
 * Verify a statement against its speaker's chain, with the speaker's perspective key
 * pinned in advance.
 *
 * :param pin: {principal, perspective_key} the caller already trusts; perspective_key may
 *   be absent only for the page's own identity, whose site names its principal.
 * :param base: The speaker's door base URL.
 * :param signed: {envelope, text}.
 * :param options: {fetch, witness, client} as for IdentityClient; client reuses one.
 * :return: {ok: true, statement, seq, eventHash, textHash, binding} or {ok: false, reason}.
 */
export async function verifyStatement(pin, base, signed, { fetch, witness, client } = {}) {
  if (!signed || typeof signed.text !== "string" || !signed.envelope) {
    return { ok: false, reason: "No signed statement came with the result." };
  }
  const read = readStatement(signed.text);
  if (!read.ok) {
    return read;
  }
  const speaker = client || new IdentityClient(base, { fetch, witness, principal: pin.principal });
  if (!speaker.binding) {
    const loaded = await speaker.load();
    if (!loaded.ok) {
      return loaded;
    }
  }
  if (speaker.binding.principal !== pin.principal) {
    return { ok: false, reason: `Expected ${pin.principal}, but the container is ${speaker.binding.principal}.` };
  }
  if (pin.perspective_key && speaker.binding.perspective_key !== pin.perspective_key) {
    return { ok: false, reason: `${pin.principal} answers with a perspective key other than the one pinned for it.` };
  }
  const accepted = await speaker.accept(signed.envelope, signed.text);
  if (!accepted.ok) {
    return accepted;
  }
  const speakerField = read.statement.v === ACCEPT_VERSION ? "buyer" : "provider";
  if (read.statement[speakerField] !== pin.principal) {
    return { ok: false, reason: `The statement says it is from ${read.statement[speakerField]}, but ${pin.principal} signed it.` };
  }
  if (read.statement.v === ACCEPT_VERSION && read.statement.buyer_key !== speaker.binding.perspective_key) {
    return { ok: false, reason: "The acceptance names a buyer key other than the one that signed it." };
  }
  return {
    ok: true,
    statement: read.statement,
    seq: accepted.seq,
    eventHash: accepted.eventHash,
    textHash: signed.envelope.text_hash,
    binding: speaker.binding,
  };
}
