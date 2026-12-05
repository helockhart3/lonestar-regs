// Retrieval: county/species detection + BM25 search over general regulation chunks.

const STOP = new Set("a an and are as at be by can do does for from have how i if in is it may me my of on or the to what when where which who will with you your this that there their than then".split(" "));

export function tokenize(s) {
  return (s.toLowerCase().match(/[a-z0-9]+/g) || [])
    .filter((w) => !STOP.has(w))
    .map((w) => (w.length > 4 && w.endsWith("es") && !w.endsWith("ses") ? w.slice(0, -2) : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w));
}

export class BM25 {
  constructor(docs, k1 = 1.2, b = 0.75) {
    this.k1 = k1; this.b = b; this.docs = docs;
    this.tf = []; this.df = new Map(); this.len = [];
    for (const d of docs) {
      const toks = tokenize(`${d.title} ${d.section} ${d.section} ${d.text}`);
      const m = new Map();
      for (const t of toks) m.set(t, (m.get(t) || 0) + 1);
      this.tf.push(m); this.len.push(toks.length);
      for (const t of m.keys()) this.df.set(t, (this.df.get(t) || 0) + 1);
    }
    this.avg = this.len.reduce((a, c) => a + c, 0) / Math.max(1, docs.length);
  }
  search(query, k = 6, boost = () => 1) {
    const qc = new Map();
    for (const t of tokenize(query)) qc.set(t, (qc.get(t) || 0) + 1);
    const N = this.docs.length;
    const scores = this.docs.map((d, i) => {
      let s = 0;
      for (const [t, w] of qc) {
        const f = this.tf[i].get(t);
        if (!f) continue;
        const idf = Math.log(1 + (N - this.df.get(t) + 0.5) / (this.df.get(t) + 0.5));
        s += Math.min(w, 3) * idf * ((f * (this.k1 + 1)) / (f + this.k1 * (1 - this.b + (this.b * this.len[i]) / this.avg)));
      }
      return { i, s: s * boost(d) };
    });
    return scores.filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, k).map((x) => this.docs[x.i]);
  }
}

// Species keyword map -> county-page species names + species page slug.
export const SPECIES = [
  { name: "White-tailed Deer", page: "white-tailed-deer", kw: /\b(deer|whitetail|white-tail|white tail|buck|bucks|doe|antlerless|antler|spike|fawn|mldp|muzzleloader)\b/i },
  { name: "Mule Deer", page: "mule-deer", kw: /\b(mule deer|muley|muleys)\b/i },
  { name: "Wild Turkey", page: "turkey", kw: /\b(turkey|turkeys|gobbler|gobblers|hen|hens|jake|rio grande|eastern turkey)\b/i },
  { name: "Dove", page: "dove", kw: /\b(dove|doves|mourning|white-winged|whitewing|white wing)\b/i },
  { name: "Duck", page: "duck", kw: /\b(duck|ducks|mallard|mallards|pintail|wood duck|canvasback|redhead|scaup|merganser|coot|waterfowl|wigeon|gadwall)\b/i },
  { name: "Teal", page: "blue-winged-green-winged-and-cinnamon-teal", kw: /\b(teal)\b/i },
  { name: "Goose", page: "goose", kw: /\b(goose|geese|snow goose|canada|specklebelly|speck|waterfowl)\b/i },
  { name: "Quail", page: "quail", kw: /\b(quail|bobwhite|blue quail|scaled quail|upland)\b/i },
  { name: "Pheasant", page: "pheasant", kw: /\b(pheasant|pheasants|upland)\b/i },
  { name: "Chachalaca", page: "chachalaca", kw: /\b(chachalaca)\b/i },
  { name: "Sandhill Crane", page: "sandhill-crane", kw: /\b(crane|cranes|sandhill)\b/i },
  { name: "Javelina", page: "javelina", kw: /\b(javelina|javelinas|peccary)\b/i },
  { name: "Squirrel", page: "squirrel", kw: /\b(squirrel|squirrels)\b/i },
  { name: "Pronghorn", page: "pronghorn", kw: /\b(pronghorn|antelope)\b/i },
  { name: "Rails, Gallinules and Moorhens", page: "king-and-clapper-rails", kw: /\b(rail|rails|gallinule|gallinules|moorhen|moorhens)\b/i },
  { name: "Wilson's Snipe (Common Snipe or Jacksnipe)", page: "wilsons-snipe-common-snipe-or-jacksnipe", kw: /\b(snipe|jacksnipe)\b/i },
  { name: "Woodcock", page: "woodcock", kw: /\b(woodcock)\b/i },
  { name: "Rabbits and Hares", page: "rabbits-and-hares", kw: /\b(rabbit|rabbits|hare|hares|jackrabbit|cottontail)\b/i },
];

