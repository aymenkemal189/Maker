const http = require('http');

const KEY = process.env.GEMINI_API_KEY;
const SECRET = process.env.SECRET || '';
const MODEL = process.env.MODEL || 'gemini-2.5-flash-lite';
const FALLBACK = process.env.FALLBACK_MODEL || 'gemini-2.5-flash';
const MAX_PARALLEL = parseInt(process.env.CONCURRENCY || '6', 10);
const SELF_URL = process.env.RENDER_EXTERNAL_URL || '';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Content-Type': 'application/json'
};

const wait = ms => new Promise(r => setTimeout(r, ms));
const cache = new Map();

// በአንድ ጊዜ የሚሄዱ ጥያቄዎችን ይገድባል (ገደብ እንዳይመታ)
let active = 0;
const queue = [];
function limit(fn) {
  return new Promise((resolve, reject) => {
    const run = async () => {
      active++;
      try { resolve(await fn()); } catch (e) { reject(e); }
      finally { active--; if (queue.length) queue.shift()(); }
    };
    active < MAX_PARALLEL ? run() : queue.push(run);
  });
}

async function callGemini(model, prompt, thinkOff) {
  const generationConfig = { temperature: 0, maxOutputTokens: 16 };
  if (thinkOff) generationConfig.thinkingConfig = { thinkingBudget: 0 };
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig })
    }
  );
  const j = await r.json();
  return { status: r.status, j };
}

async function solve(question, options) {
  const key = question + '||' + options.join('|');
  if (cache.has(key)) return cache.get(key);

  const prompt =
    'Answer this multiple-choice question. Reply with ONLY the number of the correct option, nothing else.\n\n' +
    `Question: ${question}\n\n` +
    options.map((o, i) => `${i + 1}. ${o}`).join('\n');

  let model = MODEL, thinkOff = true, lastErr = 'unknown';
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const { status, j } = await callGemini(model, prompt, thinkOff);
      if (status === 200) {
        const t = (j.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
        const n = parseInt((t.match(/\d+/) || [0])[0], 10);
        if (n >= 1 && n <= options.length) {
          const out = { index: n - 1, raw: t };
          cache.set(key, out);
          return out;
        }
        lastErr = 'bad answer: ' + t;
      } else if (status === 400 && thinkOff) {
        thinkOff = false;                       // ይህ model thinking ማጥፋትን ካልደገፈ
        continue;
      } else if (status === 429 || status >= 500) {
        lastErr = 'HTTP ' + status;
        if (attempt >= 1 && model !== FALLBACK) model = FALLBACK;  // ገደብ ከመታ ወደ ሌላ model
        await wait(800 * (attempt + 1));
        continue;
      } else {
        lastErr = 'HTTP ' + status + ' ' + JSON.stringify(j.error || j).slice(0, 200);
        break;
      }
    } catch (e) {
      lastErr = String(e);
      await wait(500);
    }
  }
  throw new Error(lastErr);
}

http.createServer((req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  if (req.method === 'GET') { res.writeHead(200, cors); return res.end('ok'); }

  let body = '';
  req.on('data', c => { body += c; if (body.length > 1e6) req.destroy(); });
  req.on('end', async () => {
    try {
      const { question, options, secret } = JSON.parse(body);
      if (SECRET && secret !== SECRET) { res.writeHead(401, cors); return res.end('{}'); }
      if (!question || !Array.isArray(options) || !options.length) {
        res.writeHead(400, cors); return res.end('{"error":"bad input"}');
      }
      const out = await limit(() => solve(question, options));
      res.writeHead(200, cors);
      res.end(JSON.stringify(out));
    } catch (e) {
      res.writeHead(500, cors);
      res.end(JSON.stringify({ error: String(e.message || e) }));
    }
  });
}).listen(process.env.PORT || 3000, () => console.log('server ready'));

// Render ነፃ plan እንዳይተኛ በየ 10 ደቂቃ ራሱን ይነካል
if (SELF_URL) setInterval(() => fetch(SELF_URL).catch(() => {}), 10 * 60 * 1000);
