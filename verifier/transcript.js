// A signed transcript: everything needed to check, with no server, that each answer was
// spoken by an identity. It holds the binding, the identity's chain from genesis up to the
// last answer, and each answer with its envelope. If a container is down during judging,
// a saved transcript still verifies.
import { GENESIS_HASH, verifyBinding, verifyBound, verifyChain, verifyRecorded } from "./verify.js";

export const TRANSCRIPT_VERSION = "3tched-transcript/1";

/**
 * Build a transcript from what an IdentityClient verified.
 *
 * :param binding: The identity's binding.
 * :param events: The identity's raw events from genesis, as the door serves them.
 * :param answers: [{envelope, text}] in the order they were spoken.
 * :return: The transcript object.
 */
export function makeTranscript(binding, events, answers) {
  const last = Math.max(0, ...answers.map((a) => a.envelope.seq));
  return {
    v: TRANSCRIPT_VERSION,
    binding,
    events: events.filter((e) => e.event_id <= last),
    answers: answers.map(({ envelope, text }) => ({ envelope, text })),
  };
}

/**
 * Check a transcript with no network: the binding, every chain link from genesis, the bind
 * event, and for each answer its signature, its text and the event that recorded it.
 *
 * :param transcript: A transcript from makeTranscript, as parsed JSON.
 * :return: {ok: true, answers: [{seq, ok: true}]} or {ok: false, reason, answers}.
 */
export async function verifyTranscript(transcript) {
  if (!transcript || transcript.v !== TRANSCRIPT_VERSION) {
    return { ok: false, reason: "This is not a 3tched transcript.", answers: [] };
  }
  const bound = await verifyBinding(transcript.binding);
  if (!bound.ok) {
    return { ok: false, reason: `The binding does not verify: ${bound.reason}`, answers: [] };
  }
  const chain = verifyChain(transcript.events || [], GENESIS_HASH);
  if (!chain.ok) {
    return { ok: false, reason: `The chain does not verify: ${chain.reason}`, answers: [] };
  }
  const first = chain.parsed[0];
  const binding = transcript.binding;
  if (!first || first.op?.custom !== "bind" || first.input_payload?.perspective_key !== binding.perspective_key
      || first.input_payload?.wg_public_key !== binding.wg_public_key || first.actor_id !== binding.principal) {
    return { ok: false, reason: "The chain's first event does not record this binding.", answers: [] };
  }
  const answers = [];
  for (const { envelope, text } of transcript.answers || []) {
    const signed = await verifyBound(envelope, binding, text);
    const event = chain.parsed.find((e) => e.event_id === envelope?.seq);
    const recorded = signed.ok ? verifyRecorded(envelope, event) : signed;
    answers.push(recorded.ok ? { seq: envelope.seq, ok: true } : { seq: envelope?.seq ?? null, ok: false, reason: recorded.reason });
  }
  const bad = answers.find((a) => !a.ok);
  return bad
    ? { ok: false, reason: `Answer at event ${bad.seq}: ${bad.reason}`, answers }
    : { ok: true, answers, head: chain.head };
}
