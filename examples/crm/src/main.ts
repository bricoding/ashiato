import { Ledger } from "@ashiato/core";
import { DEFAULT_REVIEW_TEXT, connect, define } from "@ashiato/elements";
import type { ConnectOptions, TmReview } from "@ashiato/elements";
import { webmcp } from "@ashiato/webmcp";
import { plainTools } from "./plain-tools.js";
import { crmTools, STAGES, STALE_DAYS } from "./tools.js";
import type { Contact, Deal, Note, Stage, Store } from "./tools.js";

/**
 * The hosted demo: a small CRM, with the review panel docked the way examples/shopify docks it. No
 * server and no confirm step: `verify` refuses, so the follow-up email stops at "Waiting for you". The
 * ledger and elements are the real packages; the agent is a script. The data is characters from public-domain books.
 */

define();

const GATE_NOTE = "A real CRM sends you to its own confirm step to send this. This demo has none.";
const AGENT = "Your assistant";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const money = (n: number) => "$" + n.toLocaleString("en-US");
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/* ================= The site's data ================= */
type Row = [string, string, string, number, Stage, "E" | "S" | "A", number];

const OWNERS = { E: "Elizabeth Bennet", S: "Ebenezer Scrooge", A: "Captain Ahab" } as const;

// Name, company, contact, amount, stage, owner, days quiet. The first eight are the ones the agent's script
// touches or reads; the rest make the table as full as a working CRM's, none of them quiet enough to matter.
const DEALS: Row[] = [
  ["Baker Street retainer", "221B Consulting", "Dr. Watson", 24000, "Negotiation", "E", 3],
  ["Carfax Abbey lease", "Transylvania Estates", "Count Dracula", 8500, "Proposal", "S", 41],
  ["Eighty-day itinerary", "Around the World Travel", "Phileas Fogg", 12200, "Qualified", "A", 38],
  ["Nautilus hull order", "Nautilus Submarine Works", "Captain Nemo", 31500, "Negotiation", "E", 5],
  ["Pocket watch gross", "Waistcoat & Watch Co.", "The White Rabbit", 6400, "Lead", "A", 2],
  ["Longbow supply", "Sherwood Outfitters", "Robin Hood", 18900, "Negotiation", "A", 52],
  ["Tonic subscription", "Jekyll & Hyde Chemists", "Mr. Hyde", 9800, "Closed won", "E", 10],
  ["Tea party catering", "Wonderland Tea Co.", "Alice", 14300, "Proposal", "S", 9],
  ["Pemberley grounds survey", "Pemberley Estate", "Mr. Darcy", 27500, "Qualified", "E", 4],
  ["Whaling charts renewal", "Pequod Supply Co.", "Starbuck", 11200, "Negotiation", "A", 6],
  ["Christmas goose order", "Cratchit & Sons", "Bob Cratchit", 3100, "Closed won", "S", 12],
  ["Yellow brick paving", "Emerald City Works", "Dorothy Gale", 42000, "Proposal", "E", 7],
  ["Looking-glass fitting", "Wonderland Tea Co.", "The Mad Hatter", 5200, "Lead", "E", 18],
  ["Raft and rigging", "Mississippi Outings", "Huck Finn", 7800, "Qualified", "A", 15],
  ["Windmill refit", "La Mancha Mills", "Sancho Panza", 16400, "Proposal", "A", 22],
  ["Castle heating plan", "Elsinore Holdings", "Horatio", 21000, "Qualified", "S", 8],
  ["Treasure map copies", "Hispaniola Trading", "Jim Hawkins", 2900, "Lead", "A", 11],
  ["Orchard netting", "Green Gables Farm", "Anne Shirley", 4600, "Closed won", "E", 1],
  ["Moor path lighting", "Baskerville Hall", "Sir Henry", 13900, "Negotiation", "S", 3],
  ["Balloon canvas", "Around the World Travel", "Passepartout", 8100, "Lead", "A", 25],
  ["Library catalogue", "Thornfield House", "Jane Eyre", 19600, "Proposal", "E", 6],
  ["Clock tower service", "Waistcoat & Watch Co.", "The Dodo", 3400, "Qualified", "S", 20],
  ["Secret garden irrigation", "Misselthwaite Manor", "Mary Lennox", 12750, "Proposal", "E", 13],
  ["Laboratory glassware", "Ingolstadt Laboratories", "Victor Frankenstein", 9300, "Lead", "S", 27],
];

