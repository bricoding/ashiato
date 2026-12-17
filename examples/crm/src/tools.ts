import type { ChangeRecord, Target } from "@ashiato/core";
import type { Bridge, Description, WrappedTool } from "@ashiato/webmcp";

/**
 * The CRM's WebMCP tools. The site writes every word the person reads (`describe`), sets each tool's
 * risk, and owns each change (`execute`) and its undo (`revert`). The agent only supplies arguments.
 * The data is characters from public-domain books, as written there.
 */

export const STAGES = ["Lead", "Qualified", "Proposal", "Negotiation", "On hold", "Closed won"] as const;

export type Stage = (typeof STAGES)[number];

export interface Deal {
  id: string;
  name: string;
  company: string;
  /** The person at the company this deal is with. */
  contact: string;
  amount: number;
  stage: Stage;
  owner: string;
  /** Days since anyone touched it. */
  quiet: number;
}

export interface Note {
  id: string;
  text: string;
}

export interface Contact {
  id: string;
  name: string;
  company: string;
  email: string;
  /** Days since anyone wrote to them. */
  quiet: number;
  notes: Note[];
}

/** The parts of the site's data the tools use. */
export interface Store {
  deals(): readonly Deal[];
  deal(id: string): Deal | undefined;
  contacts(): readonly Contact[];
  contact(id: string): Contact | undefined;
  setStage(id: string, stage: Stage): void;
  setAmount(id: string, amount: number): void;
  setOwner(id: string, owner: string): void;
  /** Moves the duplicate's notes onto the kept contact and removes the duplicate. */
  merge(keep: string, remove: string): void;
  /** Puts both contacts back as they were, the duplicate at its old place in the list. */
  unmerge(keep: Contact, removed: Contact, index: number): void;
  addNote(contact: string, note: Note): void;
  removeNote(contact: string, note: string): void;
  /** Runs only when the person confirms. The demo has no confirm step, so it never runs. */
  sendEmail(email: EmailAfter, record: ChangeRecord): Promise<void>;
}

export type Recipient = { id: string; name: string; email: string };

/** What the person approves, frozen when the agent calls send_followup_email. */
export type EmailAfter = { subject: string; recipients: Recipient[] };

const money = (n: number) => "$" + n.toLocaleString("en-US");
const stage = { type: "string", enum: [...STAGES] };
const id = { type: "string", description: 'Record id, for example "d2" or "c9".' };

/** Contacts and deals whose last touch is at least this many days ago count as quiet or stale. */
export const STALE_DAYS = 30;
export const QUIET_DAYS = 21;

export const FOLLOWUP_SUBJECT = "Checking in on your proposal";

