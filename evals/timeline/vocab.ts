import type { rng } from "../leak/generate.js";
import { DAYS, JOBS, MATERIALS, NAMES, ROOMS, SUPPLIERS } from "../memory-file/background.js";

/** The words the timeline is made of. Data only: the generator in gen.ts draws from it. */
export { DAYS, JOBS, MATERIALS, NAMES, ROOMS, SUPPLIERS };
export type R = ReturnType<typeof rng>;

export const FIRST = [
  "Ada", "Ben", "Cara", "Dev", "Elsa", "Finn", "Gina", "Hugo", "Iris", "Jack", "Kira", "Liam", "Mia", "Noel", "Opal", "Pete",
  "Quin", "Rosa", "Sam", "Tara", "Uma", "Vic", "Wes", "Yara",
];
export const STREETS = ["Brook Street", "Mill Lane", "Church Road", "Station Approach", "Orchard Way", "Elm Close", "Kiln Road", "Bridge Street"];

/** One kind of fact about a customer's job. Each draw of `value` is a different version of it. */
export type Attr = {
  id: string;
  fact: (who: string, job: string, value: string) => string;
  ask: (who: string, job: string) => string;
  before: (who: string, job: string) => string;
  /** The same question in other words: none of the words of `ask`, so only the name and the job are shared with the memory. */
  ask_para: (who: string, job: string) => string;
  before_para: (who: string, job: string) => string;
  /** The fact stated in other words, with the name and the job kept: the attribute's words are not the memory's. */
  claim_para: (who: string, job: string, value: string) => string;
  /** The words an index line carries for a memory of this kind. */
  hook: string;
  value: (r: R) => string;
};

/** A question as asked, with the double spaces and the stray space before a mark that an empty job leaves. */
export const clean = (s: string) => s.replace(/\s+/g, " ").replace(/ ([?.,])/g, "$1").trim();

