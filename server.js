// server.js — Serves Game + Assets + CSV Data & Relays PvP Room Traffic over WebSockets
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js':   'application/javascript; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.csv':  'text/csv; charset=utf-8',
  '.png':  'image/png',
  '.jpg':  'image/jpeg',
  '.svg':  'image/svg+xml',
  '.json': 'application/json'
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  const rel = urlPath === '/' ? 'index.html' : decodeURIComponent(urlPath).replace(/^\/+/, '');
  const full = path.resolve(ROOT, rel);
  if (full !== ROOT && !full.startsWith(ROOT + path.sep)) { res.writeHead(403); res.end(); return; }

  fs.readFile(full, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    const ext = path.extname(full).toLowerCase();
    const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
    if (['.html', '.js', '.css', '.csv', '.json'].includes(ext)) headers['Cache-Control'] = 'no-cache';
    res.writeHead(200, headers);
    res.end(data);
  });
});

const wss = new WebSocketServer({ server });
const rooms = new Map();

function sendJson(ws, obj) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
}

wss.on('connection', (ws) => {
  ws.roomCode = null;
  ws.role = null;

  ws.on('message', (raw, isBinary) => {
    if (isBinary) {
      const rm = ws.roomCode ? rooms.get(ws.roomCode) : null;
      if (!rm) return;
      const target = ws.role === 'host' ? rm.guest : rm.host;
      if (target && target.readyState === 1 && target.bufferedAmount <= 262144) {
        target.send(raw, { binary: true });
      }
      return;
    }

    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    if (msg.type === 'HOST') {
      let code;
      do { code = String(1000 + Math.floor(Math.random() * 9000)); } while (rooms.has(code));
      rooms.set(code, { host: ws, guest: null });
      ws.roomCode = code;
      ws.role = 'host';
      sendJson(ws, { type: 'HOSTED', code });
      return;
    }

    if (msg.type === 'JOIN') {
      const code = String(msg.code || '').trim();
      const rm = rooms.get(code);
      if (!rm) { sendJson(ws, { type: 'ERR', text: `Room ${code} not found.` }); return; }
      if (rm.guest) { sendJson(ws, { type: 'ERR', text: `Room ${code} is already full.` }); return; }
      rm.guest = ws;
      ws.roomCode = code;
      ws.role = 'guest';
      sendJson(rm.host, { type: 'START', role: 'host', code });
      sendJson(rm.guest, { type: 'START', role: 'guest', code });
      return;
    }

    const rm = ws.roomCode ? rooms.get(ws.roomCode) : null;
    if (!rm) return;
    const target = ws.role === 'host' ? rm.guest : rm.host;
    if (target && target.readyState === 1) {
      if (msg._drop && target.bufferedAmount > 262144) return;
      target.send(raw.toString());
    }
  });

  ws.on('close', () => {
    const rm = ws.roomCode ? rooms.get(ws.roomCode) : null;
    if (!rm) return;
    const other = ws.role === 'host' ? rm.guest : rm.host;
    rooms.delete(ws.roomCode);
    if (other && other.readyState === 1) {
      other.roomCode = null;
      sendJson(other, { type: 'OP_LEFT' });
    }
  });
});

server.listen(PORT, () => console.log(`CROWNBREAK server running at http://localhost:${PORT}`));