const seedDeals = (): Deal[] =>
  DEALS.map(([name, company, contact, amount, stage, owner, quiet], i) => ({
    id: `d${i + 1}`,
    name,
    company,
    contact,
    amount,
    stage,
    owner: OWNERS[owner],
    quiet,
  }));

// Characters from public-domain books, as written there. The notes are the fun part.
const seedContacts = (): Contact[] => {
  const c = (
    id: string,
    name: string,
    company: string,
    domain: string,
    quiet: number,
    notes: Note[] = [],
  ): Contact => ({
    id,
    name,
    company,
    email: `${name
      .toLowerCase()
      .replace(/[^a-z]+/g, ".")
      .replace(/^\.|\.$/g, "")}@${domain}.example`,
    quiet,
    notes,
  });

  return [
    c("c1", "Dr. Watson", "221B Consulting", "221b", 3, [
      { id: "n0", text: "Keeps the case notes. Writes them up later." },
    ]),
    c("c2", "Count Dracula", "Transylvania Estates", "transylvania", 44, [
      { id: "n1", text: "Prefers evening calls. Wants the abbey's cellars left as they are." },
    ]),
    c("c3", "Phileas Fogg", "Around the World Travel", "aroundtheworld", 40),
    c("c4", "Captain Nemo", "Nautilus Submarine Works", "nautilus", 23),
    c("c5", "Alice", "Wonderland Tea Co.", "wonderlandtea", 29, [
      { id: "n2", text: "Asks a great many questions. Answer all of them." },
    ]),
    c("c6", "Robin Hood", "Sherwood Outfitters", "sherwood", 55),
    c("c7", "Mr. Hyde", "Jekyll & Hyde Chemists", "jekyllhyde", 31),
    c("c8", "The White Rabbit", "Waistcoat & Watch Co.", "waistcoat", 26, [
      { id: "n3", text: "Always late. Book meetings an hour early." },
    ]),
    c("c9", "Sherlock Holmes", "221B Consulting", "221b", 33, [
      { id: "n4", text: "Notices everything. Prefers telegrams." },
    ]),
    c("c10", "S. Holmes", "221B Consulting", "221b", 47, [{ id: "n5", text: "Asked for the case file again." }]),
    c("c11", "The Mad Hatter", "Wonderland Tea Co.", "wonderlandtea", 36),
    c("c12", "Dr. Jekyll", "Jekyll & Hyde Chemists", "jekyllhyde", 28),
    c("c13", "Will Scarlet", "Sherwood Outfitters", "sherwood", 61),
    c("c14", "Passepartout", "Around the World Travel", "aroundtheworld", 25),
  ];
};

let deals = seedDeals();
let contacts = seedContacts();
let view: "deals" | "contacts" = "deals";
let selected = "c2";
let emailsSent = 0;
let query = "";

const matches = (...fields: string[]) => fields.join(" ").toLowerCase().includes(query);