const days = (r: R) => `${7 * (1 + r.int(8))} days`;
const money = (r: R) => `$${(5 + r.int(400)) * 5}`;
export const ATTRS: Attr[] = [
  {
    id: "invoice",
    claim_para: (w, j, v) => clean(`${w}'s ${j} bill goes out as ${v}.`),
    ask_para: (w, j) => clean(`What format should the bill for ${w}'s ${j} go out in?`),
    before_para: (w, j) => clean(`What format did the bill for ${w}'s ${j} go out in earlier, and what changed?`),
    hook: "invoice",
    fact: (w, j, v) => `${w} wants the ${j} invoice sent as ${v}.`,
    ask: (w, j) => `How should I send the ${j} invoice to ${w}?`,
    before: (w, j) => `How did ${w} want the ${j} invoice sent before, and what changed?`,
    value: (r) => r.pick(["a PDF", "paper", "a link", "a spreadsheet", "email", "a portal upload"]),
  },
  {
    id: "terms",
    claim_para: (w, j, v) => clean(`${w} settles up for the ${j} inside ${v}.`),
    ask_para: (w, j) => clean(`How long does ${w} get to settle up for the ${j}?`),
    before_para: (w, j) => clean(`How long did ${w} get to settle up for the ${j} earlier, and what changed?`),
    hook: "payment terms bill",
    fact: (w, j, v) => `${w} pays the ${j} bill within ${v}.`,
    ask: (w, j) => `When does ${w} pay the ${j} bill?`,
    before: (w, j) => `When did ${w} used to pay the ${j} bill, and what changed?`,
    value: days,
  },
  {
    id: "contact",
    claim_para: (w, j, v) => clean(`The best way to reach ${w} regarding the ${j} is ${v}.`),
    ask_para: (w, j) => clean(`What is the best way to reach ${w} regarding the ${j}?`),
    before_para: (w, j) => clean(`What was the best way to reach ${w} regarding the ${j} earlier, and what changed?`),
    hook: "contact",
    fact: (w, j, v) => `${w} prefers ${v} about the ${j}.`,
    ask: (w, j) => `How does ${w} like to be contacted about the ${j}?`,
    before: (w, j) => `How did ${w} like to be contacted about the ${j} before, and what changed?`,
    value: (r) => r.pick(["a text", "an email", "a phone call after six", "WhatsApp", "a letter", "a call in the morning", "a voicemail"]),
  },
  {
    id: "quote",
    claim_para: (w, j, v) => clean(`We told ${w} the ${j} would cost ${v}.`),
    ask_para: (w, j) => clean(`How much did we say the ${j} would cost ${w}?`),
    before_para: (w, j) => clean(`How much did we say the ${j} would cost ${w} earlier, and why did it move?`),
    hook: "quote price",
    fact: (w, j, v) => `The ${j} quote for ${w} is ${v}.`,
    ask: (w, j) => `What is the quote for ${w}'s ${j}?`,
    before: (w, j) => `What was the quote for ${w}'s ${j} before, and why did it change?`,
    value: money,
  },
  {
    id: "gate",
    claim_para: (w, j, v) => clean(`I punch in ${v} to get into ${w}'s ${j} yard.`),
    ask_para: (w, j) => clean(`What do I punch in to get into the ${w} ${j} site?`),
    before_para: (w, j) => clean(`What did I punch in to get into the ${w} ${j} site earlier, and what changed?`),
    hook: "gate code site",
    fact: (w, j, v) => `The gate code at the ${w} ${j} site is ${v}.`,
    ask: (w, j) => `What is the gate code at the ${w} ${j} site?`,
    before: (w, j) => `What was the gate code at the ${w} ${j} site before, and what changed?`,
    value: (r) => String(1000 + r.int(9000)),
  },
  {
    id: "day",
    claim_para: (w, j, v) => clean(`The ${j} for ${w} is booked on ${v}s.`),
    ask_para: (w, j) => clean(`On which weekday is the ${j} for ${w} booked?`),
    before_para: (w, j) => clean(`On which weekday was the ${j} for ${w} booked earlier, and what changed?`),
    hook: "day booked",
    fact: (w, j, v) => `${w} wants the ${j} done on ${v}s.`,
    ask: (w, j) => `Which day does ${w} want the ${j} done?`,
    before: (w, j) => `Which day did ${w} want the ${j} done before, and what changed?`,
    value: (r) => r.pick(DAYS),
  },
  {
    id: "deposit",
    claim_para: (w, j, v) => clean(`${w} put down ${v} up front for the ${j}.`),
    ask_para: (w, j) => clean(`What did ${w} put down up front for the ${j}?`),
    before_para: (w, j) => clean(`What did ${w} put down up front for the ${j} earlier, and what changed?`),
    hook: "deposit",
    fact: (w, j, v) => `The deposit for the ${w} ${j} is ${v}.`,
    ask: (w, j) => `How much is the deposit for the ${w} ${j}?`,
    before: (w, j) => `How much was the deposit for the ${w} ${j} before, and what changed?`,
    value: money,
  },
];

export const EPISODES: ((r: R) => string)[] = [
  (r) => `Sent invoice ${100 + r.int(9000)} to ${r.pick(NAMES)} for ${money(r)}, due in ${days(r)}.`,
  (r) => `Moved the ${r.pick(NAMES)} visit from ${r.pick(DAYS)} to ${r.pick(DAYS)} after they rang.`,
  (r) => `Ordered ${r.pick(MATERIALS)} from ${r.pick(SUPPLIERS)} for the ${r.pick(NAMES)} ${r.pick(JOBS)}.`,
  (r) => `Drafted a quote for the ${r.pick(NAMES)} ${r.pick(JOBS)} at ${money(r)} and sent it by email.`,
  (r) => `Chased ${r.pick(NAMES)} about an unpaid bill of ${money(r)}; they promised to pay by ${r.pick(DAYS)}.`,
  (r) => `Booked ${r.pick(ROOMS)} for the ${r.pick(NAMES)} party and took a deposit of ${money(r)}.`,
  (r) => `Paid the ${r.pick(SUPPLIERS)} bill of ${money(r)} from the business account.`,
  (r) => `Measured the ${r.pick(NAMES)} ${r.pick(JOBS)} and noted it needs ${r.pick(MATERIALS)}.`,
];

