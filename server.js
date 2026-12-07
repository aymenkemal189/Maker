const http = require('http');
const KEY = process.env.GEMINI_API_KEY;
const MODEL = process.env.MODEL || 'gemini-2.5-flash';
const SECRET = process.env.SECRET || '';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS'
};

http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  if (req.method === 'GET') { res.writeHead(200, cors); return res.end('ok'); }
  let body = '';
  req.on('data', c => body += c);
  req.on('end', async () => {
    try {
      const { question, options, secret } = JSON.parse(body);
      if (SECRET && secret !== SECRET) { res.writeHead(401, cors); return res.end('{}'); }
      const prompt = `Answer this multiple-choice question. Reply with ONLY the number of the correct option.\n\nQuestion: ${question}\n\n` +
        options.map((o, i) => `${i + 1}. ${o}`).join('\n');
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${KEY}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }) });
      const j = await r.json();
      const t = j.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const n = parseInt((t.match(/\d+/) || [0])[0], 10);
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ index: n - 1, raw: t }));
    } catch (e) {
      res.writeHead(500, cors); res.end(JSON.stringify({ error: String(e) }));
    }
  });
}).listen(process.env.PORT || 3000);