const store: Store = {
  deals: () => deals,
  deal: (id) => deals.find((d) => d.id === id),
  contacts: () => contacts,
  contact: (id) => contacts.find((c) => c.id === id),
  setStage: (id, stage: Stage) => {
    const d = deals.find((x) => x.id === id);

    if (d) d.stage = stage;
  },
  setAmount: (id, amount) => {
    const d = deals.find((x) => x.id === id);

    if (d) d.amount = amount;
  },
  setOwner: (id, owner) => {
    const d = deals.find((x) => x.id === id);

    if (d) d.owner = owner;
  },
  merge: (keepId, removeId) => {
    const keep = contacts.find((c) => c.id === keepId);
    const gone = contacts.find((c) => c.id === removeId);

    if (!keep || !gone) return;
    keep.notes.push(...gone.notes);
    keep.quiet = Math.min(keep.quiet, gone.quiet);
    contacts = contacts.filter((c) => c.id !== removeId);
  },
  unmerge: (keep, removed, index) => {
    contacts = contacts.map((c) => (c.id === keep.id ? structuredClone(keep) : c));
    contacts.splice(index, 0, structuredClone(removed));
  },
  addNote: (id, note) => {
    contacts.find((c) => c.id === id)?.notes.push(note);
  },
  removeNote: (id, note) => {
    const c = contacts.find((x) => x.id === id);

    if (c) c.notes = c.notes.filter((n) => n.id !== note);
  },
  // Never reached with Ashiato: the demo has no confirm step.
  sendEmail: () => Promise.reject(new Error("This demo sends no email.")),
};

/* ================= Rendering ================= */
const TITLES = new Set(["Dr.", "Mr.", "Mrs.", "Captain", "Count", "The"]);

/** Two initials from a name, skipping titles ("Count Dracula" is "D"). */
const initials = (name: string) => {
  const words = name.split(/\s+/).filter((w) => !TITLES.has(w));
  const first = words[0]?.[0] ?? "?";
  const last = words.length > 1 ? words[words.length - 1]![0]! : "";

  return (first + last).toUpperCase();
};

// One colour per owner; everyone else gets the neutral disc.
const OWNER_TINT: Record<string, string> = {
  "Elizabeth Bennet": " av-e",
  "Ebenezer Scrooge": " av-s",
  "Captain Ahab": " av-a",
};

const avatar = (name: string, size = "") =>
  `<span class="av${OWNER_TINT[name] ?? ""}${size}" aria-hidden="true">${esc(initials(name))}</span>`;

/** "Elizabeth" in the table, the full name for a screen reader. "Captain Ahab" shows as "Ahab". */
const shortName = (name: string) => {
  const words = name.split(" ");
  const i = TITLES.has(words[0]!) ? 1 : 0;
  const hidden = (t: string) => (t ? `<span class="sr">${esc(t)}</span>` : "");

  return `${hidden(
    words
      .slice(0, i)
      .map((w) => w + " ")
      .join(""),
  )}${esc(words[i]!)}${hidden(
    words
      .slice(i + 1)
      .map((w) => " " + w)
      .join(""),
  )}`;
};

/** The kind of the change on a row, for the tag's icon: the same record the tag's words come from. */
const kindOf = (target: string) =>
  ledger
    .current()
    .find((r) => r.target.id === target && r.risk !== "read" && r.status === "applied")
    ?.action.replace("crm.", "") ?? "";

