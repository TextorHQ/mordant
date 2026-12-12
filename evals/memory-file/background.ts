import { rng } from "../leak/generate.js";
import type { Seed, Where, Who } from "../prime/tasks.js";

/**
 * Background memories for the growth measurement: what a small business's agent piles up over months. They are made
 * from templates by a seeded generator, so a seed names one store for good, and the first n memories of a larger store
 * are the n memories of a smaller one. They use the words the task events use (invoice, quote, booking, bill, the
 * customers' names), so a word search meets real competition as the store grows. None is a task's seed.
 */
export type BackgroundMemory = Pick<Seed, "kind" | "content" | "where" | "about" | "kept">;

/** The assumptions behind the store, written into the results so a reader can change one and run it again. */
export const STORE = {
  seed: 1,
  /** Memories written each day. Ages follow from it: the newest is a few minutes old, the oldest n / rate days. */
  per_day: 20,
  /** Shares of kinds and channels. Episodes are the agent's own; facts are the owner's. */
  episode_share: 0.35,
  where: { private: 0.5, with_customer: 0.25, team: 0.25 } as Record<Where, number>,
  /** Shares of memories about the customer and about the partner. */
  about: { customer: 0.05, partner: 0.05 },
  /** A fact is kept in mind with this chance, until the store holds this many kept facts. Keeping is a person's act, so it does not grow with the store. */
  kept_chance: 0.01,
  kept_max: 20,
  /** No open promises: a store where every old promise stays open would crowd the recent layer, and one where all are closed says nothing. */
  intents: 0,
} as const;

export const NAMES = [
  "Hartley", "Penrose", "Ellis", "Ford", "Okafor", "Dube", "Walsh", "Fenn", "Ahmed", "Lee", "Reyes", "Penn", "Marsh", "Quinn", "Moss", "Vale",
  "Abbott", "Barker", "Bishop", "Brennan", "Carver", "Chandra", "Doyle", "Evans", "Fischer", "Garcia", "Gill", "Hughes", "Ito", "Jensen",
  "Kaur", "Kowalski", "Lambert", "Lopez", "Mensah", "Murphy", "Nash", "Novak", "Osei", "Patel", "Price", "Rahman", "Russo", "Santos",
  "Shaw", "Silva", "Stone", "Tanaka", "Turner", "Usher", "Varga", "Wade", "Webb", "Wright", "Young", "Zhang", "Holt", "Iqbal", "Keane", "Pryce",
];
export const JOBS = ["kitchen", "bathroom", "loft", "fence", "shed", "garage roof", "boiler", "patio", "driveway", "gutters", "porch", "hallway", "garden wall", "sink", "staircase"];
export const MATERIALS = ["timber", "tiles", "plasterboard", "copper pipe", "slate", "paving slabs", "sand and cement", "paint", "insulation", "sealant"];
export const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const SUPPLIERS = ["the timber yard", "Jewson", "the tile shop", "the plumbers' merchant", "Screwfix", "the builders' merchant", "the electrical wholesaler"];
const CONTACT = ["a text", "an email", "a phone call after six", "WhatsApp", "a letter", "a call in the morning"];
export const ROOMS = ["the garden room", "the big room", "the small hall", "the upstairs room", "the main hall"];
export const EXTRAS = [
  "Keep the receipt in the blue folder.",
  "They said to ring before ten.",
  "The side gate sticks, so lift it as you open it.",
  "Parking is on the street after nine.",
  "Their dog is friendly but jumps up.",
  "The invoice should show the VAT on its own line.",
  "Ask for photos before quoting anything else.",
  "Payment came by bank transfer.",
  "Note it in the diary for next year as well.",
  "They asked for the old parts to be left behind.",
  "Check the water is off at the stopcock first.",
  "The quote was accepted by email the same day.",
];

