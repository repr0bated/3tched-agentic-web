// Northgate Calibration Lab identity site (skeleton).
// The page reads its identity card from ./identity/card.json. In later steps the card
// and the chain head come from the container through the door; until then the page says
// plainly that nothing is connected and never shows a key, seal or head it has not read.

/** The page object shared by the page script, site.js and site-actions.js. */
export class App {
  static page = null;

  constructor() {
    this.card = null;
    this.loadError = null;
  }

  /** Load the identity card that this site publishes. */
  async load() {
    try {
      const response = await fetch(new URL("./identity/card.json", import.meta.url));
      if (!response.ok) {
        throw new Error(`card returned HTTP ${response.status}`);
      }
      this.card = await response.json();
    } catch (error) {
      this.loadError = String(error.message || error);
    }
    this.render();
  }

  /**
   * Use a card that was read some other way, such as from a test fixture.
   *
   * :param card: The identity card as published.
   */
  useCard(card) {
    this.card = structuredClone(card);
    this.loadError = null;
    this.render();
  }

  /**
   * Return what this page knows about its identity.
   *
   * :return: {ok: true, card} or {ok: false, reason}.
   */
  getIdentity() {
    if (this.card) {
      return { ok: true, card: structuredClone(this.card) };
    }
    return { ok: false, reason: this.loadError || "The identity card has not loaded yet." };
  }

  /** Show the card in the page. */
  render() {
    const target = typeof document !== "undefined" ? document.querySelector("#identity-card") : null;
    if (!target) {
      return;
    }
    if (!this.card) {
      target.textContent = `Identity card unavailable: ${this.loadError || "loading"}`;
      return;
    }
    // One text block: the card is shown as text, never parsed as HTML.
    target.textContent = [
      ["Identity", this.card.display_name],
      ["Principal", this.card.principal],
      ["Status", this.card.status],
      ["Note", this.card.note],
    ].map(([label, value]) => `${label}: ${value}`).join("\n");
  }
}

App.page = new App();
if (typeof document !== "undefined") {
  App.page.load();
}
