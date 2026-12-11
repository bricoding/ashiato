// On hold (SPEC.md D57): `ashi-confirm`, the passkey confirm step, is not in the main entry. It still works and is kept; import
// `@ashiato/elements/on-hold` to use it.
import type { ChangeRecord } from "@ashiato/core";
import { subscribe } from "./connect.js";
import type { Binding, ConfirmOptions, LedgerSource, PasskeyRequestOptions } from "./connect.js";
import { setState } from "./states.js";

const css = String.raw;

const EVENTS = ["change", "batchstart", "batchend"] as const;
const UNDECIDED = new Set(["pending", "failed", "confirming"]);
const DECIDED = new Set(["confirmed", "declined", "expired"]);

type Text = Required<Omit<ConfirmOptions, "passkey">>;

const OUTCOME_TEXT: Partial<Record<ChangeRecord["status"], string>> = {
  confirmed: "Done.",
  declined: "You declined. Nothing was done, and the agent has been told.",
  expired: "This expired before it was confirmed. Nothing was done.",
};

/** Generic defaults. A site replaces them through `connect(ledger, { confirm: { … } })`. */
export const DEFAULT_CONFIRM_TEXT: Text = {
  title: (r) => `Confirm: ${r.summary}`,
  summary: (r) => `${r.afterText ? `${r.afterText}. ` : ""}Prepared by ${r.actor.name} for “${r.intent}”.`,
  items: () => [],
  actionLabel: () => "Confirm",
  verifyNote: "Verify it's you with your passkey. Your agent can't do this step for you.",
  outcome: (r) => OUTCOME_TEXT[r.status] ?? "",
  nothing: {
    title: "Nothing to confirm here",
    text: "There's nothing waiting for you at this link. It may be decided already, or it may not be yours. Nothing was done.",
  },
};

const CSS = css`
  :host {
    display: block;
    font-family: var(--ashi-font, system-ui, -apple-system, "Segoe UI", sans-serif);
    color: var(--ashi-panel-text, #eee9de);
  }
  :host([hidden]),
  [hidden] {
    display: none !important;
  }
  .panel {
    border: 2px solid var(--ashi-gate-ink, #e5645a);
    border-radius: calc(var(--ashi-radius, 6px) + 4px);
    background: var(--ashi-panel-surface, #0e1314);
    padding: 14px 16px;
    display: grid;
    gap: 10px;
  }
  .panel:focus,
  .note:focus,
  .error:focus,
  .failed:focus {
    outline: 2px solid var(--ashi-gate-ink, #e5645a);
    outline-offset: 3px;
  }
  .kicker {
    display: inline-flex;
    gap: 6px;
    align-items: center;
    font-size: 12px;
    font-weight: 600;
    color: var(--ashi-gate-ink, #e5645a);
  }
  .kicker::before {
    content: "";
    width: 8px;
    height: 8px;
    border: 2px solid currentColor;
  }
  h3 {
    margin: 0;
    font-size: 17px;
  }
  .sum {
    font-size: 14px;
    color: var(--ashi-panel-muted, #93a3a0);
    margin: 0;
  }
  .items {
    font-size: 14px;
    margin: 0;
    padding-inline-start: 20px;
    list-style: disc;
    display: grid;
    gap: 2px;
  }
  .verify {
    border: 1px dashed var(--ashi-panel-border, #263032);
    border-radius: var(--ashi-radius, 6px);
    padding: 10px;
    font-size: 13.5px;
    display: grid;
    gap: 8px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  button {
    font-family: var(--ashi-font, system-ui, -apple-system, "Segoe UI", sans-serif);
    font-size: 14px;
    font-weight: 600;
    padding: 8px 14px;
    border-radius: var(--ashi-radius, 6px);
    border: 1px solid var(--ashi-panel-muted, #93a3a0);
    background: var(--ashi-panel-surface, #0e1314);
    color: var(--ashi-panel-text, #eee9de);
    cursor: pointer;
  }
  button.go {
    border: 2px solid var(--ashi-gate-ink, #e5645a);
    color: var(--ashi-gate-ink, #e5645a);
  }
  button:focus-visible {
    outline: 2px solid var(--ashi-focus, #eee9de);
    outline-offset: 2px;
  }
  button:disabled {
    cursor: default;
    opacity: 0.6;
  }
  .done,
  .error,
  .note {
    font-size: 14px;
    margin: 0;
  }
  .error {
    font-weight: 600;
    color: var(--ashi-gate-ink, #e5645a);
  }
`;

