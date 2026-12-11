/**
 * Default styles for the light-DOM elements, in `@layer ashiato` so any site rule wins.
 * Reads only `--ashi-*` tokens, always with a fallback. Provenance is shown by form (stripe style,
 * badge shape, text), not colour alone.
 */

const css = String.raw;

export const CSS = css`
  @layer ashiato {
    ashi-mark {
      display: block;
      position: relative;
      border-inline-start: 3px solid transparent;
      padding-inline: 10px;
      border-start-end-radius: calc(var(--ashi-radius, 6px) - 2px);
      border-end-end-radius: calc(var(--ashi-radius, 6px) - 2px);
      transition:
        background-color 0.3s,
        border-color 0.3s;
    }
    ashi-mark:is(:state(agent-applied), [data-state-agent-applied]) {
      border-inline-start-color: var(--ashi-agent-ink, #339c63);
      background: var(--ashi-agent-wash, #eef7f1);
    }
    ashi-mark:is(:state(agent-flagged), [data-state-agent-flagged]) {
      border-inline-start: 4px double var(--ashi-flag-ink, #a8830f);
      background: var(--ashi-flag-wash, #f8f4e3);
    }
    ashi-mark:is(:state(agent-active), [data-state-agent-active]) {
      outline: 2px dashed var(--ashi-agent-ink, #339c63);
      outline-offset: 2px;
    }
    ashi-mark:is(:state(reviewed), [data-state-reviewed]) {
      background: transparent;
    }
    ashi-mark > .ashi-mark-badge {
      display: inline-flex;
      gap: 6px;
      align-items: center;
      margin-top: 2px;
      padding: 2px 8px;
      border: 1px solid transparent;
      border-radius: calc(var(--ashi-radius, 6px) - 2px);
      font-family: var(--ashi-font, system-ui, -apple-system, "Segoe UI", sans-serif);
      font-size: 12px;
      font-weight: 500;
      line-height: 1.3;
      background: var(--ashi-agent-ink, #339c63);
      color: var(--ashi-on-ink, #0e1314);
    }
    ashi-mark > .ashi-mark-badge::before {
      content: "";
      width: 8px;
      height: 8px;
      border: 1.5px solid currentColor;
      border-radius: 50%;
    }
    ashi-mark:is(:state(agent-flagged), [data-state-agent-flagged]) > .ashi-mark-badge {
      background: var(--ashi-flag-ink, #a8830f);
    }
    ashi-mark:is(:state(agent-flagged), [data-state-agent-flagged]) > .ashi-mark-badge::before {
      border-radius: 0;
      transform: rotate(45deg);
    }
    ashi-mark:is(:state(reviewed), [data-state-reviewed]) > .ashi-mark-badge {
      background: transparent;
      color: var(--ashi-muted, #54625f);
      border-color: var(--ashi-muted, #54625f);
    }
    ashi-announcer > .ashi-announcer-region {
      position: absolute;
      width: 1px;
      height: 1px;
      margin: -1px;
      padding: 0;
      border: 0;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
    @media (prefers-reduced-motion: reduce) {
      ashi-mark {
        transition: none;
      }
    }
  }
`;

let adopted = false;

/** Adopts the default styles into the document once. */
export function adoptStyles(doc: Document = document): void {
  if (adopted) return;
  adopted = true;
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(CSS);
  doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
}
