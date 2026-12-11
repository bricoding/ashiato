// The fixture page: no Ledger here. Every element binds to the server's ledger for this session.
import { connect } from "@ashiato/elements";
import "@ashiato/elements/on-hold";
import { remoteLedger } from "../src/client.js";
import type { RemoteLedger } from "../src/client.js";

declare global {
  interface Window {
    fixture: { remote: RemoteLedger; ready: Promise<void> };
  }
}

// Start (or keep) this browser's session first: the cookie picks the server ledger.
const session = fetch("/fixture/session", { method: "POST", credentials: "same-origin" });

const ready = session.then(async () => {
  const remote = remoteLedger("/ashiato");
  connect(remote, {
    // The site's own text; the passkey step is not part of this fixture (the Playwright test supplies the proof).
    confirm: { summary: (r) => `Total $${(r.after as { total?: number } | undefined)?.total ?? "?"}` },
  });
  window.fixture.remote = remote;
  await remote.ready;
});

window.fixture = { remote: null!, ready };
