/** A ramble cut into passages short enough to search with: whole sentences, at most twelve. */
export function passages(text: string): string[] {
  const out: string[] = [];
  let current = "";
  for (const sentence of text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean)) {
    if (current && current.length + sentence.length > 300) { out.push(current); current = ""; }
    current = current ? `${current} ${sentence}` : sentence;
  }
  if (current) out.push(current);
  return out.slice(0, 12).map((p) => p.slice(0, 1_000));
}
