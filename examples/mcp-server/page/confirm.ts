// The standalone confirm page (D50): `ashi-confirm record="<id>"` on the person's own server ledger.
// The link that brought them here grants nothing: they sign in (the shop's cookie), then use their
// passkey, which the server ledger's own `verify` checks. A decided, expired, unknown or someone else's
// id gets the element's text-only "nothing to confirm" state, with no action. A page that could not
// load says so in words and never claims there is nothing to confirm.
/// <reference types="vite/client" />
import "@ashiato/elements/tokens.css";
import { connect } from "@ashiato/elements";
import "@ashiato/elements/on-hold";
import type { ConnectOptions } from "@ashiato/elements";
import type { ChangeRecord } from "@ashiato/core";
import { remoteLedger } from "@ashiato/remote/client";
import type { RemoteLedger } from "@ashiato/remote/client";
import { ORDER_CANCELLED_TEXT, orderCancelledBySite } from "@ashiato/example-grocery/order-guard";
import { confirmOptions } from "./gate.ts";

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
  gate.setAttribute("record", id);
  $("no-passkey").hidden = !!session.passkey;
  const remote = remoteLedger("/ashiato");
  window.mcpConfirm.remote = remote;
  const cancelledBySite = orderCancelledBySite(remote);

  const options: ConnectOptions = {
    announce: {
      human: (kind, r) =>
        ({
          revert: "",
          "revert-all": "",
          keep: "",
          confirm: "Order placed.",
          decline: cancelledBySite(r) ? ORDER_CANCELLED_TEXT : "Order not placed. Your cart is unchanged.",
        })[kind],
    },
    confirm: confirmOptions((r) => cancelledBySite(r)),
  };

  const send = $<HTMLButtonElement>("send");

  /** Whatever the element can't say (an empty ledger leaves it hidden), the page says in the same words. */
  const sync = () => {
    const r: ChangeRecord | undefined = remote.get(id);

    const waiting =
      r?.risk === "irreversible" && r.status === "pending" && !(r.expiresAt !== undefined && Date.now() > r.expiresAt);

    // Focus inside a section that is about to go moves to the order (or the title), never to the page body.
    if (!waiting && $("phone").contains(document.activeElement)) (gate.hidden ? $("confirm-title") : gate).focus();
    $("phone").hidden = !waiting;
    $("nothing").hidden = !gate.hidden;
  };

  const resync = () => queueMicrotask(sync);
  connect(remote, options);

  const outcome = await Promise.race([
    remote.ready.then(
      () => "ok",
      () => "refused",
    ),
    new Promise<string>((r) => setTimeout(() => r("slow"), LOAD_MS)),
  ]);

  if (outcome !== "ok") {
    remote.close();
    failed(
      outcome === "refused"
        ? "Your sign-in has lapsed or isn't valid here. Sign in again on the shop page, then open this link again."
        : "Couldn't load your orders. Check your connection and reload this page.",
    );

    return;
  }

  $("confirm-view").hidden = false;

  for (const type of ["change", "human", "batchstart", "batchend"]) remote.addEventListener(type, resync);
  // The element has drawn by now: if it is still hidden, there is nothing to confirm.
  await new Promise((r) => setTimeout(r, 0));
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