let sheet: CSSStyleSheet | undefined;

const styles = () => {
  if (!sheet) {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
  }

  return sheet;
};

/** What the person reads before approving: if it changes, the passkey no longer approves what they saw. */
const textKey = (v: View): string => JSON.stringify([v.title, v.summary, v.items, v.actionLabel, v.verifyNote]);

/** Everything the site's text says about one record, checked: strings, and a list of strings. */
interface View {
  title: string;
  summary: string;
  items: readonly string[];
  actionLabel: string;
  verifyNote: string;
  outcome: string;
}

const CANT_SHOW = "The details of this couldn't be shown, so it can't be confirmed here.";

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- the site's text callbacks return untrusted values
const str = (v: unknown, what: string): string => {
  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- checking an untrusted value from the site's text callbacks
  if (typeof v !== "string") throw new TypeError(`${what} must be a string, not ${v === null ? "null" : typeof v}`);

  return v;
};

/* ---------- WebAuthn helpers ---------- */

const toB64u = (buf: ArrayBuffer | ArrayBufferView): string => {
  const bytes =
    buf instanceof ArrayBuffer ? new Uint8Array(buf) : new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);

  let s = "";

  for (const b of bytes) s += String.fromCharCode(b);

  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const fromB64u = (s: string): Uint8Array<ArrayBuffer> => {
  const bin = atob(
    s
      .replace(/-/g, "+")
      .replace(/_/g, "/")
      .padEnd(Math.ceil(s.length / 4) * 4, "="),
  );

  const out = new Uint8Array(bin.length);

  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);

  return out;
};

// oxlint-disable-next-line anti-slop/no-runtime-typeof -- narrows a `string | BufferSource` union the site supplies
const bytes = (v: string | BufferSource): BufferSource => (typeof v === "string" ? fromB64u(v) : v);

/** The site's options as the browser takes them, with user verification always required. */
function requestOptions(o: PasskeyRequestOptions): PublicKeyCredentialRequestOptions {
  const { challenge, allowCredentials, ...rest } = o;

  return {
    ...rest,
    challenge: bytes(challenge),
    ...(allowCredentials && {
      allowCredentials: allowCredentials.map((c) => ({ ...c, id: bytes(c.id) }) as PublicKeyCredentialDescriptor),
    }),
    userVerification: "required",
  };
}

/** The JSON form of a WebAuthn assertion (`AuthenticationResponseJSON`), base64url-encoded. Not `toJSON()`, which older browsers lack. */
export interface AssertionJSON {
  id: string;
  rawId: string;
  type: string;
  authenticatorAttachment?: string;
  clientExtensionResults: AuthenticationExtensionsClientOutputs;
  response: { clientDataJSON: string; authenticatorData: string; signature: string; userHandle?: string };
}

/** Encodes an assertion from `navigator.credentials.get()` as JSON the site's server can check. */
export function serializeAssertion(cred: PublicKeyCredential): AssertionJSON {
  const r = cred.response as AuthenticatorAssertionResponse;

  return {
    id: cred.id,
    rawId: toB64u(cred.rawId),
    type: cred.type,
    ...(cred.authenticatorAttachment && { authenticatorAttachment: cred.authenticatorAttachment }),
    clientExtensionResults: cred.getClientExtensionResults?.() ?? {},
    response: {
      clientDataJSON: toB64u(r.clientDataJSON),
      authenticatorData: toB64u(r.authenticatorData),
      signature: toB64u(r.signature),
      ...(r.userHandle && { userHandle: toB64u(r.userHandle) }),
    },
  };
}

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- catch clause values are unknown
const ceremonyError = (e: unknown): string => {
  const name = e instanceof DOMException || e instanceof Error ? e.name : "";

  if (name === "NotAllowedError" || name === "AbortError")
    return "Verification was cancelled or timed out. Nothing was done.";

  if (name === "SecurityError") return "This page can't use your passkey here. Nothing was done.";

  return `Verification didn't complete${e instanceof Error && e.message ? `: ${e.message}` : ""}. Nothing was done.`;
};

/* ---------- Element ---------- */

