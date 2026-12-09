// The hire flow, one function per party: the provider quotes, the buyer accepts, the
// provider books. Each signs its own statement through its own container, and each checks
// the other's statement on the other's chain before it answers.
import { keccakHex } from "./verify.js";
import {
  acceptanceStatement,
  addWorkingDays,
  bookingStatement,
  canonicalJson,
  quoteStatement,
  readStatement,
  refFor,
  summarize,
  verifyStatement,
  QUOTE_VERSION,
} from "./statements.js";

function fail(reason) {
  return { ok: false, reason };
}

/** What every step returns: the reference the agents pass on, and the signed statement. */
function signedResult(spoken, principal, statement, extra = {}) {
  return {
    ok: true,
    ref: refFor(principal, spoken.seq),
    summary: summarize(statement),
    ...extra,
    statement: { envelope: spoken.envelope, text: spoken.text },
  };
}

/**
 * The provider prices a job from its own list and signs the quote.
 *
 * :param client: The provider's IdentityClient on its own origin.
 * :param services: The price list entries.
 * :param serviceId: Which service.
 * :param quantity: How many items.
 * :return: {ok, ref, summary, quote, statement} or a refusal.
 */
export async function issueQuote(client, services, serviceId, quantity) {
  const service = services.find((entry) => entry.id === serviceId);
  if (!service) {
    return fail(`There is no service called ${serviceId}.`);
  }
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > (service.max_quantity || 50)) {
    return fail(`Quantity must be between 1 and ${service.max_quantity || 50}.`);
  }
  if (!client.binding) {
    const loaded = await client.load();
    if (!loaded.ok) {
      return loaded;
    }
  }
  const quote = quoteStatement(client.binding.principal, service, quantity);
  const spoken = await client.speak(canonicalJson(quote));
  if (!spoken.ok) {
    return spoken;
  }
  return signedResult(spoken, client.binding.principal, quote, { quote });
}

/**
 * The buyer accepts a quote it saw this session: it verifies the quote on the provider's
 * chain against the pinned key, then signs an acceptance that names the quote's event.
 *
 * :param buyer: The buyer's IdentityClient on its own origin.
 * :param provider: {pin: {principal, perspective_key}, base, client?} for the provider.
 * :param signedQuote: {envelope, text} the provider returned.
 * :param options: {fetch, witness} for the provider's client.
 * :return: {ok, ref, summary, statement} or a refusal.
 */
export async function acceptQuote(buyer, provider, signedQuote, options = {}) {
  const quote = await verifyStatement(provider.pin, provider.base, signedQuote, { ...options, client: provider.client });
  if (!quote.ok) {
    return fail(`The quote did not verify: ${quote.reason}`);
  }
  if (quote.statement.v !== QUOTE_VERSION) {
    return fail("That reference is not a quote.");
  }
  if (!buyer.binding) {
    const loaded = await buyer.load();
    if (!loaded.ok) {
      return loaded;
    }
  }
  const acceptance = acceptanceStatement(
    buyer.binding,
    quote.binding,
    { seq: quote.seq, event_hash: quote.eventHash, text_hash: quote.textHash, terms: quote.statement },
  );
  const spoken = await buyer.speak(canonicalJson(acceptance));
  if (!spoken.ok) {
    return spoken;
  }
  return signedResult(spoken, buyer.binding.principal, acceptance);
}

/**
 * The provider checks a buyer's acceptance before it books: the buyer signed it on its own
 * chain, and it accepts a quote this provider signed, at the event and with the exact terms
 * this provider's own chain records.
 *
 * :param own: The provider's IdentityClient on its own origin.
 * :param buyer: {pin, base, client?} for the buyer the caller's origin maps to.
 * :param signedAcceptance: {envelope, text} of the acceptance.
 * :param options: {fetch, witness} for the buyer's client.
 * :return: {ok, acceptance, acceptanceEvent, summary} or a refusal.
 */
export async function checkAcceptance(own, buyer, signedAcceptance, options = {}) {
  const accepted = await verifyStatement(buyer.pin, buyer.base, signedAcceptance, { ...options, client: buyer.client });
  if (!accepted.ok) {
    return fail(`The acceptance did not verify: ${accepted.reason}`);
  }
  const acceptance = accepted.statement;
  if (acceptance.v !== "3tched-accept/1") {
    return fail("That reference is not an acceptance.");
  }
  const loaded = await own.load();
  if (!loaded.ok) {
    return loaded;
  }
  if (acceptance.provider !== loaded.binding.principal || acceptance.provider_key !== loaded.binding.perspective_key) {
    return fail("The acceptance is addressed to another identity.");
  }
  const event = loaded.events.find((e) => e.event_id === acceptance.quote.seq);
  const terms = acceptance.quote.terms;
  if (
    !event
    || event.op?.custom !== "speak"
    || event.event_hash !== acceptance.quote.event_hash
    || event.input_payload?.text_hash !== acceptance.quote.text_hash
    || readStatement(canonicalJson(terms)).statement?.v !== QUOTE_VERSION
    || keccakHex(canonicalJson(terms)) !== acceptance.quote.text_hash
  ) {
    return fail(`My chain has no quote at event ${acceptance.quote.seq} with these terms.`);
  }
  if (terms.provider !== loaded.binding.principal) {
    return fail("The accepted terms name another provider.");
  }
  return {
    ok: true,
    acceptance,
    acceptanceEvent: { seq: accepted.seq, event_hash: accepted.eventHash },
    summary: summarize(acceptance),
  };
}

/**
 * The provider books a checked acceptance and signs its promise.
 *
 * :param own: The provider's IdentityClient.
 * :param checked: The result of checkAcceptance.
 * :param now: The booking time.
 * :return: {ok, ref, booking, ready_by, summary, statement} or a refusal.
 */
export async function book(own, checked, now = new Date()) {
  const readyBy = addWorkingDays(now, checked.acceptance.quote.terms.turnaround_working_days);
  const booking = bookingStatement(own.binding.principal, checked.acceptance, checked.acceptanceEvent, readyBy);
  const spoken = await own.speak(canonicalJson(booking));
  if (!spoken.ok) {
    return spoken;
  }
  return signedResult(spoken, own.binding.principal, booking, { booking: booking.booking, ready_by: readyBy });
}

/**
 * The buyer's page action: accept a quote this page holds by reference.
 *
 * :param ledger: The page's StatementLedger.
 * :param buyer: The buyer's IdentityClient.
 * :param ref: signed:<provider>:<seq> of the quote.
 * :return: acceptQuote()'s result, or a refusal.
 */
export async function acceptHeldQuote(ledger, buyer, ref) {
  const held = await ledger.resolve(ref);
  if (!held.ok) {
    return held;
  }
  const identity = ledger.identityFor(held.base);
  if (identity.own) {
    return fail("That is this site's own statement, not a provider's quote.");
  }
  return acceptQuote(buyer, { pin: identity.pin, base: identity.base, client: ledger.clientFor(identity) }, held.signed);
}
