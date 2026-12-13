// The standalone confirm page (D50, D57): the site's own small confirm step on the person's own
// server ledger. The link that brought them here grants nothing: they sign in (the shop's cookie),
// then use their passkey, which the server ledger's own `verify` checks. A decided, expired, unknown or
// someone else's id gets plain text and no action. A page that could not load says so in words and
// never claims there is nothing to confirm. The status text is a plain element: the page's
// `ashi-announcer` is the one voice.
/// <reference types="vite/client" />
import "@ashiato/elements/tokens.css";
import { connect } from "@ashiato/elements";
import type { ConnectOptions } from "@ashiato/elements";
import type { ChangeRecord } from "@ashiato/core";
import { remoteLedger } from "@ashiato/remote/client";
import type { RemoteLedger } from "@ashiato/remote/client";
import {
  ORDER_CANCELLED_OUTCOME,
  ORDER_CANCELLED_TEXT,
  orderCancelledBySite,
} from "@ashiato/example-grocery/order-guard";
import { b64u, orderView } from "./gate.ts";

declare global {
  interface Window {
    mcpConfirm: { remote: RemoteLedger | null; ready: Promise<void> };
  }
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const ID = /^[\w-]{1,100}$/;

/** How long the ledger connection may take before the page says it couldn't load. */
const LOAD_MS = 8_000;
const UNREACHABLE = "Couldn't reach Fresh Market. Check your connection.";

async function api<T = Record<string, unknown>>(path: string, body?: unknown): Promise<T & { error?: string }> {
  try {
    const res = await fetch(
      path,
      body === undefined
        ? { credentials: "same-origin" }
        : {
            method: "POST",
            credentials: "same-origin",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          },
    );

    const json = await res.json().catch(() => ({ error: `The store answered ${res.status}` }));

    return res.ok ? json : { ...json, error: json.error ?? `The store answered ${res.status}` };
  } catch {
    return { error: UNREACHABLE } as T & { error: string };
  }
}

/** The JSON form of a WebAuthn assertion, base64url-encoded, as the server's `verify` reads it. */
function assertion(cred: PublicKeyCredential) {
  const r = cred.response as AuthenticatorAssertionResponse;
  const enc = (b: ArrayBuffer) => b64u(new Uint8Array(b));

  return {
    id: cred.id,
    rawId: enc(cred.rawId),
    type: cred.type,
    ...(cred.authenticatorAttachment && { authenticatorAttachment: cred.authenticatorAttachment }),
    clientExtensionResults: cred.getClientExtensionResults(),
    response: {
      clientDataJSON: enc(r.clientDataJSON),
      authenticatorData: enc(r.authenticatorData),
      signature: enc(r.signature),
      ...(r.userHandle && { userHandle: enc(r.userHandle) }),
    },
  };
}

$("signin-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const r = await api("/signin", { code: $<HTMLInputElement>("signin-code").value.trim() });

  if (r.error) {
    $("signin-status").textContent = `Couldn't sign in: ${r.error}`;
    $("signin-status").focus();

    return;
  }

  location.reload();
});

/** Says why the page can't show the order, and hides everything that would suggest there is none. */
function failed(message: string): void {
  $("confirm-view").hidden = true;
  $("confirm-status").textContent = message;
  problem = true;
}

let problem = false;

