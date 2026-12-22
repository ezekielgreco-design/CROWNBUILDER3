// net.js — WebSocket PvP Client Drop-In (Matches server.js)
window.NET = (() => {
  let ws = null, role = null, roomCode = '';
  let handlers = { onConnected:()=>{}, onData:()=>{}, onClose:()=>{}, onStatus:()=>{}, onCode:()=>{} };

  function setHandlers(h) { handlers = { ...handlers, ...h }; }
  function isActive() { return !!(ws && ws.readyState === 1); }
  function getRole() { return role; }
  function getCode() { return roomCode; }

  function close() {
    if (ws) { try { ws.onclose = null; ws.close(); } catch {} }
    ws = null; role = null; roomCode = '';
  }

  function connectAndSend(firstMsg) {
    close();
    if (location.protocol === 'file:') {
      handlers.onStatus('Run "node server.js" and open http://localhost:3000 for PvP!');
      return;
    }
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    handlers.onStatus('Connecting to server...');
    ws = new WebSocket(`${proto}//${location.host}`);
    ws.binaryType = 'arraybuffer';

    ws.onopen = () => ws.send(JSON.stringify(firstMsg));
    ws.onmessage = (e) => {
      if (e.data instanceof ArrayBuffer) { handlers.onData(e.data); return; }
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }
      if (msg.type === 'HOSTED') {
        role = 'host'; roomCode = msg.code;
        handlers.onCode(msg.code);
        handlers.onStatus(`Room ready! Share code: ${msg.code}`);
      } else if (msg.type === 'START') {
        role = msg.role; roomCode = msg.code;
        handlers.onStatus('Connected! Starting match...');
        handlers.onConnected(role);
      } else if (msg.type === 'ERR') {
        handlers.onStatus(msg.text);
        close();
      } else if (msg.type === 'OP_LEFT') {
        const hadRole = role;
        close();
        if (hadRole) handlers.onClose('Opponent disconnected.');
      } else {
        handlers.onData(msg);
      }
    };
    ws.onclose = () => {
      const hadRole = role;
      ws = null; role = null; roomCode = '';
      if (hadRole) handlers.onClose('Disconnected from server.');
    };
    ws.onerror = () => handlers.onStatus('Could not reach server.');
  }

  function host() { connectAndSend({ type: 'HOST' }); }
  function join(code) {
    const clean = String(code || '').trim().replace(/[^0-9a-zA-Z]/g, '');
    if (!clean) { handlers.onStatus('Enter a 4-digit room code.'); return; }
    connectAndSend({ type: 'JOIN', code: clean });
  }
  function send(msg, droppable = false) {
    if (!ws || ws.readyState !== 1) return;
    if (droppable && ws.bufferedAmount > 262144) return;
    if (msg instanceof ArrayBuffer || ArrayBuffer.isView(msg)) { ws.send(msg); return; }
    ws.send(JSON.stringify(droppable ? { ...msg, _drop: 1 } : msg));
  }

  return { setHandlers, host, join, close, send, isActive, getRole, getCode };
})();