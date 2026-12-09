// The booking this lab shares with its buyer sites: a write, made in a window on this site
// where the visitor sees what the lab will promise. The buyer's signed acceptance arrives
// attached by the buyer's page; this window checks it on the buyer's chain and against the
// quote on this lab's own chain before it shows anything, then signs the booking.
import { book, checkAcceptance } from "../identity/hire.js";
import { attachedStatement } from "../identity/ledger.js";
import { addWorkingDays } from "../identity/statements.js";

export class BookWindow {
  static SITE_NAME = "Northgate Calibration Lab";
  static CONFIRM_LABEL = "Book this calibration";

  /**
   * Describe the shared write.
   *
   * :param buyers: identity/buyers.json's buyers.
   * :param ownClient: Returns this lab's IdentityClient.
   * :return: The action definition.
   */
  static definition(buyers, ownClient) {
    return {
      name: "book_job",
      description: "Book a calibration the buyer has accepted. Call it only after the buyer's own site signed an acceptance and the visitor asked to book. Pass the acceptance's ref exactly as the buyer's site returned it (such as signed:caller:12); the buyer's page attaches the signed acceptance. A window opens on this lab's site where the visitor checks the booking; never ask for names or contact details. Returns the booking reference, the promised date and ref of the lab's signed booking, or ok false with the lab's reason.",
      effect: "irreversible",
      availability: "bridge",
      callerOrigins: [...new Set(buyers.map((buyer) => buyer.origin))],
      confirmsInWindow: true,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["acceptance"],
        properties: {
          acceptance: {
            type: "string",
            minLength: 1,
            maxLength: 20000,
            description: "The ref of the buyer's signed acceptance, such as signed:caller:12.",
          },
        },
      },
      execute: (args, context) => BookWindow.start(args, context, { buyers, ownClient }),
    };
  }

  /**
   * Check the request, with no page involved.
   *
   * :param args: {acceptance}.
   * :param context: The bridge's call details, with the caller's origin.
   * :param options: {buyers, ownClient, fetch, witness}.
   * :return: {ok: true, own, checked, buyer, lines} or {ok: false, reason}.
   */
  static async prepare(args, context, { buyers, ownClient, fetch, witness }) {
    const buyer = buyers.find((entry) => entry.origin === context?.callerOrigin);
    if (!buyer) {
      return { ok: false, reason: "This lab takes bookings only from the buyer sites it knows." };
    }
    const attached = attachedStatement(args.acceptance);
    if (!attached.ok) {
      return attached;
    }
    const own = await ownClient();
    const checked = await checkAcceptance(own, { pin: { principal: buyer.principal }, base: buyer.base }, attached.signed, { fetch, witness });
    if (!checked.ok) {
      return checked;
    }
    const terms = checked.acceptance.quote.terms;
    const lines = [
      `${terms.quantity} × ${terms.description}, ${terms.total} ${terms.currency} (${terms.unit_price} each).`,
      `Quoted by this lab at its chain event ${checked.acceptance.quote.seq}, and accepted by ${buyer.label} at its chain event ${checked.acceptanceEvent.seq}. Both verified in this window.`,
      `If you book now, the lab promises the work ready by ${addWorkingDays(new Date(), terms.turnaround_working_days)}.`,
    ];
    return { ok: true, own, checked, buyer, lines };
  }

  /**
   * Check the request, then ask the visitor in this window.
   *
   * :return: A refusal now, or a promise of the booking or the visitor's cancel.
   */
  static async start(args, context, options) {
    const state = await BookWindow.prepare(args, context, options);
    if (!state.ok) {
      return state;
    }
    state.caller = BookWindow.hostOf(context?.callerOrigin);
    return new Promise((resolve) => BookWindow.showForm(state, resolve));
  }

  /**
   * Sign the booking.
   *
   * :param state: prepare()'s result.
   * :return: The booking result for the calling assistant.
   */
  static async confirm(state) {
    const booked = await book(state.own, state.checked);
    if (!booked.ok) {
      return booked;
    }
    return { ...booked, note: "Booked. The visitor confirmed in the lab's window, which has now closed." };
  }

  /** Show what the lab will promise, with Book and Cancel. */
  static showForm(state, resolve) {
    document.title = BookWindow.SITE_NAME;
    const sheet = document.createElement("link");
    sheet.rel = "stylesheet";
    sheet.href = new URL("../styles.css", import.meta.url).href;
    document.head.append(sheet);
    const header = document.createElement("header");
    header.append(BookWindow.element("span", BookWindow.SITE_NAME, "brand"));
    const box = BookWindow.element("main", "");
    const intro = BookWindow.element("section", "", "intro");
    intro.append(
      BookWindow.element("h1", "Book this calibration"),
      BookWindow.element("p", `The assistant on ${state.caller} asked this lab to book the job below. When you book, the lab signs the booking on its own chain and the chat gets its reference.`),
    );
    const card = BookWindow.element("section", "", "panel");
    card.setAttribute("aria-label", "What you are booking");
    for (const line of state.lines) {
      card.append(BookWindow.element("p", line));
    }
    const confirmButton = BookWindow.element("button", BookWindow.CONFIRM_LABEL);
    const cancelButton = BookWindow.element("button", "Cancel", "secondary");
    const actions = BookWindow.element("div", "", "actions");
    actions.append(confirmButton, cancelButton);
    let done = false;
    confirmButton.addEventListener("click", async () => {
      if (done) {
        return;
      }
      done = true;
      confirmButton.disabled = true;
      cancelButton.disabled = true;
      const result = await BookWindow.confirm(state);
      box.replaceChildren(BookWindow.element("section", result.ok
        ? `Booked: ${result.booking}, ready by ${result.ready_by}. This window closes now.`
        : `Not booked: ${result.reason}`, "panel"));
      resolve(result);
    });
    cancelButton.addEventListener("click", () => {
      if (done) {
        return;
      }
      done = true;
      box.replaceChildren(BookWindow.element("section", `Nothing was booked. This window closes now, and the chat on ${state.caller} carries on.`, "panel"));
      resolve({ ok: false, reason: "The visitor cancelled in the lab's window. Nothing was booked." });
    });
    box.append(intro, card, actions);
    document.body.append(header, box);
    confirmButton.focus();
  }

  static hostOf(origin) {
    try {
      return new URL(origin).host;
    } catch {
      return "another site";
    }
  }

  static element(tag, text, className = "") {
    const element = document.createElement(tag);
    element.textContent = text;
    if (className) {
      element.className = className;
    }
    return element;
  }
}
