// The history page (D49): the person's runs (`/history`), or one run (`?batch=<id>`) through
// `remote()` over `openBatch` at `/history/<id>`. Behind the shop's sign-in cookie; the link that
// brings the person here (a receipt, the account page) grants nothing by itself.
/// <reference types="vite/client" />
import "@ashiato/elements/tokens.css";
import { connect } from "@ashiato/elements";
import { remoteLedger } from "@ashiato/remote/client";
import type { RemoteLedger } from "@ashiato/remote/client";

declare global {
  interface Window {
    mcpHistory: { remote: RemoteLedger | null; ready: Promise<void> };
  }
}

const $ = (id: string) => document.getElementById(id)!;

type Run = {
  id: string;
  intent: string;
  at: number;
  href: string;
  summary: { applied: number; reverted: number; pending: number };
};

const when = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });

async function load(): Promise<void> {
  const session = (await fetch("/api/session", { credentials: "same-origin" }).then((r) => r.json())) as {
    signedIn: boolean;
  };

  if (!session.signedIn) {
    $("history-status").textContent = "Sign in on the shop page first, then open this link again.";

    return;
  }

  const batch = new URLSearchParams(location.search).get("batch");

  if (!batch || !/^[\w-]{1,100}$/.test(batch)) {
    const { runs } = (await fetch("/history", { credentials: "same-origin" }).then((r) => r.json())) as { runs: Run[] };
    $("runs").hidden = false;
    $("runs-list").replaceChildren(
      ...runs.map((r) => {
        const li = document.createElement("li");
        const a = document.createElement("a");
        a.href = r.href;
        a.textContent = `“${r.intent}”, ${when.format(r.at)}`;
        li.append(
          a,
          ` · ${r.summary.applied} can be undone, ${r.summary.reverted} undone, ${r.summary.pending} waiting for you`,
        );

        return li;
      }),
    );

    if (!runs.length) $("history-status").textContent = "Your agent hasn't done anything yet.";

    return;
  }

  const remote = remoteLedger(`/history/${batch}`);
  window.mcpHistory.remote = remote;

  try {
    await remote.ready;
  } catch {
    $("history-status").textContent = "This run isn't on your account.";

    return;
  }

  // Connect after `ready`, so the panel never shows an empty run while it loads.
  connect(remote);
  $("run").hidden = false;
  // A pending order is confirmed on the shop page, with the passkey.
  document.querySelector("ashi-review")!.addEventListener("ashi-review-goto", () => {
    location.href = "/#gate";
  });
}

const ready = load().finally(() => $("history-title").focus());

window.mcpHistory = { remote: null, ready };
