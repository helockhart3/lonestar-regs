// Build step: downloads the 2026-27 TPWD Outdoor Annual hunting pages and
// writes public/kb.json (the knowledge base the answer API searches).
// Runs on Vercel at deploy time: `node scripts/build-kb.mjs`.
import { writeFileSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import { htmlToText, extractMain, parseCountyPage, chunkDoc } from "../lib/html.mjs";

const BASE = "https://tpwd.texas.gov";
const OA = BASE + "/regulations/outdoor-annual";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

// Species kept from county pages (the mainstream game species).
export const KEEP_SPECIES = [
  "White-tailed Deer", "Mule Deer", "Wild Turkey", "Dove", "Duck", "Teal", "Goose",
  "Quail", "Pheasant", "Chachalaca", "Sandhill Crane", "Javelina", "Squirrel",
  "Rails, Gallinules and Moorhens", "Wilson's Snipe (Common Snipe or Jacksnipe)",
  "Woodcock", "Pronghorn", "Rabbits and Hares",
];

// General regulation pages (statewide rules, licenses, species overviews).
const DOC_PATHS = [
  "/hunting/new-this-year-hunting",
  "/hunting/2026-2027-hunting-season-dates",
  "/hunting/general-regulations/laws-penalties-restitution",
  "/hunting/general-regulations/definitions",
  "/hunting/general-regulations/means-and-methods",
  "/hunting/general-regulations/restricted-areas-in-counties",
  "/hunting/general-regulations/after-killing-a-deer",
  "/hunting/general-regulations/processing-in-camp",
  "/hunting/general-regulations/cold-storage-processing-and-taxidermy",
  "/hunting/general-regulations/proof-of-sex",
  "/hunting/general-regulations/transfer-of-wildlife",
  "/hunting/nongame-and-other-species",
  "/hunting/air-gun-arrow-gun-regulations",
  "/hunting/migratory-game-bird-regulations",
  "/hunting/migratory-game-bird-regulations/definitions",
  "/hunting/migratory-game-bird-regulations/general-rules",
  "/hunting/migratory-game-bird-regulations/methods",
  "/hunting/migratory-game-bird-regulations/stamps-permits-and-certification",
  "/hunting/migratory-game-bird-regulations/illegal-species",
  "/hunting/cwd",
  "/hunting/hunter-education",
  "/licenses/hunting-licenses-and-permits",
  "/licenses/hunting-licenses-and-permits/hunting-licenses",
  "/licenses/hunting-licenses-and-permits/combination-hunting-and-fishing-license-packages",
  "/licenses/hunting-licenses-and-permits/hunting-permits-certifications",
  "/licenses/hunting-licenses-and-permits/hunting-endorsements",
  "/licenses/hunting-licenses-and-permits/harvest-information-program",
  "/licenses/tagging-instructions/tagging-deer",
  "/licenses/tagging-instructions/tagging-turkey",
  "/licenses/tagging-instructions/digitaltags",
  "/regs/season-types/archery-only",
  "/regs/season-types/muzzleloader",
  "/regs/season-types/youth-only",
  "/regs/animals/white-tailed-deer",
  "/regs/animals/mule-deer",
  "/regs/animals/turkey",
  "/regs/animals/dove",
  "/regs/animals/duck",
  "/regs/animals/blue-winged-green-winged-and-cinnamon-teal",
  "/regs/animals/goose",
  "/regs/animals/quail",
  "/regs/animals/pheasant",
  "/regs/animals/chachalaca",
  "/regs/animals/sandhill-crane",
  "/regs/animals/javelina",
  "/regs/animals/squirrel",
  "/regs/animals/pronghorn",
  "/regs/animals/rabbits-and-hares",
  "/regs/animals/wilsons-snipe-common-snipe-or-jacksnipe",
  "/regs/animals/woodcock",
  "/regs/animals/king-and-clapper-rails",
];

async function get(url, tries = 4) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, {
        headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9" },
        redirect: "follow",
      });
      if (r.ok) return await r.text();
      console.warn(`HTTP ${r.status} ${url}`);
    } catch (e) {
      console.warn(`fetch error ${url}: ${e.message}`);
    }
    await new Promise((res) => setTimeout(res, 800 * (i + 1)));
  }
  return null;
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i], i);
      }
    })
  );
  return out;
}