type Step = "idle" | "verify" | "working";

/**
 * `<ashi-confirm>`: the irreversible gate. Shadow DOM. It shows one irreversible record (its `record`
 * attribute, else the first undecided one in `current()`) and calls only `challenge`, `confirm` and
 * `decline` on its ledger. Confirming needs a step an agent cannot perform: a WebAuthn assertion
 * with user verification over options from the site's server (`connect(…, { confirm: { passkey } })`),
 * which the site's `verify` checks on that server. The action button only opens the verify step;
 * focus goes to the step's description, never to a confirm control. It has no live region:
 * `ashi-announcer` speaks the confirm and decline human events.
 *
 * Attributes: `record` (record id), `verify` (`passkey`, the default; `ap2` is reserved and renders
 * "Not available"), `ledger`. States: `pending` (undecided), `verifying` (verify step open or running).
 * Parts: `panel`, `summary`, `items` (the site's list, only while there is one), `verify`, `action`. `focus()` focuses the panel.
 */
export class TmConfirm extends HTMLElement {
  static observedAttributes = ["record", "verify", "ledger"];
  #internals = this.attachInternals();
  #root = this.attachShadow({ mode: "open" });
  #binding: Binding | null = null;
  #off: (() => void) | undefined;
  #shown: string | null = null;
  #step: Step = "idle";
  #error = "";
  #verifiedAt = "";
  /** A decline is in flight: every button is disabled until it answers. */
  #declining = false;
  #key = "";
  /** Bumped by every reset: an answer asked for before a reset belongs to a view that is gone. */
  #epoch = 0;
  /** Aborts the passkey prompt of a ceremony that has not sent its confirm yet. A reset aborts it. */
  #abort: AbortController | null = null;
  /** The record (or "nothing") whose text failure was last reported, so one failure logs once. */
  #reported = "";
  /** The last render could not show the site's text for its record. */
  #failed = false;
  /** The text the person had on screen when they started the passkey ceremony still under way. */
  #seen = "";
  #panel: HTMLElement;
  #kicker: HTMLElement;
  #title: HTMLElement;
  #summary: HTMLElement;
  #items: HTMLElement;
  #itemsKey = "";
  #body: HTMLElement;