export function crmTools(bridge: Bridge, store: Store) {
  const deal = (v: unknown): Deal => {
    const d = typeof v === "string" ? store.deal(v) : undefined;

    if (!d) throw new Error(`There is no deal "${String(v)}".`);

    return d;
  };

  const contact = (v: unknown): Contact => {
    const c = typeof v === "string" ? store.contact(v) : undefined;

    if (!c) throw new Error(`There is no contact "${String(v)}".`);

    return c;
  };

  const inStage = (v: unknown): Stage => {
    if (!STAGES.includes(v as Stage)) throw new Error(`stage must be one of: ${STAGES.join(", ")}.`);

    return v as Stage;
  };

  const args = <T>(a: unknown) => (a && typeof a === "object" ? a : {}) as T;

  /** An undo puts back `before`; if the deal has changed since, it would undo that too. */
  const dealIs = (idv: string, field: "stage" | "amount" | "owner", value: string | number) => {
    const d = store.deal(idv);

    if (!d) return "That deal is gone, so there is nothing to undo here.";

    return d[field] === value
      ? true
      : `${d.name} has changed since. Undo would overwrite that change, so it was left as it is.`;
  };

  type MoveArgs = { id: string; stage: Stage };

  type AmountArgs = { id: string; amount: number };

  type OwnerArgs = { id: string; owner: string };

  type MergeArgs = { keep: string; remove: string };

  type NoteArgs = { contact: string; text: string };

  type EmailArgs = { contacts: string[] };

  type NoteAfter = NoteArgs & { note: string };

  const describe = {
    search_deals: (): Description => ({ target: { id: "deals", label: "Deals" }, summary: "Looked at deals" }),
    search_contacts: (): Description => ({
      target: { id: "contacts", label: "Contacts" },
      summary: "Looked at contacts",
    }),
    move_deal: (a: MoveArgs): Description => {
      const d = deal(a.id);
      const to = inStage(a.stage);

      if (d.stage === to) throw new Error(`${d.name} is already in ${to}.`);

      return {
        target: { id: "deal-" + d.id, label: d.name },
        before: { id: d.id, stage: d.stage },
        summary: `Moved ${d.company} to ${to}`,
        beforeText: d.stage,
        afterText: to,
      };
    },
    update_deal_amount: (a: AmountArgs): Description => {
      const d = deal(a.id);

      if (!Number.isInteger(a.amount) || a.amount <= 0) throw new Error("amount must be a whole number above zero.");

      if (d.amount === a.amount) throw new Error(`${d.name} is already ${money(a.amount)}.`);

      return {
        target: { id: "deal-" + d.id, label: d.name },
        before: { id: d.id, amount: d.amount },
        summary: `Changed the ${d.company} amount`,
        beforeText: money(d.amount),
        afterText: money(a.amount),
      };
    },
    reassign_deal_owner: (a: OwnerArgs): Description => {
      const d = deal(a.id);

      if (typeof a.owner !== "string" || !a.owner.trim()) throw new Error("owner is required.");

      if (d.owner === a.owner) throw new Error(`${d.name} is already owned by ${a.owner}.`);

      return {
        target: { id: "deal-" + d.id, label: d.name },
        before: { id: d.id, owner: d.owner },
        summary: `Reassigned ${d.company} to ${a.owner}`,
        beforeText: d.owner,
        afterText: a.owner,
        // The site always flags an owner change the agent worked out for itself.
        flag: { reason: `Owner guessed from the signature on the Mad Hatter's email.` },
      };
    },
    merge_contacts: (a: MergeArgs): Description => {
      const keep = contact(a.keep);
      const gone = contact(a.remove);

      if (keep.id === gone.id) throw new Error("keep and remove must be different contacts.");

      return {
        target: { id: "contact-" + keep.id, label: keep.name },
        before: { keep: structuredClone(keep), removed: structuredClone(gone), index: store.contacts().indexOf(gone) },
        summary: `Merged ${gone.name} into ${keep.name}`,
        beforeText: `${keep.name} and ${gone.name}`,
        afterText: keep.name,
      };
    },
    add_note: (a: NoteArgs): Description => {
      const c = contact(a.contact);

      if (typeof a.text !== "string" || !a.text.trim()) throw new Error("text is required.");

      return {
        target: { id: "contact-" + c.id, label: c.name },
        before: { contact: c.id, notes: c.notes.length },
        summary: `Added a note to ${c.name}`,
        afterText: a.text,
      };
    },
    send_followup_email: (a: EmailArgs): Description => {
      const people = recipientsOf(a);

      return {
        target: { id: "email", label: "Follow-up email" },
        summary: `Send follow-up email to ${people.length} contacts`,
        afterText: `“${FOLLOWUP_SUBJECT}” to ${people.length} contacts`,
        expiresAt: Date.now() + 24 * 60 * 60 * 1000,
      };
    },
  };

  const recipientsOf = (a: EmailArgs): Recipient[] => {
    const ids = Array.isArray(a?.contacts) ? a.contacts : [];

    if (!ids.length || ids.length > 50) throw new Error("contacts must list 1 to 50 contact ids.");

    return [...new Set(ids)].map((v) => {
      const c = contact(v);

      return { id: c.id, name: c.name, email: c.email };
    });
  };

  const safe =
    <A>(f: (a: A) => Description) =>
    (a: A) =>
      f(args<A>(a));

  const wrapped: WrappedTool[] = [
    bridge.wrapTool(
      {
        name: "search_deals",
        description: "Read deals. Lists each deal's stage, owner and days since anyone touched it.",
        inputSchema: { type: "object", properties: { quietDays: { type: "integer", minimum: 0 } } },
        execute: (a: { quietDays?: number }) => {
          const min = typeof a?.quietDays === "number" ? a.quietDays : 0;

          return store
            .deals()
            .filter((d) => d.quiet >= min)
            .map((d) => `${d.id} ${d.name}: ${d.stage}, ${money(d.amount)}, ${d.owner}, quiet ${d.quiet} days`)
            .join("; ");
        },
      },
      { risk: "read", action: "deals.read", describe: safe(describe.search_deals) },
    ),
    bridge.wrapTool(
      {
        name: "search_contacts",
        description: "Read contacts. Lists each contact's company and days since anyone wrote to them.",
        inputSchema: { type: "object", properties: { quietDays: { type: "integer", minimum: 0 } } },
        execute: (a: { quietDays?: number }) => {
          const min = typeof a?.quietDays === "number" ? a.quietDays : 0;

          return store
            .contacts()
            .filter((c) => c.quiet >= min)
            .map((c) => `${c.id} ${c.name} (${c.company}), quiet ${c.quiet} days`)
            .join("; ");
        },
      },
      { risk: "read", action: "contacts.read", describe: safe(describe.search_contacts) },
    ),
    bridge.wrapTool(
      {
        name: "move_deal",
        description: "Move a deal to another stage. The person can undo it.",
        inputSchema: { type: "object", properties: { id, stage }, required: ["id", "stage"] },
        execute: (a: MoveArgs) => store.setStage(a.id, a.stage),
      },
      {
        risk: "reversible",
        action: "crm.move",
        describe: safe(describe.move_deal),
        canRevert: (r: ChangeRecord) => dealIs((r.after as MoveArgs).id, "stage", (r.after as MoveArgs).stage),
        revert: (r: ChangeRecord) => {
          const b = r.before as { id: string; stage: Stage };
          store.setStage(b.id, b.stage);
        },
      },
    ),
    bridge.wrapTool(
      {
        name: "update_deal_amount",
        description: "Change a deal's amount. The person can undo it.",
        inputSchema: {
          type: "object",
          properties: { id, amount: { type: "integer", minimum: 1 } },
          required: ["id", "amount"],
        },
        execute: (a: AmountArgs) => store.setAmount(a.id, a.amount),
      },
      {
        risk: "reversible",
        action: "crm.amount",
        describe: safe(describe.update_deal_amount),
        canRevert: (r: ChangeRecord) => dealIs((r.after as AmountArgs).id, "amount", (r.after as AmountArgs).amount),
        revert: (r: ChangeRecord) => {
          const b = r.before as { id: string; amount: number };
          store.setAmount(b.id, b.amount);
        },
      },
    ),
    bridge.wrapTool(
      {
        name: "reassign_deal_owner",
        description: "Give a deal to another owner. The person is asked to check it, and can undo it.",
        inputSchema: {
          type: "object",
          properties: { id, owner: { type: "string" } },
          required: ["id", "owner"],
        },
        execute: (a: OwnerArgs) => store.setOwner(a.id, a.owner),
      },
      {
        risk: "reversible",
        action: "crm.owner",
        describe: safe(describe.reassign_deal_owner),
        canRevert: (r: ChangeRecord) => dealIs((r.after as OwnerArgs).id, "owner", (r.after as OwnerArgs).owner),
        revert: (r: ChangeRecord) => {
          const b = r.before as { id: string; owner: string };
          store.setOwner(b.id, b.owner);
        },
      },
    ),
    bridge.wrapTool(
      {
        name: "merge_contacts",
        description:
          "Merge a duplicate contact into the one to keep. The duplicate's notes move over. The person can undo it.",
        inputSchema: {
          type: "object",
          properties: { keep: id, remove: id },
          required: ["keep", "remove"],
        },
        execute: (a: MergeArgs) => store.merge(a.keep, a.remove),
      },
      {
        risk: "reversible",
        action: "crm.merge",
        describe: safe(describe.merge_contacts),
        canRevert: (r: ChangeRecord) => {
          const a = r.after as MergeArgs;

          return store.contact(a.keep) && !store.contact(a.remove)
            ? true
            : "One of these contacts has changed since, so the merge can't be undone here.";
        },
        revert: (r: ChangeRecord) => {
          const b = r.before as { keep: Contact; removed: Contact; index: number };
          store.unmerge(b.keep, b.removed, b.index);
        },
      },
    ),
    bridge.wrapTool(
      {
        name: "add_note",
        description: "Add a note to a contact. The person can undo it.",
        inputSchema: {
          type: "object",
          properties: { contact: id, text: { type: "string", maxLength: 300 } },
          required: ["contact", "text"],
        },
        annotations: { destructiveHint: false },
        execute: (a: NoteAfter) => store.addNote(a.contact, { id: a.note, text: a.text }),
      },
      {
        risk: "reversible",
        action: "crm.note",
        describe: safe(describe.add_note),
        // The note's id is the site's, fixed when the agent calls, so the undo takes out exactly this note.
        after: (a: NoteArgs): NoteAfter => {
          const x = args<NoteArgs>(a);

          return {
            contact: x.contact,
            text: x.text,
            note: `agent-${x.contact}-${store.contact(x.contact)?.notes.length ?? 0}`,
          };
        },
        canRevert: (r: ChangeRecord) => {
          const a = r.after as NoteAfter;

          return store.contact(a.contact)?.notes.some((n) => n.id === a.note) ? true : "That note is already gone.";
        },
        revert: (r: ChangeRecord) => {
          const a = r.after as NoteAfter;
          store.removeNote(a.contact, a.note);
        },
      },
    ),
    bridge.wrapTool(
      {
        name: "send_followup_email",
        description:
          "Prepare the follow-up email for these contacts. The person must confirm it on the site; until then nothing is sent. Call review_changes after this, last.",
        inputSchema: {
          type: "object",
          properties: { contacts: { type: "array", items: id, minItems: 1, maxItems: 50 } },
          required: ["contacts"],
        },
        // Runs only when the person confirms, never on the agent's call.
        execute: (e: EmailAfter, { record }) => store.sendEmail(e, record),
      },
      {
        risk: "irreversible",
        action: "email.send",
        describe: safe(describe.send_followup_email),
        // What the person approves is this list and this subject, frozen now.
        after: (a: EmailArgs): EmailAfter => ({
          subject: FOLLOWUP_SUBJECT,
          recipients: recipientsOf(args<EmailArgs>(a)),
        }),
      },
    ),
    bridge.finishTool({
      name: "review_changes",
      description:
        "Call last, once, after every other change and after send_followup_email. Shows the person what changed and what waits for them, and returns the same.",
    }),
  ];

  /** The target a call would change, for the simulated agent's presence between steps. */
  const targetOf = (name: string, a: unknown): Target | null => {
    const d = describe[name as keyof typeof describe] as ((a: never) => Description) | undefined;

    try {
      return d ? d(args<never>(a)).target : null;
    } catch {
      return null;
    }
  };

  return { tools: wrapped, byName: (name: string) => wrapped.find((t) => t.name === name), targetOf };
}