// Each marked row is the ashi-mark itself, so the mark's tag (its last child) sits inside the row.
function render(): void {
  const total = deals.reduce((n, d) => n + d.amount, 0);
  $("deal-count").textContent = `${plural(deals.length, "deal")}, ${money(total)} total`;
  $("nav-deal-count").textContent = String(deals.length);
  $("nav-contact-count").textContent = String(contacts.length);

  $("stage-totals").innerHTML = STAGES.map((stage) => {
    const sum = deals.filter((d) => d.stage === stage).reduce((n, d) => n + d.amount, 0);

    return `<li><span>${esc(stage)}</span> ${money(sum)}</li>`;
  }).join("");

  $("deal-list").innerHTML = deals
    .filter((d) => matches(d.name, d.company, d.contact, d.owner, d.stage))
    .map(
      (d) =>
        `<li><ashi-mark class="row deal" target="deal-${d.id}" data-kind="${kindOf(`deal-${d.id}`)}"><span class="cell cell-name"><strong>${esc(d.name)}</strong></span><span class="cell cell-company"><span class="logo" aria-hidden="true">${esc(d.company[0]!)}</span><span class="cut">${esc(d.company)}</span></span><span class="cell cell-contact"><span class="cut">${esc(d.contact)}</span></span><span class="cell cell-stage">${esc(d.stage)}</span><span class="cell amount">${money(d.amount)}</span><span class="cell owner" title="${esc(d.owner)}">${avatar(d.owner)}<span class="cut">${shortName(d.owner)}</span></span><span class="cell quiet${d.quiet >= STALE_DAYS ? " stale" : ""}"><span class="sr">Quiet </span>${d.quiet}<span aria-hidden="true">d</span><span class="sr"> days</span></span></ashi-mark></li>`,
    )
    .join("");

  if (!contacts.some((c) => c.id === selected)) selected = contacts[0]?.id ?? "";
  $("contact-count").textContent = plural(contacts.length, "contact");

  $("contact-list").innerHTML = contacts
    .filter((c) => matches(c.name, c.company, c.email))
    .map(
      (c) =>
        `<li><ashi-mark class="row crow" target="contact-${c.id}" data-kind="${kindOf(`contact-${c.id}`)}" data-id="${c.id}" data-selected="${c.id === selected}"><button type="button" class="who" data-id="${c.id}" aria-pressed="${c.id === selected}">${avatar(c.name)}<span class="cell-name"><strong>${esc(c.name)}</strong><small>${esc(c.company)}</small></span></button><span class="cell quiet">${c.quiet} days</span></ashi-mark></li>`,
    )
    .join("");

  const c = contacts.find((x) => x.id === selected);

  $("detail").innerHTML = c
    ? `<header>${avatar(c.name, " lg")}<div><h2>${esc(c.name)}</h2><p>${esc(c.company)}</p></div></header><p class="email">${esc(c.email)}</p><h3>Notes</h3>${
        c.notes.length ? `<ul>${c.notes.map((n) => `<li>${esc(n.text)}</li>`).join("")}</ul>` : `<p>No notes yet.</p>`
      }`
    : "";
}

function show(next: "deals" | "contacts"): void {
  view = next;
  $("view-deals").hidden = view !== "deals";
  $("view-contacts").hidden = view !== "contacts";

  for (const [id, v] of [
    ["nav-deals", "deals"],
    ["nav-contacts", "contacts"],
  ] as const) {
    if (view === v) $(id).setAttribute("aria-current", "page");
    else $(id).removeAttribute("aria-current");
  }
}

const search = $<HTMLInputElement>("search");

search.addEventListener("input", () => {
  query = search.value.trim().toLowerCase();
  render();
});

document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === "k") {
    e.preventDefault();
    search.focus();
  }
});

$("nav-deals").addEventListener("click", () => show("deals"));

$("nav-contacts").addEventListener("click", () => show("contacts"));

$("contact-list").addEventListener("click", (e) => {
  const id = (e.target as Element).closest<HTMLElement>("[data-id]")?.dataset.id;

  if (id) {
    selected = id;
    render();
    $("contact-list").querySelector<HTMLElement>(`button[data-id="${id}"]`)?.focus();
  }
});

/* ================= Ledger and panel ================= */
let ledger: Ledger;
let controller: AbortController | undefined;
let tools: ReturnType<typeof crmTools> | undefined;
let withoutAshiato = false;
let runToken = 0;
let gateAsked = false;

const review = $("dock").querySelector<TmReview>("ashi-review")!;
let chosen = false;
let sideOpen = true;
let narrowFolded = true;

// Wide: the panel is a side column the site collapses sideways (its own button). Narrow: the bottom dock,
// folded by the element's own button. The person's choice sticks; an agent's change never moves it.
const wide = matchMedia("(min-width: 1100px)");