async function main() {
  const started = Date.now();
  // 1. County list from the county picker.
  const listHtml = await get(OA + "/hunting/seasons/county-listing/");
  if (!listHtml) throw new Error("Could not load county listing");
  const counties = [...listHtml.matchAll(/<option value="(\/regulations\/outdoor-annual\/regs\/counties\/[^"]+)">([^<]+)<\/option>/g)]
    .map((m) => ({ path: m[1], name: m[2].trim() }));
  console.log(`Found ${counties.length} counties`);
  if (counties.length < 250) throw new Error("County list looks incomplete");

  // 2. County pages.
  const countyData = {};
  let failed = 0;
  await pool(counties, 8, async (c) => {
    const url = BASE + c.path;
    const html = await get(url);
    if (!html) { failed++; return; }
    const parsed = parseCountyPage(html);
    const species = {};
    for (const [sp, text] of Object.entries(parsed.species)) {
      if (KEEP_SPECIES.includes(sp)) species[sp] = text;
    }
    const slug = c.path.split("/").pop();
    countyData[slug] = { name: c.name, url, seat: parsed.seat, species };
  });
  console.log(`County pages parsed: ${Object.keys(countyData).length}, failed: ${failed}`);
  if (failed > 10) throw new Error("Too many county pages failed");

  // 3. General pages -> chunks.
  const docs = [];
  await pool(DOC_PATHS, 6, async (p) => {
    const url = OA + p;
    const html = await get(url);
    if (!html) { console.warn("skip " + url); return; }
    const { title, body } = extractMain(html);
    const text = htmlToText(body);
    for (const ch of chunkDoc(title, text)) docs.push({ ...ch, url });
  });
  docs.forEach((d, i) => (d.id = "d" + i));
  console.log(`Doc chunks: ${docs.length} from ${DOC_PATHS.length} pages`);
  if (docs.length < 40) throw new Error("Too few document chunks");

  const kb = {
    meta: {
      season: "2026-2027 (Sept. 1, 2026 - Aug. 31, 2027)",
      source: "Texas Parks and Wildlife Department, Outdoor Annual (tpwd.texas.gov/regulations/outdoor-annual)",
      builtAt: new Date().toISOString(),
      counties: Object.keys(countyData).length,
      chunks: docs.length,
    },
    counties: countyData,
    docs,
  };
  mkdirSync("public", { recursive: true });
  writeFileSync("public/kb.json", JSON.stringify(kb));
  const list = Object.entries(countyData).map(([slug, c]) => ({ slug, name: c.name })).sort((a, b) => a.name.localeCompare(b.name));
  writeFileSync("public/meta.json", JSON.stringify({ ...kb.meta, countyList: list }));
  console.log(`Wrote public/kb.json (${(JSON.stringify(kb).length / 1e6).toFixed(2)} MB) in ${((Date.now() - started) / 1000).toFixed(0)}s`);
}

main().catch((e) => {
  console.error(e);
  // If the live build fails but a previous snapshot exists, keep it.
  if (existsSync("data/kb-snapshot.json")) {
    mkdirSync("public", { recursive: true });
    const snap = readFileSync("data/kb-snapshot.json", "utf8");
    writeFileSync("public/kb.json", snap);
    const k = JSON.parse(snap);
    const list = Object.entries(k.counties).map(([slug, c]) => ({ slug, name: c.name })).sort((a, b) => a.name.localeCompare(b.name));
    writeFileSync("public/meta.json", JSON.stringify({ ...k.meta, countyList: list }));
    console.warn("Used data/kb-snapshot.json fallback");
  } else {
    process.exit(1);
  }
});
