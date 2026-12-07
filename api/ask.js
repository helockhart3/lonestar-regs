// POST /api/ask  { question, history?: [{role, content}], county?: slug }
// Retrieval-augmented answer grounded in the TPWD 2026-27 Outdoor Annual.
import { BM25, detectSpecies, detectCounties, expandQuery } from "../lib/retrieve.mjs";

let KB = null;
let INDEX = null;
let COUNTY_INDEX = null;

async function loadKB(req) {
  if (KB) return;
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  const proto = host && host.startsWith("localhost") ? "http" : "https";
  const r = await fetch(`${proto}://${host}/kb.json`);
  if (!r.ok) throw new Error("Knowledge base not available (" + r.status + ")");
  KB = await r.json();
  INDEX = new BM25(KB.docs);
  COUNTY_INDEX = Object.entries(KB.counties).map(([slug, c]) => [slug, c.name]);
}

export function _setKB(kb) { // used by local tests
  KB = kb; INDEX = new BM25(kb.docs);
  COUNTY_INDEX = Object.entries(kb.counties).map(([slug, c]) => [slug, c.name]);
}

// Simple per-instance rate limit to protect API spend.
const hits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  arr.push(now);
  hits.set(ip, arr);
  return arr.length > 40; // generous: a classroom shares one Wi-Fi IP
}

const SYSTEM = `You are "Lone Star Regs", an assistant that answers questions about Texas hunting regulations for the 2026-27 season (Sept. 1, 2026 - Aug. 31, 2027). You are an independent prototype, not an official Texas Parks and Wildlife Department (TPWD) product.

RULES
1. Answer ONLY from the numbered SOURCES provided. They come from TPWD's 2026-27 Outdoor Annual. Never use outside knowledge for dates, limits, license rules, or legal requirements.
2. Cite every factual statement with its source number in square brackets, like [1] or [2][3]. Copy dates, bag limits, and numbers exactly as written in the sources. Never add a time period to a limit ("per day", "daily", "per season", "annual") unless the source uses those words.
3. If the sources do not contain the answer, say plainly that you could not find it in the 2026-27 Outdoor Annual, and suggest the hunter confirm with TPWD or a local game warden. Do not guess.
4. Seasons, bag limits, antler restrictions and antlerless days are set county by county. If the question depends on the county and none is given, give the statewide or zone information the sources contain, then ask which county they will hunt in.
5. If the question is not about hunting in Texas (for example fishing, another state, general trivia, coding, or anything unrelated), reply in one or two sentences that you only cover Texas hunting regulations for 2026-27 and give one example question they could ask instead. Do not cite sources for this.
6. Do not give hunting tactics, gear opinions, or legal advice about a specific violation or court case. You may state what the regulations require.
7. Today's date is given below. Only say whether a season is open right now if the question asks about now, today, tonight, this weekend, or similar. If the question names a month, date, or season, answer for that time, using the 2026-27 dates.
8. Answer exactly what was asked first: whether that animal, sex (buck or doe), weapon, or person is allowed. Do not add speculative advice that the sources do not raise.
9. In county records, a limit listed under a "Falconry" season applies only to falconry. Never give a falconry limit as the regular limit. If the regular limit is not in the county record, use the species' statewide bag limit source.

FORMAT
- Start with a direct one-sentence answer (for example "Yes." / "No." / "It depends on the county.").
- Then up to 5 short bullet points with the key details (dates, limits, license or endorsement needed, reporting or tagging duties).
- Keep the whole answer under 170 words. Plain language, written to "you".
- Use markdown **bold** only for the key number or date. Never use HTML tags. No headings. No tables.`;

function buildContext(question, history, explicitCounty) {
  const recentUser = (history || []).filter((m) => m.role === "user").slice(-3).map((m) => m.content).join(" \n ");
  // Counties: explicit picker > current question > recent conversation.
  let counties = [];
  if (explicitCounty && KB.counties[explicitCounty]) counties = [{ slug: explicitCounty, name: KB.counties[explicitCounty].name }];
  const inQ = detectCounties(question, COUNTY_INDEX);
  if (inQ.length) counties = inQ;
  if (!counties.length && recentUser) counties = detectCounties(recentUser, COUNTY_INDEX).slice(-1);
  counties = counties.slice(0, 2);

  let species = detectSpecies(question);
  if (!species.length && recentUser) species = detectSpecies(recentUser);

  const sources = [];
  // 1. County records (exact lookup).
  for (const c of counties) {
    const rec = KB.counties[c.slug];
    const names = species.length ? species.map((s) => s.name) : Object.keys(rec.species);
    for (const n of names) {
      if (rec.species[n]) {
        sources.push({ title: `${rec.name} County: ${n}`, section: "2026-27 seasons and bag limits", url: rec.url, text: rec.species[n] });
      } else if (species.length) {
        sources.push({ title: `${rec.name} County: ${n}`, section: "2026-27 seasons and bag limits", url: rec.url, text: `The ${rec.name} County page of the 2026-27 Outdoor Annual lists no open season for ${n}.` });
      }
    }
  }
  // 2. General rules via BM25: up to 3 chunks from the species' statewide page,
  //    then the best remaining chunks from all general pages.
  const pages = species.map((s) => "/regs/animals/" + s.page);
  const exp = expandQuery(question);
  const base = [question, recentUser && !detectSpecies(question).length ? recentUser : ""].join(" ");
  const query = [base, species.map((s) => s.name).join(" "), exp].join(" ");
  const generalQuery = [base, exp, exp].join(" "); // expansion terms count double
  const k = counties.length ? 6 : 8;
  const bagChunks = species.slice(0, 2).map((sp) => KB.docs.find((d) => d.url.endsWith("/regs/animals/" + sp.page) && /bag/i.test(d.section))).filter(Boolean);
  const fromSpecies = pages.length ? INDEX.search(query, 3, (d) => (pages.some((p) => d.url.endsWith(p)) ? 1 : 0)) : [];
  for (const b of bagChunks) if (!fromSpecies.some((d) => d.id === b.id)) fromSpecies.push(b);
  const seen = new Set(fromSpecies.map((d) => d.id));
  const rest = INDEX.search(generalQuery, k + 3).filter((d) => !seen.has(d.id)).slice(0, k - fromSpecies.length);
  for (const d of [...fromSpecies, ...rest]) sources.push({ title: d.title, section: d.section, url: d.url, text: d.text });

  // Trim to a context budget.
  let budget = 26000;
  const kept = [];
  for (const s of sources) {
    if (budget - s.text.length < 0 && kept.length >= 3) break;
    kept.push(s);
    budget -= s.text.length;
  }
  return { sources: kept, counties, species: species.map((s) => s.name) };
}

