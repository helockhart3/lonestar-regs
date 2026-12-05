// POST /api/feedback { question, answer, rating: "up"|"down", comment? }
// Logged to the Vercel function logs for the pilot group's feedback review.
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST" });
  const b = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
  console.log(JSON.stringify({
    type: "feedback",
    at: new Date().toISOString(),
    rating: b.rating === "up" ? "up" : "down",
    question: String(b.question || "").slice(0, 600),
    answer: String(b.answer || "").slice(0, 1500),
    comment: String(b.comment || "").slice(0, 500),
  }));
  return res.status(200).json({ ok: true });
}
