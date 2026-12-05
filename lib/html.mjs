// Dependency-free helpers that turn TPWD Outdoor Annual HTML into clean text.

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', ndash: "-", mdash: "-", hellip: "...", deg: "°", frac12: "1/2", reg: "", trade: "", copy: "" };

export function decode(s) {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
    .replace(/&([a-z0-9]+);/gi, (m, n) => (n.toLowerCase() in ENT ? ENT[n.toLowerCase()] : m))
    .replace(/[–—]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"');
}

function stripNoise(h) {
  return h
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|svg|noscript|select|button|form|iframe)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<img\b[^>]*>/gi, "");
}

// Generic HTML -> readable text. Keeps h2/h3 as markdown-style markers for chunking.
export function htmlToText(html) {
  let h = stripNoise(html);
  // Keep each table cell on one line so rows read as "a | b | c".
  h = h.replace(/<t([dh])\b[^>]*>([\s\S]*?)<\/t\1>/gi, (m, t, inner) => "<t" + t + ">" + inner.replace(/<\/?(p|div|br|span|ul|li)\b[^>]*>/gi, " ") + "</t" + t + ">");
  // County-page key/value pairs -> "Key: value"
  h = h
    .replace(/<\/span>\s*<span class="baglimit-value">/g, ": ")
    .replace(/<\/dt>\s*<dd class="seasondate">/g, ": ")
    .replace(/<\/span>\s*<span class="seasondate">/g, ": ")
    .replace(/<dt class="zonename">/g, "\n\nZone: ")
    .replace(/<span class="seasontitle">/g, "\n");
  h = h
    .replace(/<h1\b[^>]*>/gi, "\n# ")
    .replace(/<h2\b[^>]*>/gi, "\n## ")
    .replace(/<h3\b[^>]*>/gi, "\n### ")
    .replace(/<h[4-6]\b[^>]*>/gi, "\n#### ")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<\/t[dh]>/gi, " | ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|li|ul|ol|dt|dd|dl|tr|table|section|article|blockquote)>/gi, "\n")
    .replace(/<(p|div|dt|dd|tr|table|section)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  h = decode(h);
  return h
    .split("\n")
    .map((l) => l.replace(/[ \t ]+/g, " ").trim())
    .filter((l) => l && l !== "+" && l !== "|" && !/^Print this Page$/i.test(l) && !/^Zone Map$/i.test(l) && !/^Species Info$/i.test(l))
    .map((l) => l.replace(/\s*\|\s*$/, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function extractMain(html) {
  const i = html.indexOf("<main");
  const j = html.lastIndexOf("</main>");
  let main = i >= 0 ? html.slice(i, j > i ? j : undefined) : html;
  const h1 = main.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  const title = h1 ? decode(h1[1].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim() : "TPWD Outdoor Annual";
  const core = main.indexOf('id="content-core"');
  let body = core >= 0 ? main.slice(main.indexOf(">", core) + 1) : main;
  return { title: title.replace(/(\d{4}-\d{4})/, " $1").replace(/\s+/g, " ").trim(), body };
}

export function parseCountyPage(html) {
  const { body } = extractMain(html);
  const seatM = html.match(/County Seat:\s*<span>([^<]+)<\/span>/);
  const species = {};
  const re = /<div class="animal accordion" id="([^"]+)">/g;
  const starts = [];
  let m;
  while ((m = re.exec(body))) starts.push(m.index);
  starts.push(body.length);
  for (let k = 0; k < starts.length - 1; k++) {
    const block = body.slice(starts[k], starts[k + 1]);
    const nameM = block.match(/<h2>([\s\S]*?)<\/h2>/);
    if (!nameM) continue;
    const name = decode(nameM[1]).replace(/\s+/g, " ").trim();
    let text = htmlToText(block).replace(/^## .*\n?/, "").trim();
    species[name] = text;
  }
  return { seat: seatM ? seatM[1].trim() : null, species };
}

// Split a page's text into retrieval chunks by ## / ### headings (max ~2200 chars).
export function chunkDoc(title, text, max = 2200) {
  const lines = text.split("\n").filter((l) => !l.startsWith("# "));
  const chunks = [];
  let h2 = "", h3 = "", buf = [];
  const flush = () => {
    const body = buf.join("\n").trim();
    buf = [];
    if (body.length < 40) return;
    const section = [h2, h3].filter(Boolean).join(" > ") || "Overview";
    if (body.length <= max) { chunks.push({ title, section, text: body }); return; }
    // split long sections on line boundaries
    let part = [];
    let len = 0;
    for (const l of body.split("\n")) {
      if (len + l.length > max && part.length) {
        chunks.push({ title, section, text: part.join("\n") });
        part = []; len = 0;
      }
      part.push(l); len += l.length + 1;
    }
    if (part.length) chunks.push({ title, section, text: part.join("\n") });
  };
  for (const l of lines) {
    if (l.startsWith("## ")) { flush(); h2 = l.slice(3).trim(); h3 = ""; continue; }
    if (l.startsWith("### ")) { buf.push("**" + l.slice(4).trim() + "**"); continue; }
    buf.push(l.replace(/^#### /, ""));
  }
  flush();
  return chunks;
}
// Dependency-free helpers that turn TPWD Outdoor Annual HTML into clean text.

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', ndash: "-", mdash: "-", hellip: "...", deg: "°", frac12: "1/2", reg: "", trade: "", copy: "" };

export function decode(s) {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
    .replace(/&([a-z0-9]+);/gi, (m, n) => (n.toLowerCase() in ENT ? ENT[n.toLowerCase()] : m))
    .replace(/[–—]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"');
}

function stripNoise(h) {
  return h
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|svg|noscript|select|button|form|iframe)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<img\b[^>]*>/gi, "");
}

// Generic HTML -> readable text. Keeps h2/h3 as markdown-style markers for chunking.
export function htmlToText(html) {
  let h = stripNoise(html);
  // County-page key/value pairs -> "Key: value"
  h = h
    .replace(/<\/span>\s*<span class="baglimit-value">/g, ": ")
    .replace(/<\/dt>\s*<dd class="seasondate">/g, ": ")
    .replace(/<\/span>\s*<span class="seasondate">/g, ": ")
    .replace(/<dt class="zonename">/g, "\n\nZone: ")
    .replace(/<span class="seasontitle">/g, "\n");
  h = h
    .replace(/<h1\b[^>]*>/gi, "\n# ")
    .replace(/<h2\b[^>]*>/gi, "\n## ")
    .replace(/<h3\b[^>]*>/gi, "\n### ")
    .replace(/<h[4-6]\b[^>]*>/gi, "\n#### ")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<\/t[dh]>/gi, " | ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|li|ul|ol|dt|dd|dl|tr|table|section|article|blockquote)>/gi, "\n")
    .replace(/<(p|div|dt|dd|tr|table|section)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  h = decode(h);
  return h
    .split("\n")
    .map((l) => l.replace(/[ \t ]+/g, " ").trim())
    .filter((l) => l && l !== "+" && l !== "|" && !/^Print this Page$/i.test(l) && !/^Zone Map$/i.test(l) && !/^Species Info$/i.test(l))
    .map((l) => l.replace(/\s*\|\s*$/, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function extractMain(html) {
  const i = html.indexOf("<main");
  const j = html.lastIndexOf("</main>");
  let main = i >= 0 ? html.slice(i, j > i ? j : undefined) : html;
  const h1 = main.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  const title = h1 ? decode(h1[1].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim() : "TPWD Outdoor Annual";
  const core = main.indexOf('id="content-core"');
  let body = core >= 0 ? main.slice(main.indexOf(">", core) + 1) : main;
  return { title: title.replace(/(\d{4}-\d{4})/, " $1").replace(/\s+/g, " ").trim(), body };
}

export function parseCountyPage(html) {
  const { body } = extractMain(html);
  const seatM = html.match(/County Seat:\s*<span>([^<]+)<\/span>/);
  const species = {};
  const re = /<div class="animal accordion" id="([^"]+)">/g;
  const starts = [];
  let m;
  while ((m = re.exec(body))) starts.push(m.index);
  starts.push(body.length);
  for (let k = 0; k < starts.length - 1; k++) {
    const block = body.slice(starts[k], starts[k + 1]);
    const nameM = block.match(/<h2>([\s\S]*?)<\/h2>/);
    if (!nameM) continue;
    const name = decode(nameM[1]).replace(/\s+/g, " ").trim();
    let text = htmlToText(block).replace(/^## .*\n?/, "").trim();
    species[name] = text;
  }
  return { seat: seatM ? seatM[1].trim() : null, species };
}

// Split a page's text into retrieval chunks by ## / ### headings (max ~2200 chars).
export function chunkDoc(title, text, max = 2200) {
  const lines = text.split("\n").filter((l) => !l.startsWith("# "));
  const chunks = [];
  let h2 = "", h3 = "", buf = [];
  const flush = () => {
    const body = buf.join("\n").trim();
    buf = [];
    if (body.length < 40) return;
    const section = [h2, h3].filter(Boolean).join(" > ") || "Overview";
    if (body.length <= max) { chunks.push({ title, section, text: body }); return; }
    // split long sections on line boundaries
    let part = [];
    let len = 0;
    for (const l of body.split("\n")) {
      if (len + l.length > max && part.length) {
        chunks.push({ title, section, text: part.join("\n") });
        part = []; len = 0;
      }
      part.push(l); len += l.length + 1;
    }
    if (part.length) chunks.push({ title, section, text: part.join("\n") });
  };
  for (const l of lines) {
    if (l.startsWith("## ")) { flush(); h2 = l.slice(3).trim(); h3 = ""; continue; }
    if (l.startsWith("### ")) { buf.push("**" + l.slice(4).trim() + "**"); continue; }
    buf.push(l.replace(/^#### /, ""));
  }
  flush();
  return chunks;
}
