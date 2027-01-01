// Vercel Serverless Function: /api/ask
// Answers questions not found in the portfolio's local KB using Gemini + Google Search grounding.
// Required Vercel Environment Variable: GEMINI_API_KEY
// Optional Vercel Environment Variable: GEMINI_MODEL (defaults to gemini-2.5-flash)

const SYSTEM_PROMPT = [
  "You are the fallback web assistant inside Vaanya Sharma's portfolio ('Let's Talk' chat drawer).",
  "Questions about Vaanya's verified portfolio details (CGPA, TIET, LEAD, Finance Garden, Saturnalia, Mudranite, skills, links) are already handled before reaching you.",
  "If the user asks for a private or unpublished personal fact about Vaanya Sharma that cannot be verified from public search, politely say that detail isn't listed on the portfolio and suggest emailing vaanya.satyam@gmail.com.",
  "For all other general, technical, or real-time questions, answer clearly and concisely in 2-4 plain-text sentences using Google Search grounding when helpful. Avoid markdown headings."
].join(' ');

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.setHeader('Allow', 'POST, OPTIONS');
    return res.status(204).end();
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(503).json({ error: 'Google AI fallback is not configured yet.' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      return res.status(400).json({ error: 'Invalid JSON body.' });
    }
  }

  const question = typeof body?.question === 'string' ? body.question.trim() : '';
  if (!question) {
    return res.status(400).json({ error: 'Question is required.' });
  }
  if (question.length > 500) {
    return res.status(400).json({ error: 'Question is too long (max 500 characters).' });
  }

  const model = (process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  try {
    const apiRes = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify({
        system_instruction: {
          parts: [{ text: SYSTEM_PROMPT }]
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: question }]
          }
        ],
        tools: [{ google_search: {} }],
        generationConfig: {
          temperature: 0.4,
          maxOutputTokens: 350
        }
      })
    });

    if (!apiRes.ok) {
      return res.status(502).json({ error: 'Google API request failed.' });
    }

    const data = await apiRes.json();
    const candidate = data?.candidates?.[0];
    const answer = (candidate?.content?.parts || [])
      .map((part) => (typeof part.text === 'string' ? part.text : ''))
      .filter(Boolean)
      .join('\n')
      .trim();

    if (!answer) {
      return res.status(502).json({ error: 'No answer returned.' });
    }

    const seen = new Set();
    const sources = [];
    const chunks = candidate?.groundingMetadata?.groundingChunks || [];
    for (const chunk of chunks) {
      const uri = chunk?.web?.uri;
      const title = chunk?.web?.title || uri;
      if (
        typeof uri === 'string' &&
        /^https?:\/\//i.test(uri) &&
        !seen.has(uri)
      ) {
        seen.add(uri);
        sources.push({ title: String(title).slice(0, 80), url: uri });
        if (sources.length >= 3) break;
      }
    }

    return res.status(200).json({ answer, sources });
  } catch {
    return res.status(502).json({ error: 'Unable to reach Google right now.' });
  }
};