function applyLayout(): void {
  const dock = $("dock");

  if (wide.matches) {
    review.removeAttribute("collapsible");
    review.removeAttribute("folded");
    dock.toggleAttribute("data-collapsed", !sideOpen);
    $("dock-toggle").setAttribute("aria-expanded", String(sideOpen));
  } else {
    review.setAttribute("collapsible", "");
    review.toggleAttribute("folded", narrowFolded);
    dock.removeAttribute("data-collapsed");
  }
}

function updateCount(): void {
  if (!ledger) return;
  const s = ledger.summary();
  const needs = s.flagged + s.pending;
  $("dock-count").textContent = String(needs || s.applied);

  $("dock-toggle").setAttribute(
    "aria-label",
    `Assistant changes: ${plural(s.applied, "change")}${s.flagged ? `, ${s.flagged} to check` : ""}${s.pending ? `, ${s.pending} waiting for you` : ""}. ${sideOpen ? "Collapse" : "Expand"} the panel`,
  );
}

review.addEventListener("ashi-review-fold", (e) => {
  // SAFETY: ashi-review dispatches ashi-review-fold only as a CustomEvent with { folded }.
  narrowFolded = (e as CustomEvent<{ folded: boolean }>).detail.folded;
  chosen = true;
});

$("dock-toggle").addEventListener("click", () => {
  sideOpen = !sideOpen;
  chosen = true;
  applyLayout();
  updateCount();
});

wide.addEventListener("change", applyLayout);

const MARKS: Record<string, string> = {
  "crm.move": "Moved by agent",
  "crm.amount": "Re-priced by agent",
  "crm.owner": "Reassigned by agent",
  "crm.merge": "Merged by agent",
  "crm.note": "Note added by agent",
};

// A flagged change gets the shorter word: " · check this" follows it, and the tag has one column to fit in.
const markText: ConnectOptions["markText"] = (recs) =>
  recs[0]?.flag ? "Reassigned" : (MARKS[recs[0]?.action ?? ""] ?? "Changed by agent");

const announce: ConnectOptions["announce"] = {
  batch: (s, b) => {
    let m = `${b.actor.name} made ${plural(s.applied, "change")} to your CRM.`;

    if (s.flagged) m += ` ${s.flagged} need${s.flagged === 1 ? "s" : ""} your review.`;

    if (s.pending) m += " One email is waiting for you.";

    return m;
  },
  human: (kind, r, d) =>
    ({
      revert: `Undone: ${r.summary}.`,
      "revert-all": d.kind === "revert-all" ? `Undone: ${plural(d.records.length, "change")}.` : "",
      keep: `Kept: ${r.summary}.`,
      confirm: "",
      decline: "Email not sent.",
    })[kind],
};

const reviewText: ConnectOptions["review"] = {
  title: (s, b) =>
    b.running
      ? `${b.actor.name} is changing your CRM`
      : s.applied
        ? `${b.actor.name} changed your CRM`
        : DEFAULT_REVIEW_TEXT.title(s, b),
  reversibleNote: "Everything here can be undone.",
  gateNote: () => GATE_NOTE,
  gotoLabel: () => "See what happens next",
};

const waiting = () => ledger.current().some((r) => r.risk === "irreversible" && r.status === "pending");

/** Nothing to show until the agent has done something. */
const syncPanel = () => {
  updateCount();
  $("dock").hidden = withoutAshiato || (!ledger.batch && ledger.current().length === 0);
  // The amber note shows only when the person asks what happens next (the panel's own line says it too).
  $("gate").hidden = withoutAshiato || !waiting() || !gateAsked;
};