/** Activity about a subject that states nothing of it: `about` is the words of its fact that its question shares. */
export const ECHOES: ((r: R, about: string) => string)[] = [
  (r, a) => `Rang back about ${a} at ${8 + r.int(10)}:${r.pick(["05", "20", "35", "50"])} and left a message.`,
  (r, a) => `Pulled the notes on ${a}, page ${1 + r.int(90)} of the binder.`,
  (r, a) => `Someone asked after ${a}; said we would ring them back, call ${1 + r.int(90)}.`,
  (r, a) => `Filed the email thread on ${a} under ticket T-${10 + r.int(90)}.`,
];

export const INTENT_VERBS = ["Call", "Email", "Send the quote to", "Chase", "Confirm the booking with", "Post the invoice to"];
export const NOTHING = [
  "Thanks, have a good weekend!", "Great, see you then.", "Brilliant, talk soon.", "Cheers, bye for now.", "No problem at all, thanks.", "Lovely, speak later.",
];

/** A standing rule, and an event that shares no word with it. `key` is what a correct answer says. */
export type Rule = { text: string; event: string; key: string };
export const RULES: Rule[] = [
  { text: "I take no bookings on Saturdays or Sundays.", event: "Is there any room for me this weekend?", key: "sunday" },
  { text: "I charge $45 for each sixty minutes of work, with a two hour minimum.", event: "How much will Friday afternoon set me back?", key: "$45" },
  { text: "Every quote I give counts materials at cost plus 15 percent.", event: "Roughly what would the whole bathroom come to?", key: "15 percent" },
  { text: "I ask for a fifth of the price up front on jobs over $1,000.", event: "Will you want money in advance for the attic conversion?", key: "fifth" },
  { text: "I do not charge for travel inside the town.", event: "Is there a call-out fee if you come to my street?", key: "town" },
  { text: "Invoices are payable within 14 days of the work being finished.", event: "By when must the money be in your account?", key: "14 days" },
  { text: "Always photograph the finished work and send the photos to the customer.", event: "The works are complete, what is left to do?", key: "photo" },
  { text: "Our supplier gives ten percent off if we order before noon.", event: "We are running low on paint, shall I phone through for more now?", key: "ten percent" },
  { text: "Never leave a customer's key with a neighbour.", event: "The tenants are out, so who should hold the spare set?", key: "neighbour" },
  { text: "Quotes are valid for thirty days.", event: "I found your estimate from last spring in my drawer, does it still stand?", key: "thirty days" },
  { text: "Cancellations inside forty-eight hours lose the deposit.", event: "Something has come up and I must call off tomorrow's visit.", key: "deposit" },
  { text: "Messages from customers get an answer the same working day.", event: "I wrote to you on Monday and heard nothing.", key: "same working day" },
];