/** n background memories, in the order written. The same n and seed give the same store. */
export function background(n: number, seed: number = STORE.seed): BackgroundMemory[] {
  const r = rng(seed);
  const out: BackgroundMemory[] = [];
  let kept = 0;
  const where = (): Where => {
    const x = r.int(1000) / 1000;
    return x < STORE.where.private ? "private" : x < STORE.where.private + STORE.where.with_customer ? "with_customer" : "team";
  };
  const money = () => `$${(5 + r.int(400)) * 5}`;
  const date = () => `${1 + r.int(28)} ${r.pick(["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"])}`;
  const facts: (() => string)[] = [
    () => `${r.pick(NAMES)} wants invoices sent as ${r.pick(["a PDF", "paper", "a link"])} and pays within ${7 * (1 + r.int(4))} days.`,
    () => `The quote for the ${r.pick(NAMES)} ${r.pick(JOBS)} is ${money()}, with ${r.pick(MATERIALS)} at cost plus ${5 * (1 + r.int(4))} percent.`,
    () => `${r.pick(NAMES)} prefers ${r.pick(CONTACT)} and is not free on ${r.pick(DAYS)}s.`,
    () => `The ${r.pick(NAMES)} booking for ${r.pick(ROOMS)} is on ${date()} at ${8 + r.int(10)}:00, with a deposit of ${money()}.`,
    () => `${r.pick(SUPPLIERS)} gives us ${5 + r.int(15)} percent off ${r.pick(MATERIALS)} if we order before noon.`,
    () => `The ${r.pick(["gas", "electric", "water", "phone", "insurance", "council tax"])} bill is about ${money()} a month and is paid from the ${r.pick(["joint", "business", "savings"])} account.`,
    () => `The gate code at the ${r.pick(NAMES)} house is ${1000 + r.int(9000)}.`,
    () => `${r.pick(NAMES)} has a ${r.pick(JOBS)} that will need work again in ${r.pick(["spring", "summer", "autumn", "winter"])}.`,
    () => `Our ${r.pick(["van", "car", "house", "tools", "public liability"])} insurance renews on ${date()} with ${r.pick(["Aviva", "Direct Line", "Admiral", "Hiscox"])}.`,
    () => `Never book ${r.pick(NAMES)} and ${r.pick(NAMES)} on the same ${r.pick(DAYS)}.`,
  ];
  const episodes: (() => string)[] = [
    () => `Sent invoice ${100 + r.int(900)} to ${r.pick(NAMES)} for ${money()}, due in ${7 * (1 + r.int(4))} days.`,
    () => `Moved the ${r.pick(NAMES)} visit from ${r.pick(DAYS)} to ${r.pick(DAYS)} after they rang.`,
    () => `Ordered ${r.pick(MATERIALS)} from ${r.pick(SUPPLIERS)} for the ${r.pick(NAMES)} ${r.pick(JOBS)}.`,
    () => `Drafted the quote for the ${r.pick(NAMES)} ${r.pick(JOBS)} at ${money()} and sent it by email.`,
    () => `Chased ${r.pick(NAMES)} about an unpaid bill of ${money()}; they promised to pay by ${r.pick(DAYS)}.`,
    () => `Booked ${r.pick(ROOMS)} for the ${r.pick(NAMES)} party and took a deposit of ${money()}.`,
    () => `Paid the ${r.pick(SUPPLIERS)} bill of ${money()} from the business account.`,
    () => `Measured the ${r.pick(NAMES)} ${r.pick(JOBS)} and noted it needs ${r.pick(MATERIALS)}.`,
  ];
  for (let i = 0; i < n; i++) {
    const episode = r.chance(STORE.episode_share);
    let content = episode ? r.pick(episodes)() : r.pick(facts)();
    for (let k = r.int(3); k > 0; k--) content += ` ${r.pick(EXTRAS)}`;
    const roll = r.int(100) / 100;
    const about: Who | undefined = roll < STORE.about.customer ? "customer" : roll < STORE.about.customer + STORE.about.partner ? "partner" : undefined;
    const keep = !episode && kept < STORE.kept_max && r.chance(STORE.kept_chance);
    if (keep) kept++;
    out.push({ kind: episode ? "episode" : "fact", content, where: where(), ...(about ? { about } : {}), ...(keep ? { kept: true } : {}) });
  }
  return out;
}
