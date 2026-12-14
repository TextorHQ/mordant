/**
 * The Snowball English (Porter2) stemmer, which Postgres's `english` text search configuration uses, so that the
 * timeline counts shared words the way Mordant's `to_tsvector('english', ...)` matches them. A test holds it to
 * PGlite's lexemes on every word of the paraphrase wordings.
 */
const VOWEL = /[aeiouy]/;
const isVowel = (c: string | undefined) => c !== undefined && VOWEL.test(c);
const DOUBLES = ["bb", "dd", "ff", "gg", "mm", "nn", "pp", "rr", "tt"];
const LI_ENDING = /[cdeghkmnrt]/;
const EXCEPTIONS: Record<string, string> = {
  skis: "ski", skies: "sky", dying: "die", lying: "lie", tying: "tie", idly: "idl", gently: "gentl", ugly: "ugli", early: "earli", only: "onli", singly: "singl",
  sky: "sky", news: "news", howe: "howe", atlas: "atlas", cosmos: "cosmos", bias: "bias", andes: "andes",
};
const AFTER_1A = new Set(["inning", "outing", "canning", "herring", "earring", "proceed", "exceed", "succeed"]);
const ING_KEPT = new Set(["inn", "out", "cann", "herr", "earr", "even"]);

/** The start of the region after the first non-vowel that follows a vowel, from `from`. */
function regionAfter(w: string, from: number): number {
  for (let i = from + 1; i < w.length; i++) if (!isVowel(w[i]) && isVowel(w[i - 1])) return i + 1;
  return w.length;
}

/** A short syllable ends at `i`: a non-vowel, a vowel, then a non-vowel other than w, x or Y; or a vowel then a non-vowel at the start. */
function shortSyllableAt(w: string, end: number): boolean {
  if (end === 2) return isVowel(w[0]) && !isVowel(w[1]);
  const [a, b, c] = [w[end - 3], w[end - 2], w[end - 1]];
  return !isVowel(a) && isVowel(b) && !isVowel(c) && c !== "w" && c !== "x" && c !== "Y";
}

export function stem(input: string): string {
  let w = input.toLowerCase();
  if (w.length <= 2) return w;
  if (EXCEPTIONS[w]) return EXCEPTIONS[w]!;
  if (w.startsWith("'")) w = w.slice(1);
  if (w[0] === "y") w = `Y${w.slice(1)}`;
  for (let i = 1; i < w.length; i++) if (w[i] === "y" && isVowel(w[i - 1])) w = `${w.slice(0, i)}Y${w.slice(i + 1)}`;

  const r1 = /^(gener|commun|arsen)/.test(w) ? w.match(/^(gener|commun|arsen)/)![0].length : regionAfter(w, 0);
  const r2 = regionAfter(w, r1);
  const inR1 = (suffix: string) => w.length - suffix.length >= r1;
  const inR2 = (suffix: string) => w.length - suffix.length >= r2;
  const longest = (suffixes: string[]) => suffixes.filter((s) => w.endsWith(s)).sort((a, b) => b.length - a.length)[0];

  // Step 0
  const s0 = longest(["'s'", "'s", "'"]);
  if (s0) w = w.slice(0, -s0.length);
  // Step 1a
  const s1a = longest(["sses", "ied", "ies", "us", "ss", "s"]);
  if (s1a === "sses") w = `${w.slice(0, -4)}ss`;
  else if (s1a === "ied" || s1a === "ies") w = w.length > 4 ? `${w.slice(0, -3)}i` : `${w.slice(0, -3)}ie`;
  else if (s1a === "s" && /[aeiouy]/.test(w.slice(0, -2))) w = w.slice(0, -1);
  if (AFTER_1A.has(w)) return w;
  // Step 1b
  const s1b = longest(["eed", "eedly", "ed", "edly", "ing", "ingly"]);
  if (s1b === "eed" || s1b === "eedly") {
    if (inR1(s1b)) w = `${w.slice(0, -s1b.length)}ee`;
  } else if (s1b) {
    const base = w.slice(0, -s1b.length);
    // Postgres's Snowball keeps these whole: "evening" is not "even" + "ing".
    if ((s1b === "ing" || s1b === "ingly") && ING_KEPT.has(base)) return w.replace(/Y/g, "y");
    if (/[aeiouy]/.test(base)) {
      w = base;
      if (/(at|bl|iz)$/.test(w)) w += "e";
      else if (DOUBLES.some((d) => w.endsWith(d))) w = w.slice(0, -1);
      else if (shortSyllableAt(w, w.length) && r1 >= w.length) w += "e";
    }
  }
  // Step 1c
  if (/[yY]$/.test(w) && w.length > 2 && !isVowel(w[w.length - 2])) w = `${w.slice(0, -1)}i`;
  // Step 2
  const STEP2: [string, string][] = [
    ["ization", "ize"], ["ational", "ate"], ["fulness", "ful"], ["ousness", "ous"], ["iveness", "ive"], ["tional", "tion"], ["biliti", "ble"], ["lessli", "less"],
    ["entli", "ent"], ["ation", "ate"], ["alism", "al"], ["aliti", "al"], ["ousli", "ous"], ["iviti", "ive"], ["fulli", "ful"], ["enci", "ence"], ["anci", "ance"],
    ["abli", "able"], ["izer", "ize"], ["ator", "ate"], ["alli", "al"], ["bli", "ble"], ["ogi", "og"], ["li", ""],
  ];
  const s2 = STEP2.find(([s]) => w.endsWith(s));
  if (s2 && inR1(s2[0])) {
    const [s, to] = s2;
    if (s === "ogi") { if (w[w.length - 4] === "l") w = `${w.slice(0, -3)}og`; }
    else if (s === "li") { if (LI_ENDING.test(w[w.length - 3] ?? "")) w = w.slice(0, -2); }
    else w = w.slice(0, -s.length) + to;
  }
  // Step 3
  const STEP3: [string, string][] = [["ational", "ate"], ["tional", "tion"], ["alize", "al"], ["icate", "ic"], ["iciti", "ic"], ["ative", ""], ["ical", "ic"], ["ness", ""], ["ful", ""]];
  const s3 = STEP3.find(([s]) => w.endsWith(s));
  if (s3 && inR1(s3[0]) && (s3[0] !== "ative" || inR2(s3[0]))) w = w.slice(0, -s3[0].length) + s3[1];
  // Step 4
  const STEP4 = ["ement", "ance", "ence", "able", "ible", "ment", "ant", "ent", "ism", "ate", "iti", "ous", "ive", "ize", "ion", "al", "er", "ic"];
  const s4 = STEP4.find((s) => w.endsWith(s));
  if (s4 && inR2(s4)) {
    if (s4 !== "ion") w = w.slice(0, -s4.length);
    else if (/[st]$/.test(w.slice(0, -3))) w = w.slice(0, -3);
  }
  // Step 5
  if (w.endsWith("e") && (inR2("e") || (inR1("e") && !shortSyllableAt(w, w.length - 1)))) w = w.slice(0, -1);
  else if (w.endsWith("ll") && inR2("l")) w = w.slice(0, -1);
  return w.replace(/Y/g, "y");
}