  constructor() {
    super();
    this.#root.adoptedStyleSheets = [styles()];
    this.#panel = document.createElement("section");
    this.#panel.className = "panel";
    this.#panel.part.add("panel");
    this.#panel.tabIndex = -1;
    this.#panel.setAttribute("aria-labelledby", "ashi-confirm-title");
    const kicker = (this.#kicker = document.createElement("span"));
    kicker.className = "kicker";
    kicker.textContent = "Can't be undone";
    this.#title = document.createElement("h3");
    this.#title.id = "ashi-confirm-title";
    this.#summary = document.createElement("p");
    this.#summary.className = "sum";
    this.#summary.part.add("summary");
    this.#items = document.createElement("ul");
    this.#items.className = "items";
    this.#items.part.add("items");
    this.#body = document.createElement("div");
    this.#body.style.display = "contents";
    this.#panel.append(kicker, this.#title, this.#summary, this.#body);
    this.#root.append(this.#panel);
    this.#root.addEventListener("click", (e) => {
      const b = (e.target as Element).closest<HTMLButtonElement>("button[data-act]");

      if (b && !b.disabled) void this.#act(b.dataset.act!, b.dataset.record);
    });
  }

  connectedCallback(): void {
    this.#bind();
  }

  disconnectedCallback(): void {
    this.#off?.();
    this.#off = undefined;

    if (this.#abort) this.#reset(); // a removed element must not confirm
  }

  attributeChangedCallback(name: string): void {
    if (!this.isConnected) return;

    if (name === "ledger") this.#bind();
    else {
      this.#reset();
      this.#render();
    }
  }

  /** Focuses the panel. `ashi-review confirm="<id>"` and the site's harness link land here. */
  override focus(options?: FocusOptions): void {
    this.#panel.focus(options);
  }

  #bind(): void {
    this.#off?.();
    this.#off = subscribe(this, EVENTS, (b, e) => {
      if (!e || b !== this.#binding) {
        this.#binding = b;
        this.#reset();
        this.#shown = null;
      }

      this.#render();
    });
  }

  #reset(): void {
    this.#epoch++;
    this.#abort?.abort();
    this.#abort = null;
    this.#step = "idle";
    this.#error = "";
    this.#declining = false;
  }

  /**
   * After a late answer: move focus only if it is still in the element, or was lost to the body
   * when a re-render replaced the focused node. Never take it back from where the person moved it.
   */
  #mayFocus(): boolean {
    const a = document.activeElement;

    return !a || a === document.body || a === this;
  }

  /** The site's text over the defaults. A key that is present but undefined means the default. */
  #text(): Text {
    const site = Object.entries({ ...this.#binding?.options.confirm }).filter(
      ([k, v]) => v !== undefined && Object.hasOwn(DEFAULT_CONFIRM_TEXT, k),
    );

    return { ...DEFAULT_CONFIRM_TEXT, ...Object.fromEntries(site) };
  }

  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- catch clause values are unknown
  #report(key: string, e: unknown): void {
    if (this.#reported === key) return;
    this.#reported = key;
    console.error("ashi-confirm: the site's text for this failed, so it can't be confirmed here.", e);
  }

  /** All the site's text for the view, before anything changes. `null` when any of it throws or has the wrong type. */
  #compute(r: ChangeRecord): View | null {
    try {
      const t = this.#text();
      const raw = t.items(r);

      if (!Array.isArray(raw)) throw new TypeError("items must be an array of strings");
      // A copy, so a proxy can't answer the check with one thing and the drawing with another.
      const items: string[] = [...raw];

      // oxlint-disable-next-line anti-slop/no-runtime-typeof -- the site's callback may return anything
      if (!items.every((i) => typeof i === "string")) throw new TypeError("items must be an array of strings");
      const summary = str(t.summary(r), "summary");

      const v: View = DECIDED.has(r.status)
        ? { title: r.summary, summary, items, actionLabel: "", verifyNote: "", outcome: str(t.outcome(r), "outcome") }
        : {
            title: str(t.title(r), "title"),
            summary,
            items,
            actionLabel: str(t.actionLabel(r), "actionLabel"),
            verifyNote: str(t.verifyNote, "verifyNote"),
            outcome: "",
          };

      this.#reported = "";

      return v;
    } catch (e) {
      this.#report(r.id, e);

      return null;
    }
  }

  #nothingText(): Text["nothing"] {
    try {
      const n = this.#text().nothing;
      const v = { title: str(n.title, "nothing.title"), text: str(n.text, "nothing.text") };
      this.#reported = "";

      return v;
    } catch (e) {
      this.#report("nothing", e);

      return DEFAULT_CONFIRM_TEXT.nothing;
    }
  }

  #record(l: LedgerSource): ChangeRecord | undefined {
    const id = this.getAttribute("record");

    if (id) {
      l.current(); // a Ledger sweeps on reads: a pending record past expiresAt shows as expired
      const r = l.get(id);

      if (r?.risk !== "irreversible") return undefined;

      // A proxy may not have swept yet: past expiresAt, it can't be confirmed, so show it as expired.
      const late =
        (r.status === "pending" || r.status === "failed") && r.expiresAt !== undefined && Date.now() > r.expiresAt;

      return late ? { ...r, status: "expired" } : r;
    }

    const current = l.current().filter((r) => r.risk === "irreversible");
    const undecided = current.find((r) => UNDECIDED.has(r.status));

    if (undecided) return undecided;
    // Once decided, keep showing its outcome, even when it came from an earlier batch and left current().
    const shown = this.#shown ? l.get(this.#shown) : undefined;

    return shown?.risk === "irreversible" ? shown : undefined;
  }

  /** The text now drawn-able for record `id`, or null if another record is shown or its text fails. */
  #textOf(l: LedgerSource, id: string): string | null {
    const cur = this.#record(l);
    const v = cur?.id === id ? this.#compute(cur) : null;

    return v ? textKey(v) : null;
  }

  /** `id` is the record the clicked control was drawn for; if the element shows another one now, it only redraws. */
  async #act(act: string, id: string | undefined): Promise<void> {
    const l = this.#binding?.source;
    const r = l && this.#record(l);

    if (!l || !r || r.id !== id) return this.#render();

    // One action at a time: nothing starts while a decline or a verify is in flight. Cancel works
    // while waiting for the passkey, until the confirm has been sent.
    if (this.#declining || (this.#step === "working" && !(act === "cancel" && this.#abort))) return;

    if (act === "start") {
      this.#step = "verify";
      this.#error = "";
      this.#render();
      this.#root.querySelector<HTMLElement>(".verify .note")?.focus();
    } else if (act === "cancel") {
      this.#reset();
      this.#render();
      this.#panel.focus();
    } else if (act === "decline") {
      this.#reset();
      const epoch = this.#epoch;
      this.#declining = true;
      // The buttons go disabled; keep focus in the element rather than lose it to the body.
      this.#panel.focus();
      this.#render();
      // A remote ledger answers later; a rebind or another record meanwhile drops the answer.
      let res: Awaited<ReturnType<LedgerSource["decline"]>>;

      try {
        res = await l.decline(r.id);
      } catch (e) {
        res = { ok: false, reason: `Couldn't decline: ${e instanceof Error ? e.message : String(e)}.` } as typeof res;
      }

      if (this.#epoch !== epoch) return;
      this.#declining = false;

      if (!res.ok) this.#error = res.reason;
      const focus = this.#mayFocus();
      this.#render();

      if (focus) this.#panel.focus();
    } else if (act === "verify") {
      await this.#verify(l, r);
    }
  }

  async #verify(l: LedgerSource, r: ChangeRecord): Promise<void> {
    const binding = this.#binding;
    const seen = this.#textOf(l, r.id);
    this.#step = "working";
    this.#error = "";
    this.#render();

    // The text can fail only now, for a control drawn before it did: the person can't see what they'd approve.
    if (this.#failed || seen === null || this.#textOf(l, r.id) !== seen) {
      this.#step = "idle";
      this.#render();

      return;
    }

    const epoch = this.#epoch;
    const stale = () => this.#epoch !== epoch;
    this.#root.querySelector<HTMLElement>(".verify .note")?.focus();

    const fail = (reason: string) => {
      if (stale()) return;
      this.#step = "idle";
      this.#error = reason;
      const focus = this.#mayFocus();
      this.#render();

      // The reason, else a failed apply's "didn't go through" text, else the panel: never the body.
      if (focus) (this.#root.querySelector<HTMLElement>(".error, .failed") ?? this.#panel).focus();
    };

    const passkey = binding?.options.confirm?.passkey;

    if (this.getAttribute("verify") && this.getAttribute("verify") !== "passkey") return fail("Not available.");

    if (!passkey) return fail("Passkey verification isn't set up on this site. Nothing was done.");

    if (!navigator.credentials?.get) return fail("This browser can't use passkeys. Nothing was done.");
    const ac = new AbortController();
    this.#abort = ac;
    this.#seen = seen;
    this.#render(); // Cancel is usable from here until the confirm is sent

    // After every await the ceremony goes on only for the view the person started from: the same record, with the
    // same text. No prompt opens for a record already decided elsewhere; once the prompt has been answered the
    // ledger refuses a late confirm by itself.
    const live = (beforePrompt = true) => {
      if (stale()) return false;
      const s = this.#record(l)?.status;

      if (!beforePrompt && s && DECIDED.has(s)) return true; // the ledger refuses a late confirm by itself
      const decided = beforePrompt && s !== "pending" && s !== "failed";

      if (!decided && this.#textOf(l, r.id) === seen) return true;
      this.#reset();
      this.#render();

      return false;
    };

    try {
      const c = await l.challenge(r.id);

      if (!live()) return;

      if (!c.ok) return fail(c.reason);
      let options: PasskeyRequestOptions;

      try {
        options = await passkey(c.challenge, r);
      } catch (e) {
        return fail(`Couldn't start verification: ${e instanceof Error ? e.message : String(e)}. Nothing was done.`);
      }

      if (!live()) return;
      let cred: Credential | null;

      try {
        // oxlint-disable-next-line anti-slop/no-runtime-typeof -- the site's options callback may return anything
        if (!options || typeof options !== "object") throw new TypeError("the site gave no passkey options");
        const site = (options as { signal?: AbortSignal }).signal;
        cred = await navigator.credentials.get({
          publicKey: requestOptions(options),
          signal: site ? AbortSignal.any([ac.signal, site]) : ac.signal,
        });
      } catch (e) {
        return fail(ceremonyError(e));
      }

      if (!live(false)) return;

      if (!cred || (cred as PublicKeyCredential).type !== "public-key")
        return fail("No passkey was used. Nothing was done.");
      let proof: AssertionJSON;

      try {
        proof = serializeAssertion(cred as PublicKeyCredential);
      } catch {
        return fail("No passkey was used. Nothing was done.");
      }

      // Sent: it can't be taken back, so nothing aborts it, and a text failure no longer resets the view.
      this.#abort = null;
      this.#render(); // Cancel is disabled from here
      let res: Awaited<ReturnType<LedgerSource["confirm"]>>;

      try {
        res = await l.confirm(r.id, proof);
      } catch (e) {
        return fail(`Couldn't finish: ${e instanceof Error ? e.message : String(e)}.`);
      }

      if (stale()) return;

      if (!res.ok) {
        // A failed apply shows the record's own error with a retry; anything else stays pending with the reason.
        return fail(l.get(r.id)?.status === "failed" ? "" : res.reason);
      }

      this.#reset();
      this.#verifiedAt = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      const focus = this.#mayFocus();
      this.#render();

      if (focus) this.#panel.focus();
    } catch (e) {
      fail(`Verification didn't complete${e instanceof Error && e.message ? `: ${e.message}` : ""}.`);
    } finally {
      if (this.#abort === ac) this.#abort = null;
    }
  }

  /** The site's list, in the tree only while it has items. Rebuilt only when its text changes. */
  #list(items: readonly string[]): void {
    const key = JSON.stringify(items);

    if (key !== this.#itemsKey) {
      this.#itemsKey = key;
      this.#items.replaceChildren(...items.map((t) => Object.assign(document.createElement("li"), { textContent: t })));
    }

    if (!items.length) this.#items.remove();
    else if (!this.#items.isConnected) this.#summary.after(this.#items);
  }

  /** Never throws: the site's text is computed first, and a failure leaves a view that can only be declined. */
  #render(): void {
    const l = this.#binding?.source;
    const r = l && this.#record(l);
    // A record attribute that names nothing to confirm (a standalone confirm page): say so, offer nothing.
    // A source with no batch and no records may still be loading (a remote ledger before its first
    // state): stay hidden rather than say there's nothing to confirm.
    const nothing = !r && !!l && !!this.getAttribute("record") && (l.batch !== null || l.current().length > 0);
    const nothingText = nothing ? this.#nothingText() : undefined;
    const v = r ? this.#compute(r) : null;
    const focusedBefore = this.#root.activeElement;
    this.#failed = !!r && !v;

    if (this.#failed && this.#abort) this.#reset();
    else if (this.#abort && v && r && !DECIDED.has(r.status) && textKey(v) !== this.#seen) {
      this.#reset();
      this.#error = "What's on screen changed, so verification was stopped. Nothing was done.";
    }

    if (r && this.#shown !== r.id) {
      this.#shown = r.id;
      this.#verifiedAt = "";
      this.#reset();
    }

    if (!v && this.#step === "verify") this.#step = "idle";
    this.hidden = !r && !nothing;
    const undecided = !!r && (r.status === "pending" || r.status === "failed");
    setState(this.#internals, this, "pending", undecided || r?.status === "confirming");
    setState(this.#internals, this, "verifying", !!r && (this.#step !== "idle" || r.status === "confirming"));

    // Nothing here can't be undone: no kicker in the tree at all.
    if (nothing) this.#kicker.remove();
    else if (!this.#kicker.isConnected) this.#panel.prepend(this.#kicker);

    if (nothingText) {
      const { title, text } = nothingText;
      this.#shown = null;
      this.#reset();
      this.#list([]);
      this.#summary.hidden = false;

      if (this.#title.textContent !== title) this.#title.textContent = title;

      if (this.#summary.textContent !== text) this.#summary.textContent = text;

      if (this.#key !== "nothing") {
        this.#key = "nothing";
        this.#body.replaceChildren();
      }

      return this.#keepFocus(focusedBefore);
    }

    if (!r) {
      this.#list([]);
      this.#key = "";
      this.#body.replaceChildren();

      return this.#keepFocus(focusedBefore);
    }

    const open = !DECIDED.has(r.status);
    const title = v ? v.title : r.summary;

    if (this.#title.textContent !== title) this.#title.textContent = title;
    const summary = v ? v.summary : open ? CANT_SHOW : "";
    this.#summary.hidden = !summary;

    if (this.#summary.textContent !== summary) this.#summary.textContent = summary;
    this.#list(v ? v.items : []);

    const ap2 =
      this.getAttribute("verify") === "ap2" ||
      (!!this.getAttribute("verify") && this.getAttribute("verify") !== "passkey");

    const step = r.status === "confirming" && this.#step === "idle" ? "working" : this.#step;

    const key = JSON.stringify([
      r.id,
      r.status,
      r.error ?? "",
      step,
      this.#error,
      ap2,
      this.#verifiedAt,
      this.#declining,
      !!this.#abort,
      v && [v.actionLabel, v.verifyNote, v.outcome],
    ]);

    if (key !== this.#key) {
      this.#key = key;
      this.#body.replaceChildren(...this.#view(r, v, step, ap2));
    }

    this.#keepFocus(focusedBefore);
  }

  /** A node the person had focus on that a render replaced hands focus to its successor (same id), else the panel, never the body. */
  #keepFocus(before: Element | null): void {
    if (before && !before.isConnected)
      ((before.id && (this.#root.getElementById(before.id) as HTMLElement | null)) || this.#panel).focus();
  }

  #view(r: ChangeRecord, v: View | null, step: Step, ap2: boolean): Node[] {
    const p = (cls: string, s: string) => {
      const e = document.createElement("p");
      e.className = cls;
      e.textContent = s;

      return e;
    };

    const btn = (act: string, label: string, cls = "") => {
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.act = act;
      b.dataset.record = r.id;

      if (cls) b.className = cls;
      b.textContent = label;
      b.setAttribute("aria-label", `${label}: ${r.summary}`);

      return b;
    };

    const out: Node[] = [];
    const outcome = v ? v.outcome : DEFAULT_CONFIRM_TEXT.outcome(r);

    if (r.status === "confirmed")
      return [p("done", `${outcome}${this.#verifiedAt ? ` You verified it at ${this.#verifiedAt}.` : ""}`)];

    if (r.status === "declined" || r.status === "expired") return [p("done", outcome)];

    if (r.status === "failed") {
      const f = p(
        "done failed",
        `That didn't go through: ${r.error ?? "unknown error"}.${v ? " You can try again." : ""}`,
      );

      f.tabIndex = -1;
      out.push(f);
    }

    if (this.#error) {
      const e = p("error", this.#error);
      e.tabIndex = -1;
      out.push(e);
    }

    // While a decline is in flight, every button is disabled and the panel says so.
    const busy = (row: HTMLElement) => {
      if (!this.#declining) return [row];

      for (const b of row.querySelectorAll("button")) b.disabled = true;

      return [p("done", "Working…"), row];
    };

    if (!v) {
      const row = document.createElement("div");
      row.className = "row";
      row.part.add("action");
      const decline = btn("decline", "Not now");
      decline.disabled = step === "working";
      row.append(decline);

      return [...out, ...busy(row)];
    }

    if (ap2) {
      const row = document.createElement("div");
      row.className = "row";
      row.part.add("action");
      row.append(p("note", "Not available: mandate signing isn't supported yet."), btn("decline", "Not now"));

      return [...out, ...busy(row)];
    }

    if (step === "idle") {
      const row = document.createElement("div");
      row.className = "row";
      row.part.add("action");
      row.append(btn("start", v.actionLabel, "go"), btn("decline", "Not now"));

      return [...out, ...busy(row)];
    }

    const box = document.createElement("div");
    box.className = "verify";
    box.part.add("verify");
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", "Verify it's you");
    const note = p("note", v.verifyNote);
    note.id = "ashi-confirm-verify-note";
    note.tabIndex = -1;
    box.setAttribute("aria-describedby", note.id);
    const row = document.createElement("div");
    row.className = "row";
    const use = btn("verify", "Use passkey", "go");
    const cancel = btn("cancel", "Cancel");

    if (step === "working") {
      use.disabled = true;
      cancel.disabled = !this.#abort || r.status === "confirming";
      row.append(use, cancel);
      box.append(note, p("done", r.status === "confirming" ? "Checking…" : "Waiting for your passkey…"), row);
    } else {
      row.append(use, cancel);
      box.append(note, row);
    }

    return [...out, box];
  }
}