export function detectSpecies(text) {
  const found = SPECIES.filter((s) => s.kw.test(text));
  // "mule deer" alone should not also pull white-tailed deer.
  if (found.some((s) => s.name === "Mule Deer") && !/\b(whitetail|white-tail|white tail|white-tailed)\b/i.test(text)) {
    return found.filter((s) => s.name !== "White-tailed Deer");
  }
  return found;
}

// County names that are also common words need "X County" (or "X Co") to match.
const STRICT = new Set(["hunt", "real", "king", "lamb", "bee", "rains", "wise", "young", "bell", "hill", "hall", "jack", "clay", "brown", "gray", "hood", "lee", "falls", "crane", "camp", "orange", "wood", "liberty", "loving", "trinity", "red river", "moore", "walker", "potter", "baker", "mason", "parker", "smith", "johnson", "wilson", "jackson", "houston", "dallas", "austin", "victoria"]);

export function detectCounties(text, countyIndex) {
  const hits = [];
  const lower = " " + text.toLowerCase().replace(/[^a-z' ]/g, " ").replace(/\s+/g, " ") + " ";
  for (const [slug, name] of countyIndex) {
    const n = name.toLowerCase().replace(/[^a-z' ]/g, " ");
    const alt = n.replace(/'/g, "");
    let pos = -1;
    for (const form of new Set([n, alt, n.replace(/\s/g, "")])) {
      const needle = STRICT.has(n) ? ` ${form} county ` : ` ${form} `;
      const p = lower.indexOf(needle);
      if (p >= 0 && (pos < 0 || p < pos)) pos = p;
      if (STRICT.has(n)) {
        const p2 = lower.indexOf(` ${form} co `);
        if (p2 >= 0 && (pos < 0 || p2 < pos)) pos = p2;
      }
    }
    if (pos >= 0) hits.push({ slug, name, pos, len: n.length });
  }
  // Prefer longer names when overlapping (e.g., "Deaf Smith" over "Smith").
  hits.sort((a, b) => a.pos - b.pos || b.len - a.len);
  const out = [];
  let lastEnd = -1;
  for (const h of hits) {
    if (h.pos < lastEnd) continue;
    out.push(h);
    lastEnd = h.pos + h.len + 1;
  }
  return out.map(({ slug, name }) => ({ slug, name }));
}

// Light query expansion so everyday words reach the regulation vocabulary.
const SYN = [
  [/\b(feeder|feeders|corn|bait|baiting|baited)\b/i, "bait baited feeder legal lawful game animals"],
  [/\b(night|dark|spotlight|light|lights|thermal)\b/i, "night artificial light shooting hours"],
  [/\b(son|daughter|kid|kids|child|children|minor|teen|\d{1,2}[ -]?(year|yr)s?[ -]?old)\b/i, "youth under 17 age license hunter education"],
  [/\b(nonresident|non-resident|out of state|out-of-state|visiting|visitor)\b/i, "non-resident license"],
  [/\b(bow|bows|archery|compound)\b/i, "archery endorsement"],
  [/\b(crossbow|crossbows)\b/i, "crossbow archery"],
  [/\b(suppressor|silencer|suppressed)\b/i, "suppressor"],
  [/\b(drone|drones|aircraft)\b/i, "drone aircraft"],
  [/\b(rifle|rifles|gun|guns|shotgun|caliber|firearm|pistol|handgun)\b/i, "firearm"],
  [/\b(public land|public hunting|wma|walk-in)\b/i, "public hunting permit"],
  [/\b(tag|tags|tagging|digital)\b/i, "tag tagging"],
  [/\b(report|reporting|harvest log)\b/i, "harvest reporting"],
  [/\b(license|licence|permit)\b/i, "license"],
  [/\b(hog|hogs|pig|pigs|boar)\b/i, "feral hog"],
  [/\b(education|course|safety class)\b/i, "hunter education"],
];
export function expandQuery(q) {
  return SYN.filter(([re]) => re.test(q)).map(([, add]) => add).join(" ");
}
