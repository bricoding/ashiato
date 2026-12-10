import type { Page } from "@playwright/test";
import type { Driver } from "../src/run.js";

/**
 * "Speaks" what a reader roughly would: ashi-announce texts, any other live region's new text, the focused
 * control's name (with ", button", as NVDA adds a role) on focus moves and after each key it presses.
 */
export function fakeReader(page: Page): Driver {
  const phrases: { at: number; text: string }[] = [];
  page.on("console", (m) => {
    if (m.text().startsWith("SPEAK:")) phrases.push({ at: Date.now(), text: m.text().slice(6) });
  });
  void page.addInitScript(() => {
    const say = (t: string) => console.log(`SPEAK:${t}`);
    document.addEventListener("ashi-announce", (e) => say(String((e as CustomEvent<unknown>).detail)));
    const watched = new WeakSet<Element>();
    new MutationObserver(() => {
      for (const el of document.querySelectorAll("[aria-live]:not(.ashi-announcer-region)")) {
        if (watched.has(el)) continue;
        watched.add(el);
        new MutationObserver(() => say(el.textContent ?? "")).observe(el, {
          childList: true,
          characterData: true,
          subtree: true,
        });
      }
    }).observe(document, { childList: true, subtree: true });
    // Like a reader, speak the focused control only when focus moved (Enter on a button says nothing new).
    let last: Element | null = null;
    (window as unknown as { __fakeSayFocus(): void }).__fakeSayFocus = () => {
      let a = document.activeElement;

      while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;

      if (a === last) return;
      last = a;

      // Nothing to read: a frame holds the focus, or it left the page.
      if (!a || ["IFRAME", "BODY", "HTML"].includes(a.tagName)) return;
      say(`${a?.getAttribute("aria-label") ?? a?.textContent?.trim() ?? ""}, button`);
    };

    // Focus moves inside one shadow root don't reach the document; press() below covers those.
    document.addEventListener(
      "focusin",
      () => (window as unknown as { __fakeSayFocus(): void }).__fakeSayFocus(),
      true,
    );
  });

  return {
    reader: {
      press: async (key) => {
        await page.keyboard.press(key);

        for (const frame of page.frames())
          await frame
            .evaluate(() => (window as unknown as { __fakeSayFocus?(): void }).__fakeSayFocus?.())
            .catch(() => {});
      },
    },
    speech: { phrases: () => [...phrases], stop() {} },
  };
}