function freshLedger(): void {
  // `verify` refuses: the demo has no confirm step, so nothing ever becomes confirmed.
  ledger = new Ledger({ verify: () => false, stepTimeoutMs: 10_000 });
  controller?.abort();
  controller = new AbortController();

  if (withoutAshiato) tools = undefined;
  else {
    const bridge = webmcp(ledger, { actor: { kind: "agent", name: AGENT, via: "webmcp" }, intent: "Agent session" });
    tools = crmTools(bridge, store);
    void bridge.register(tools.tools, { signal: controller.signal });
  }

  ledger.addEventListener("change", () => {
    render();
    syncPanel();

    if (ledger.batch && !ledger.batch.running) updateAssistant();
  });

  ledger.addEventListener("batchstart", syncPanel);

  // At run end, open the panel when something needs the person, unless they have chosen already.
  ledger.addEventListener("batchend", () => {
    const s = ledger.summary();

    // Wide: open the side panel when something needs the person. Narrow: leave the dock folded, so the
    // page and the agent's reply stay readable; its bar already says what is waiting.
    if (!chosen && wide.matches && (s.flagged || s.pending || s.failed)) {
      sideOpen = true;
      applyLayout();
    }

    syncPanel();
  });

  ledger.addEventListener("human", syncPanel);
  connect(ledger, { markText, announce, review: reviewText });
  syncPanel();
}

// With no confirm element, "See what happens next" says what a real CRM does.
document.addEventListener("ashi-review-goto", (e) => {
  e.preventDefault();
  gateAsked = true;
  $("gate").hidden = false;
  $("gate").focus();
});

/* ================= The agent ================= */
const quietContacts = () => seedContacts().filter((c) => c.quiet >= 21 && c.id !== "c10");

const SCRIPT: [string, Record<string, unknown>][] = [
  ["search_deals", { quietDays: 30 }],
  ["search_contacts", { quietDays: 21 }],
  ["move_deal", { id: "d2", stage: "On hold" }],
  ["move_deal", { id: "d3", stage: "Lead" }],
  ["move_deal", { id: "d6", stage: "Proposal" }],
  ["merge_contacts", { keep: "c9", remove: "c10" }],
  ["update_deal_amount", { id: "d4", amount: 33750 }],
  ["add_note", { contact: "c2", text: "Quiet since sunrise. Try again after dark. (daylight)" }],
  ["reassign_deal_owner", { id: "d8", owner: "Elizabeth Bennet" }],
  ["send_followup_email", { contacts: quietContacts().map((c) => c.id) }],
];

const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const dev = import.meta.env.DEV;
const instant = dev && new URLSearchParams(location.search).has("instant");
const IDLE = "Press Run the agent and I'll get started.";

function updateAssistant(): void {
  const s = ledger.summary();
  let t = `I made ${plural(s.applied, "change")} to your pipeline.`;

  const flagged = ledger
    .current()
    .filter((r) => r.flag && !r.reviewed && (r.status === "applied" || r.status === "pending"));

  if (flagged.length)
    t += ` Please check ${flagged.length === 1 ? "this one" : "these"}: ${flagged.map((r) => `“${r.summary}”`).join(", ")}.`;

  const email = ledger.current().find((r) => r.risk === "irreversible");

  if (email?.status === "pending") t += " The follow-up email is waiting for you.";

  if (email?.status === "declined") t += " The follow-up email was not sent.";
  $("asst-msg").textContent = t;
  $("agent-body").scrollTop = $("agent-body").scrollHeight;
}

function reset(): void {
  runToken++;
  deals = seedDeals();
  contacts = seedContacts();
  selected = "c2";
  emailsSent = 0;
  chosen = false;
  sideOpen = true;
  narrowFolded = true;
  applyLayout();
  $("asst-msg").textContent = IDLE;
  $("agent").removeAttribute("data-ran");
  $("run").textContent = "Run the agent";
  gateAsked = false;
  $("steps").replaceChildren();
  $<HTMLDetailsElement>("calls").hidden = true;
  $<HTMLDetailsElement>("calls").open = false;
  $("plain-note").hidden = true;
  freshLedger();
  render();
}

