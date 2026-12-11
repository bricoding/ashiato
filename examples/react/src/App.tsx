import { useState } from "react";
import { useCart } from "./cart.ts";
import { CATALOG, createPasskey, money } from "@ashiato/example-shared/site";

/**
 * The grocery story in React. The ashi-* elements are plain tags: attributes as props, events as
 * `on<event-name>` props (React 19). No component wraps them.
 */
export function App({ run }: { run: () => Promise<unknown> }) {
  const lines = useCart();
  const [heard, setHeard] = useState<string[]>([]);
  const [code, setCode] = useState("");

  const [status, setStatus] = useState(
    "Create a passkey to confirm orders. The code is printed in the dev server's terminal.",
  );

  const [ran, setRan] = useState(false);
  // Framework-only state: it re-renders every line without touching the ledger.
  const [unitPrices, setUnitPrices] = useState(false);
  const total = lines.reduce((t, l) => t + CATALOG[l.sku]!.price * l.qty, 0);

  return (
    <main>
      <h1>Fresh Market · React</h1>
      <p>
        {/* aria-disabled, not disabled: a disabled button would drop the person's focus to the body. */}
        <button
          id="run"
          type="button"
          aria-disabled={ran}
          onClick={() => {
            if (ran) return;
            setRan(true);
            void run();
          }}
        >
          Run the agent
        </button>
      </p>
      <ashi-presence scope="your cart"></ashi-presence>

      <section aria-labelledby="cart-heading">
        <h2 id="cart-heading">Your cart</h2>
        <p>
          <label>
            <input type="checkbox" checked={unitPrices} onChange={(e) => setUnitPrices(e.target.checked)} /> Show unit
            prices
          </label>
        </p>
        <ul id="cart-list">
          {lines.length === 0 && <li className="empty">Your cart is empty.</li>}
          {lines.map((l) => {
            const p = CATALOG[l.sku]!;

            return (
              <li key={l.sku}>
                <ashi-mark target={`line-${l.sku}`}>
                  <div className="line">
                    <span className="line-name">{p.name}</span>
                    <span className="line-meta">
                      {l.qty} × {p.unit}
                      {unitPrices && ` · ${money(p.price)} each`}
                    </span>
                    <span className="line-price">{money(p.price * l.qty)}</span>
                  </div>
                </ashi-mark>
              </li>
            );
          })}
        </ul>
        <p>
          Total <span id="cart-total">{money(total)}</span>
        </p>
      </section>

      <ashi-review surface="site" confirm="gate"></ashi-review>

      <section aria-labelledby="passkey-heading">
        <h2 id="passkey-heading">Checkout</h2>
        <p>
          <label>
            Enrolment code{" "}
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              size={10}
            />
          </label>{" "}
          <button
            type="button"
            onClick={async () => {
              setStatus("Creating a passkey…");
              setStatus(await createPasskey(code.trim()));
            }}
          >
            Create a passkey
          </button>{" "}
          <span id="passkey-status">{status}</span>
        </p>
        <ashi-confirm id="gate"></ashi-confirm>
      </section>

      <section aria-labelledby="sr-heading">
        <h2 id="sr-heading">What a screen reader heard</h2>
        <ol id="sr-log">
          {heard.map((h, i) => (
            <li key={i}>“{h}”</li>
          ))}
        </ol>
      </section>
      <ashi-announcer onashi-announce={(e) => setHeard((h) => [...h, e.detail])}></ashi-announcer>
    </main>
  );
}
