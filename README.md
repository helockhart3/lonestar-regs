# Lone Star Regs

**Live product:** https://lonestar-regs.vercel.app (public, no login)

A Texas hunting regulations assistant for the 2026-27 season. Hunters ask questions in plain English and get short answers that cite the official TPWD Outdoor Annual pages they came from.

Independent prototype. Not affiliated with Texas Parks and Wildlife Department. Not legal advice.

## How it works
1. **Build step** (`scripts/build-kb.mjs`): on each deploy, downloads all 254 county pages and 51 statewide regulation pages from the TPWD Outdoor Annual and writes `public/kb.json` (county season and bag limit records plus 266 text chunks).
2. **Retrieval** (`lib/retrieve.mjs`): detects the county and species in the question, looks up the exact county record, and runs a BM25 keyword search (with light query expansion) over the statewide rules.
3. **Generation** (`api/ask.js`): sends the retrieved sources to the language model with strict instructions: answer only from the sources, cite every fact, say "not found" instead of guessing, ask for the county when needed, and decline off-topic questions.
4. **Web page** (`public/index.html`): mobile-friendly chat with sample questions, a county picker, clickable citations, source links, and thumbs up or down feedback (logged in Vercel for pilot review).

## Configuration (Vercel environment variables)
- `ANTHROPIC_API_KEY` (or `GEMINI_API_KEY` / `OPENAI_API_KEY`)
- Optional `MODEL` to override the default model.

## Team
Ward Lockhart and Matthew Stills, Generative AI for Business final project.