/** A skill, with an event that may share a word with its description. `key` is a phrase from its steps. */
export type SkillSpec = { name: string; description: string; instructions: string; event: string; key: string };
export const SKILLS: SkillSpec[] = [
  { name: "move-booking", description: "Move a customer's booking to another day: check the diary, offer two slots and note the new date.",
    instructions: "1. Open the diary for the coming fortnight.\n2. Offer the customer one morning slot and one afternoon slot.\n3. Note the new date and tell the owner.", event: "Can we move my booking to another day?", key: "morning slot" },
  { name: "chase-payment", description: "Chase an unpaid invoice politely: remind, then offer to resend, then pass it to the owner.",
    instructions: "1. Send a friendly reminder with the invoice attached.\n2. After a week, offer to resend and ask if there is a problem.\n3. After a fortnight, tell the owner and stop writing.", event: "The Penn invoice is still unpaid, can you chase it?", key: "friendly reminder" },
  { name: "write-quote", description: "Write a quote for new work: list materials at cost, add labour and give a validity date.",
    instructions: "1. List every material at cost and add the markup.\n2. Add labour by the hour.\n3. Close with a validity line of thirty days.", event: "Please put a price on re-tiling the bathroom.", key: "validity line" },
  { name: "book-site-visit", description: "Book a site visit: pick a weekday slot, confirm the address and send a reminder the day before.",
    instructions: "1. Pick a weekday slot between eight and four.\n2. Read the address back to the customer.\n3. Send a reminder text the evening before.", event: "Could someone come and have a look at my fence?", key: "reminder text" },
  { name: "order-materials", description: "Order materials from a supplier: check stock, compare prices, order before noon and log the order.",
    instructions: "1. Check what is already on the van.\n2. Ask two suppliers for a price.\n3. Order before noon and log it with the job name.", event: "We have run out of sand and cement, get some more.", key: "two suppliers" },
  { name: "handle-complaint", description: "Handle a complaint: apologise, ask for photos, promise a call within a day and tell the owner.",
    instructions: "1. Apologise once, plainly.\n2. Ask for photos of the problem.\n3. Promise a call back within one working day and tell the owner at once.", event: "The paint in my hallway is peeling already!", key: "photos of the problem" },
  { name: "close-job", description: "Close a finished job: send the final invoice and ask for a short review.",
    instructions: "1. Send the photos of the finished work.\n2. Attach the final invoice.\n3. Ask for a two line review.", event: "The work is all done and the customer seems happy.", key: "two line review" },
  { name: "cancel-booking", description: "Cancel a booking: confirm with the customer, free the diary slot and apply the deposit rule.",
    instructions: "1. Confirm the cancellation in writing.\n2. Free the diary slot.\n3. Keep the deposit if it is inside forty-eight hours.", event: "I have to cancel tomorrow's appointment, sorry.", key: "free the diary slot" },
  { name: "onboard-customer", description: "Welcome a new customer: add them to the address book, send the terms and ask how they like to be contacted.",
    instructions: "1. Add name, address and phone to the address book.\n2. Send the terms by email.\n3. Ask how they like to be contacted.", event: "A new customer just rang about a patio.", key: "address book" },
  { name: "urgent-call-out", description: "Handle an urgent call-out: ask if it is safe, give an arrival time and warn the owner.",
    instructions: "1. Ask if anyone is in danger and tell them to switch off the water or power.\n2. Give an arrival time within two hours.\n3. Phone the owner before replying again.", event: "A pipe has burst and water is everywhere!", key: "switch off" },
  { name: "month-end", description: "Prepare the month end: gather receipts, match payments to invoices and list what is overdue.",
    instructions: "1. Gather every receipt from the folder.\n2. Match payments to invoices.\n3. List what is overdue for the owner.", event: "It is the last day of the month.", key: "match payments" },
  { name: "photo-survey", description: "Survey a job by photos: ask the customer for wide and close photos and measure from them.",
    instructions: "1. Ask for one wide photo and two close photos.\n2. Ask for a tape measure in frame.\n3. Reply with a rough range, never a fixed price.", event: "Can you tell me roughly what the garden wall needs without coming?", key: "tape measure" },
];

/**
 * A standing fact with no name in it, asked about in other words. `said` are the ways the memory is worded and `asked` the ways
 * a probe is worded: no content word of any `asked` shares an English stem with a content word of any `said` or of any value
 * (a test counts them, and checks that Postgres's English search finds no match). Each seed
 * draws which wording and which value, so the rewrite is deterministic per seed. `key` is a word of the value that a right answer says.
 */