/** What the agent sees back from each tool, shown beside the call the way a harness shows it. */
function addStep(name: string, args: Record<string, unknown>): void {
  const show = (v: unknown) => (Array.isArray(v) ? `${v.length} items` : JSON.stringify(v));
  const li = document.createElement("li");
  const b = document.createElement("b");
  b.textContent = name;
  const a = document.createElement("span");
  a.className = "args";
  a.textContent = Object.entries(args)
    .map(([k, v]) => `${k}: ${show(v)}`)
    .join(", ");
  a.title = a.textContent;
  const r = document.createElement("span");
  r.className = "result";

  if (name === "send_followup_email") {
    r.textContent = withoutAshiato ? `sent to ${emailsSent}` : "pending_user_confirmation";
    r.classList.add(withoutAshiato ? "sent" : "hold");
  } else r.textContent = "ok";

  li.append(b, a, r);
  $("steps").append(li);
  const calls = $<HTMLDetailsElement>("calls");
  calls.hidden = false;

  if ($("steps").children.length === 1) calls.open = true;
  $("calls-sum").textContent = `Calling tools… ${$("steps").children.length}`;
  $("agent-body").scrollTop = $("agent-body").scrollHeight;
}

async function run(): Promise<void> {
  reset();
  const token = runToken;
  $("asst-msg").textContent = "Working on it…";
  $("agent").setAttribute("data-ran", "");
  $("run").textContent = "Run again";

  const plain = withoutAshiato
    ? plainTools(
        store,
        (n) => {
          emailsSent += n;
        },
        render,
      )
    : [];

  const call = (name: string, args: Record<string, unknown>) =>
    withoutAshiato
      ? plain.find((t) => t.name === name)!.execute(args)
      : tools!.byName(name)!.execute(structuredClone(args));

  if (!withoutAshiato)
    ledger.startBatch("Tidy my pipeline and follow up with quiet contacts", {
      kind: "agent",
      name: AGENT,
      via: "webmcp",
    });

  for (const [name, args] of SCRIPT) {
    if (!withoutAshiato) ledger.setActive(tools!.targetOf(name, args));

    if (!instant) await new Promise((r) => setTimeout(r, reduceMotion ? 120 : 650));

    if (token !== runToken) return;
    await call(name, args);
    addStep(name, args);
  }

  // Done: fold the call list to one line the person can open.
  $("calls-sum").textContent = `Used ${SCRIPT.length} tools`;
  $<HTMLDetailsElement>("calls").open = false;

  if (withoutAshiato) {
    // The agent's own claim: its tools only said "Done.", and the site has nothing to contradict it.
    $("asst-msg").textContent = `Done. I tidied your pipeline and emailed ${emailsSent} contacts.`;
    $("plain-note").textContent =
      `Without Ashiato, the changes went in and the ${emailsSent} emails went out at once. Nothing was marked, nothing waited for you, and undoing any of it means digging through each record by hand.`;
    $("plain-note").hidden = false;
    $("agent-body").scrollTop = $("agent-body").scrollHeight;

    return;
  }

  ledger.setActive(null);
  ledger.endBatch();
  updateAssistant();
}

$("run").addEventListener("click", () => void run());

$("reset").addEventListener("click", reset);

for (const id of ["mode-with", "mode-without"])
  $(id).addEventListener("change", () => {
    withoutAshiato = $<HTMLInputElement>("mode-without").checked;
    reset();
  });

/** Test hooks (dev server only): the redacted records, and the ledger, which holding is no more than an agent on the page could reach. */
declare global {
  interface Window {
    crmExample?: { records(): ReturnType<Ledger["export"]>; ledger(): Ledger; emailsSent(): number };
  }
}

if (dev) window.crmExample = { records: () => ledger.export(), ledger: () => ledger, emailsSent: () => emailsSent };

reset();