async function start(id: string, session: { passkey?: boolean }): Promise<void> {
  const gate = $("gate");
  const status = $("gate-status");
  const confirmButton = $<HTMLButtonElement>("gate-confirm");
  const declineButton = $<HTMLButtonElement>("gate-decline");
  $("no-passkey").hidden = !!session.passkey;
  const remote = remoteLedger("/ashiato");
  window.mcpConfirm.remote = remote;
  const cancelledBySite = orderCancelledBySite(remote);

  const options: ConnectOptions = {
    text: {
      human: (kind, r) =>
        ({
          revert: "",
          "revert-all": "",
          keep: "",
          confirm: "Order placed.",
          decline: cancelledBySite(r) ? ORDER_CANCELLED_TEXT : "Order not placed. Your cart is unchanged.",
        })[kind],
    },
  };

  const outcome = (r: ChangeRecord) =>
    cancelledBySite(r)
      ? ORDER_CANCELLED_OUTCOME
      : ((
          {
            confirming: "Checking…",
            confirmed: "Order placed.",
            declined: "You declined. The cart is still here.",
            expired: "This order expired.",
          } as Record<string, string>
        )[r.status] ?? "");

  /** What the last action said, until the order is decided. */
  let note = "";
  let busy = false;

  /** Draws the record: the frozen lines as text, then the two controls while it still waits, else what happened. */
  const draw = (r: ChangeRecord) => {
    const v = orderView(r);
    $("gate-summary").textContent = v.summary;

    $("gate-items").replaceChildren(
      ...v.items.map((t) => Object.assign(document.createElement("li"), { textContent: t })),
    );

    $("gate-items").hidden = v.items.length === 0;

    const live =
      (r.status === "pending" || r.status === "failed") && !(r.expiresAt !== undefined && Date.now() > r.expiresAt);

    $("gate-actions").hidden = !live;

    if (!live) note = "";
    confirmButton.setAttribute("aria-label", `Confirm with passkey: ${r.summary}`);
    declineButton.setAttribute("aria-label", `Decline: ${r.summary}`);

    const failure =
      r.status === "failed" ? `It didn't go through${r.error ? `: ${r.error}` : ""}. You can try again.` : "";

    status.textContent = live ? note || failure : outcome(r);
  };

  const send = $<HTMLButtonElement>("send");

  /** Whatever the page can't say from the record (an empty ledger has none), it says in the same words. */
  const sync = () => {
    const r: ChangeRecord | undefined = remote.get(id);
    const order = r?.risk === "irreversible" ? r : undefined;
    gate.hidden = !order;

    if (order) draw(order);

    const waiting =
      r?.risk === "irreversible" && r.status === "pending" && !(r.expiresAt !== undefined && Date.now() > r.expiresAt);

    // Focus inside a section that is about to go moves to the order (or the title), never to the page body.
    if (!waiting && $("phone").contains(document.activeElement)) (gate.hidden ? $("confirm-title") : gate).focus();
    $("phone").hidden = !waiting;
    $("nothing").hidden = !gate.hidden;
  };

  const resync = () => queueMicrotask(sync);

  /** Runs one of the person's two actions: one at a time, and the status text says how it went. */
  const act = async (go: () => Promise<string>) => {
    if (busy) return;
    busy = true;
    confirmButton.setAttribute("aria-disabled", "true");
    declineButton.setAttribute("aria-disabled", "true");

    try {
      note = await go();
    } finally {
      busy = false;
      confirmButton.removeAttribute("aria-disabled");
      declineButton.removeAttribute("aria-disabled");
    }

    sync();
    status.focus();
  };

  confirmButton.addEventListener("click", () =>
    act(async () => {
      const c = await remote.challenge(id);

      if (!c.ok) return c.reason;
      let cred: Credential | null;

      try {
        // The WebAuthn challenge is the server ledger's own nonce; the server checks the assertion against it.
        cred = await navigator.credentials.get({
          publicKey: {
            challenge: new TextEncoder().encode(c.challenge.nonce),
            rpId: location.hostname,
            userVerification: "required",
            timeout: 60_000,
          },
        });
      } catch {
        return "Verification was cancelled or timed out. Nothing was done.";
      }

      if (!cred || cred.type !== "public-key") return "No passkey was used. Nothing was done.";
      const res = await remote.confirm(id, assertion(cred as PublicKeyCredential));

      return res.ok ? "" : res.reason;
    }),
  );

  declineButton.addEventListener("click", () =>
    act(async () => {
      const res = await remote.decline(id);

      return res.ok ? "" : res.reason;
    }),
  );

  connect(remote, options);

  const loaded = await Promise.race([
    remote.ready.then(
      () => "ok",
      () => "refused",
    ),
    new Promise<string>((r) => setTimeout(() => r("slow"), LOAD_MS)),
  ]);

  if (loaded !== "ok") {
    remote.close();
    failed(
      loaded === "refused"
        ? "Your sign-in has lapsed or isn't valid here. Sign in again on the shop page, then open this link again."
        : "Couldn't load your orders. Check your connection and reload this page.",
    );

    return;
  }

  $("confirm-view").hidden = false;

  for (const type of ["change", "human", "batchstart", "batchend"]) remote.addEventListener(type, resync);
  sync();

  send.addEventListener("click", async () => {
    send.disabled = true;
    const r = await api(`/api/confirm/${id}/send`, {});
    $("send-status").textContent = r.error ? `Couldn't send: ${r.error}` : "Sent. Open the link on your phone.";
    // After a failure the person can try again; after a send this run's one is used.
    send.disabled = !r.error;
    $("send-status").focus();
  });
}

const ready = (async () => {
  const id = /^\/confirm\/([^/]*)$/.exec(location.pathname)?.[1] ?? "";
  const session = await api<{ signedIn: boolean; passkey?: boolean }>("/api/session");

  if (session.error) return failed(`${session.error} Reload to try again.`);

  if (!session.signedIn) {
    $("signin").hidden = false;
    $("confirm-status").textContent = "Sign in to see what is waiting for you.";

    return;
  }

  if (!ID.test(id)) {
    $("nothing").hidden = false;
    $("confirm-view").hidden = false;

    return;
  }

  await start(id, session);
})().finally(() => (problem ? $("confirm-status") : $("confirm-title")).focus());

window.mcpConfirm = { remote: null, ready };