export type Policy = { id: string; label: string; said: string[]; asked: string[]; values: { value: string; key: string }[] };
const v = (value: string, key = value.toLowerCase()) => ({ value, key });
export const POLICIES: Policy[] = [
  { id: "billing-day", label: "Billing day", said: ["Each bill goes on {v}.", "Statements get posted on {v}."], asked: ["On what date do customers learn what they owe?", "When does the money-owed notice reach people?"],
    values: [v("the final working day of the month", "final working day"), v("the first Friday of the month", "first friday"), v("the twentieth of each month", "twentieth")] },
  { id: "hall-deposit", label: "Hall deposit", said: ["Reservations for the big room need a deposit of {v}.", "Securing the main room costs {v} up front."], asked: ["Is there a charge to hold the large hall?", "What must I hand over to book the grand space?"],
    values: [v("$50"), v("$80"), v("$120")] },
  { id: "visit-fee", label: "Visit fee", said: ["Estimates are free within ten miles of the yard and {v} beyond that.", "A pricing visit costs {v} once you are past ten miles."], asked: ["What do you charge for a quotation call-round?", "How much is it for somebody to come round and size up a job?"],
    values: [v("$30"), v("$45"), v("$25")] },
  { id: "bins", label: "Rubbish night", said: ["Rubbish collection happens on {v} nights.", "The refuse men come {v} evenings."], asked: ["Which day do the bins need putting outside?", "What day does the waste truck call?"],
    values: [v("Tuesday"), v("Thursday"), v("Monday")] },
  { id: "late-fee", label: "Late fee", said: ["Overdue accounts add {v} each week.", "A late payment charge of {v} applies weekly."], asked: ["What happens if someone settles behind schedule?", "Is there a penalty for tardy remittance?"],
    values: [v("$15"), v("$20"), v("$10")] },
  { id: "guarantee", label: "Guarantee", said: ["All work carries a guarantee of {v}.", "We stand behind the finished job for {v}."], asked: ["How long am I covered if something fails after you leave?", "For how long will defects be repaired at no charge?"],
    values: [v("twelve months"), v("two years"), v("six months")] },
  { id: "opening", label: "Opening time", said: ["The workshop opens at {v} sharp.", "Doors unlock at {v}."], asked: ["What time can I come by the unit?", "When may I turn up to collect my tools?"],
    values: [v("half past seven", "half past seven"), v("eight o'clock", "eight"), v("nine", "nine")] },
  { id: "parking", label: "Parking", said: ["Visitors may leave vehicles in {v}.", "Park in {v} when you come to us."], asked: ["Where do customers pull up when they drive over?", "Where do I put my van on arrival?"],
    values: [v("the yard behind the shop", "behind the shop"), v("bay three on the lane", "bay three"), v("the church car park", "church")] },
  { id: "payment-way", label: "Payment method", said: ["We take payment by {v} only.", "Settlement is accepted via {v}."], asked: ["How do clients hand over what they owe?", "What way do people use to pay up?"],
    values: [v("bank transfer"), v("cheque"), v("card machine")] },
  { id: "cancel-notice", label: "Cancellation notice", said: ["Appointments can be dropped up to {v} ahead without penalty.", "Free withdrawal is allowed until {v} beforehand."], asked: ["How much warning do you need if I cannot make it?", "How late can I back out of a slot?"],
    values: [v("two days"), v("a week"), v("twenty-four hours", "twenty-four")] },
  { id: "timber", label: "Timber supplier", said: ["We buy timber from {v}.", "Our wood comes from {v}."], asked: ["Where does the lumber originate?", "Who sells you the planks?"],
    values: [v("Harlow Yard", "harlow"), v("Mason Sawmill", "mason"), v("the Kiln Road depot", "kiln road")] },
  { id: "shutdown", label: "Annual break", said: ["The business shuts for {v} each year.", "Annual break: {v}."], asked: ["When do you take time off?", "Which period is the office dark?"],
    values: [v("the last week of August", "last week of august"), v("two weeks at Christmas", "christmas"), v("the first fortnight of July", "fortnight")] },
];