async function callLLM(system, messages) {
  const provider = process.env.LLM_PROVIDER || (process.env.ANTHROPIC_API_KEY ? "anthropic" : process.env.GEMINI_API_KEY ? "gemini" : process.env.OPENAI_API_KEY ? "openai" : "none");
  if (provider === "anthropic") {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: process.env.MODEL || "claude-haiku-5-5", max_tokens: 4000, system, messages }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error("Anthropic API: " + (j.error?.message || r.status));
    const out = (j.content || []).filter((c) => c.type === "text").map((c) => c.text).join("");
    if (!out.trim()) throw new Error("Empty answer (stop_reason: " + j.stop_reason + ", blocks: " + (j.content || []).map((c) => c.type).join(",") + ")");
    return out;
  }
  if (provider === "gemini") {
    const model = process.env.MODEL || "gemini-flash-latest";
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
        generationConfig: { temperature: 0, maxOutputTokens: 900 },
      }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error("Gemini API: " + (j.error?.message || r.status));
    return (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
  }
  if (provider === "openai") {
    const r = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + process.env.OPENAI_API_KEY },
      body: JSON.stringify({ model: process.env.MODEL || "gpt-4.1-mini", temperature: 0, messages: [{ role: "system", content: system }, ...messages] }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error("OpenAI API: " + (j.error?.message || r.status));
    return j.choices[0].message.content;
  }
  throw new Error("No AI API key is configured on the server.");
}

function today() {
  return new Date().toLocaleDateString("en-US", { timeZone: "America/Chicago", weekday: "long", year: "numeric", month: "long", day: "numeric" });
}

export async function answer(question, history = [], county = null, llm = callLLM) {
  const ctx = buildContext(question, history, county);
  const srcText = ctx.sources
    .map((s, i) => `[${i + 1}] ${s.title}${s.section ? " | " + s.section : ""}\n${s.text}`)
    .join("\n\n---\n\n");
  const sys = `${SYSTEM}\n\nToday's date: ${today()}.`;
  const turns = (history || []).slice(-6).map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: String(m.content).slice(0, 1500) }));
  const userMsg = `SOURCES\n\n${srcText || "(no sources found)"}\n\n===\nCounty detected: ${ctx.counties.map((c) => c.name).join(", ") || "none"}\nSpecies detected: ${ctx.species.join(", ") || "none"}\n\nQUESTION: ${question}`;
  const text = await llm(sys, [...turns, { role: "user", content: userMsg }]);
  // Return only the sources the answer actually cites, renumbered in order.
  const used = [...new Set([...text.matchAll(/\[(\d+)\]/g)].map((m) => +m[1]))].filter((n) => n >= 1 && n <= ctx.sources.length);
  const map = new Map(used.map((n, i) => [n, i + 1]));
  const out = text.replace(/\[(\d+)\]/g, (m, n) => (map.has(+n) ? `[${map.get(+n)}]` : ""));
  return {
    answer: out.trim(),
    sources: used.map((n) => ({ title: ctx.sources[n - 1].title, section: ctx.sources[n - 1].section, url: ctx.sources[n - 1].url })),
    county: ctx.counties.map((c) => c.name),
    species: ctx.species,
    retrieved: ctx.sources.length,
  };
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST" });
  try {
    const ip = (req.headers["x-forwarded-for"] || "").split(",")[0] || "anon";
    if (rateLimited(ip)) return res.status(429).json({ error: "Too many questions in a minute. Please wait a moment and try again." });
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const question = String(body.question || "").trim().slice(0, 600);
    if (!question) return res.status(400).json({ error: "Please type a question." });
    const history = Array.isArray(body.history) ? body.history.slice(-6) : [];
    await loadKB(req);
    const t0 = Date.now();
    const result = await answer(question, history, body.county || null);
    console.log(JSON.stringify({ type: "ask", q: question, county: result.county, species: result.species, ms: Date.now() - t0 }));
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json({ ...result, season: KB.meta.season, builtAt: KB.meta.builtAt });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "Something went wrong answering that. Please try again.", detail: String(e.message || e).slice(0, 200) });
  }
}
