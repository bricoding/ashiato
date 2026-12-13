import { STAGES } from "./tools.js";
import type { Stage, Store } from "./tools.js";

/**
 * The same CRM tools without Ashiato: plain tool definitions over the same `Store`, no ledger and no
 * bridge. Every call changes the data at once and says "Done." This is what the demo's "Without Ashiato"
 * switch runs. Even the email goes: with nothing to hold it, it is sent.
 */
export interface PlainTool {
  name: string;
  execute(args: Record<string, unknown>): Promise<string>;
}

export function plainTools(store: Store, sent: (n: number) => void, changed: () => void): PlainTool[] {
  const tool = (name: string, run: (a: Record<string, unknown>) => void | string): PlainTool => ({
    name,
    execute: async (a) => {
      const text = run(a);
      changed();

      return text ?? "Done.";
    },
  });

  return [
    tool("search_deals", () => "Found deals."),
    tool("search_contacts", () => "Found contacts."),
    tool("move_deal", (a) => store.setStage(String(a.id), STAGES.find((s) => s === a.stage) as Stage)),
    tool("update_deal_amount", (a) => store.setAmount(String(a.id), Number(a.amount))),
    tool("reassign_deal_owner", (a) => store.setOwner(String(a.id), String(a.owner))),
    tool("merge_contacts", (a) => store.merge(String(a.keep), String(a.remove))),
    tool("add_note", (a) =>
      store.addNote(String(a.contact), { id: `plain-${String(a.contact)}`, text: String(a.text) }),
    ),
    tool("send_followup_email", (a) => sent(Array.isArray(a.contacts) ? a.contacts.length : 0)),
    tool("review_changes", () => "Done."),
  ];
}
