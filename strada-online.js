/* STRADA online race lobby v1
 * Up to 7 players. One person creates a lobby and shares the code or link, friends enter their name and join,
 * the host starts the race and everybody gets the same countdown. Needs strada-mod.js (hooks) and peerjs.min.js.
 * Network: PeerJS public broker only to introduce the players, then the game data goes directly between browsers.
 */
(function () {
  'use strict';
  var MAX_PLAYERS = 7, SEND_MS = 66, BUFFER_MS = 150, COUNTDOWN_MS = 5500;
  var CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  var NAME_KEY = 'strada-online-name';

  var mp = window.__mp = { active: false, phase: 'idle', drivers: [], slot: 0, name: 'You', d: 0, lane: 1.67, goAt: 0 };
  var net = { peer: null, conn: null, conns: {}, host: false, code: '', me: -1, players: [], bufs: {}, latest: {}, gone: {}, owd: 0, timer: 0, lastCar: '' };
  var ui = { open: false, msg: '', busy: false, name: '', joinCode: '' };
  var els = {};

  /* ------------------------------------------------------------------ helpers */
  function $(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function r3(x) { return Math.round((+x || 0) * 1000) / 1000; }
  function gameReady() { var a = window.app; return !!(a && a.ready && a.state && a.prefs); }
  function carNames() { return (window.__cars || []).map(function (c) { return c.name; }); }
  function paintHex(i) { var p = (window.__paints || [])[i]; return p ? p[1] : '#888'; }
  function paintName(i) { var p = (window.__paints || [])[i]; return p ? p[0] : ''; }
  function cleanName(s) { s = String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 14); return s; }
  function newCode() { var s = ''; for (var i = 0; i < 5; i++) s += CODE_CHARS.charAt(Math.floor(Math.random() * CODE_CHARS.length)); return s; }
  function cleanCode(s) { return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/[01OIl]/g, '').slice(0, 5); }
  function link() { return location.origin + location.pathname + '#lobby=' + net.code; }
  function myCar() {
    var a = window.app;
    if (!gameReady()) return { carId: 0, tint: 0 };
    var id = a.state.carId;
    return { carId: id, tint: (a.prefs.paints && a.prefs.paints[id]) | 0 };
  }
  function safeSend(c, m) { try { if (c && c.open) c.send(m); } catch (e) { /* the other side is gone */ } }
  function sendAll(m) { Object.keys(net.conns).forEach(function (k) { safeSend(net.conns[k], m); }); }
  function setMsg(t) { ui.msg = t || ''; render(); }

  /* ------------------------------------------------------------------ player list (host decides) */
  function freeSlot() { for (var s = 0; s < MAX_PLAYERS; s++) { if (!net.players.some(function (p) { return p.slot === s; })) return s; } return -1; }
  function playerBySlot(s) { for (var i = 0; i < net.players.length; i++) if (net.players[i].slot === s) return net.players[i]; return null; }
  function broadcastLobby() { sendAll({ t: 'lobby', players: net.players }); render(); }

  /* ------------------------------------------------------------------ connection */
  function resetNet(keepMsg) {
    clearInterval(net.timer);
    try { if (net.peer) net.peer.destroy(); } catch (e) { /* already closed */ }
    net.peer = null; net.conn = null; net.conns = {}; net.host = false; net.code = ''; net.me = -1; net.players = [];
    net.bufs = {}; net.latest = {}; net.gone = {}; net.owd = 0; net.lastCar = '';
    mp.active = false; mp.phase = 'idle'; mp.drivers = [];
    if (!keepMsg) ui.msg = '';
    ui.busy = false;
    render();
  }
  function fail(text) { resetNet(true); ui.msg = text; render(); }
  function errText(err) {
    var t = err && err.type;
    if (t === 'peer-unavailable') return 'Lobby not found. Check the code.';
    if (t === 'network' || t === 'server-error' || t === 'socket-error' || t === 'socket-closed') return 'Cannot reach the online service. Check your internet and try again.';
    if (t === 'browser-incompatible') return 'This browser cannot do online play. Use Chrome, Edge or Firefox.';
    return 'Connection problem' + (t ? ' (' + t + ')' : '') + '.';
  }
  function startTimer() {
    clearInterval(net.timer);
    net.timer = setInterval(netTick, SEND_MS);
  }

  function createLobby() {
    if (ui.busy) return;
    if (!window.Peer) { setMsg('Online library is missing (peerjs.min.js).'); return; }
    saveName();
    ui.busy = true; setMsg('Creating lobby...');
    var tries = 0;
    (function attempt() {
      var code = newCode(), peer = new window.Peer('strada-' + code, { debug: 0 });
      var opened = false;
      peer.on('open', function () {
        opened = true;
        net.peer = peer; net.host = true; net.code = code; net.me = 0;
        var c = myCar();
        net.players = [{ slot: 0, name: ui.name, carId: c.carId, tint: c.tint }];
        mp.phase = 'lobby'; ui.busy = false; ui.msg = '';
        startTimer(); render();
      });
      peer.on('connection', hostIncoming);
      peer.on('error', function (err) {
        if (!opened && err.type === 'unavailable-id' && tries++ < 6) { try { peer.destroy(); } catch (e) { /* ignore */ } attempt(); return; }
        if (!opened) { try { peer.destroy(); } catch (e) { /* ignore */ } fail(errText(err)); }
      });
      peer.on('disconnected', function () { if (opened && net.peer === peer) { try { peer.reconnect(); } catch (e) { /* ignore */ } } });
    })();
  }

  function joinLobby(code) {
    if (ui.busy) return;
    code = cleanCode(code);
    if (code.length !== 5) { setMsg('Enter the 5-letter lobby code.'); return; }
    if (!window.Peer) { setMsg('Online library is missing (peerjs.min.js).'); return; }
    saveName();
    ui.busy = true; setMsg('Joining ' + code + '...');
    var peer = new window.Peer(undefined, { debug: 0 }), joined = false;
    var guard = setTimeout(function () { if (!joined) { try { peer.destroy(); } catch (e) { /* ignore */ } fail('Could not reach the lobby. Check the code, and that the host still has the game open.'); } }, 15000);
    peer.on('error', function (err) { if (!joined) { clearTimeout(guard); try { peer.destroy(); } catch (e) { /* ignore */ } fail(errText(err)); } });
    peer.on('open', function () {
      var conn = peer.connect('strada-' + code, { reliable: true, serialization: 'json' });
      conn.on('open', function () {
        net.peer = peer; net.conn = conn; net.code = code; net.host = false;
        var c = myCar();
        safeSend(conn, { t: 'join', name: ui.name, carId: c.carId, tint: c.tint });
        var n = 0, pinger = setInterval(function () { if (n++ > 5 || !conn.open) { clearInterval(pinger); return; } safeSend(conn, { t: 'ping', c: performance.now() }); }, 250);
      });
      conn.on('data', function (m) { clientData(m, function () { joined = true; clearTimeout(guard); }); });
      conn.on('close', function () { if (net.conn === conn) fail(joined ? 'The host left the lobby.' : 'Could not join the lobby.'); });
      conn.on('error', function () { if (net.conn === conn || !joined) { clearTimeout(guard); fail('Connection problem.'); } });
    });
  }

  /* host side */
  function hostIncoming(conn) {
    conn.on('data', function (m) { hostData(conn, m); });
    conn.on('close', function () { dropConn(conn); });
    conn.on('error', function () { dropConn(conn); });
  }
  function hostData(conn, m) {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'ping') { safeSend(conn, { t: 'pong', c: m.c }); return; }
    if (m.t === 'join') {
      if (conn._slot != null) return;
      var slot = freeSlot();
      if (slot < 0) { safeSend(conn, { t: 'full' }); setTimeout(function () { try { conn.close(); } catch (e) { /* ignore */ } }, 400); return; }
      var p = { slot: slot, name: cleanName(m.name) || 'Driver ' + (slot + 1), carId: (m.carId | 0) % 6, tint: (m.tint | 0) % 8 };
      conn._slot = slot; net.conns[slot] = conn; net.players.push(p);
      net.players.sort(function (a, b) { return a.slot - b.slot; });
      safeSend(conn, { t: 'welcome', slot: slot });
      broadcastLobby();
      return;
    }
    if (conn._slot == null) return;
    if (m.t === 'car') {
      var q = playerBySlot(conn._slot);
      if (q) { q.carId = (m.carId | 0) % 6; q.tint = (m.tint | 0) % 8; broadcastLobby(); }
    } else if (m.t === 's' && Array.isArray(m.a) && m.a.length === 11) {
      net.latest[conn._slot] = m.a; pushSample(conn._slot, m.a);
    }
  }
  function dropConn(conn) {
    var s = conn._slot;
    if (s == null) return;
    conn._slot = null;
    delete net.conns[s]; delete net.latest[s]; net.gone[s] = true;
    net.players = net.players.filter(function (p) { return p.slot !== s; });
    sendAll({ t: 'left', slot: s });
    broadcastLobby();
  }

  /* client side */
  function clientData(m, ok) {
    if (!m || typeof m !== 'object') return;
    switch (m.t) {
      case 'welcome': ok(); net.me = m.slot; mp.phase = 'lobby'; ui.busy = false; ui.msg = ''; startTimer(); render(); break;
      case 'full': fail('This lobby is full (7 players).'); break;
      case 'lobby': net.players = m.players || []; render(); break;
      case 'pong': { var rtt = performance.now() - m.c; if (!net.owd || rtt / 2 < net.owd) net.owd = rtt / 2; break; }
      case 'start': beginRace(m.players || [], m.goIn || COUNTDOWN_MS); break;
      case 'left': net.gone[m.slot] = true; break;
      case 'S':
        if (Array.isArray(m.a)) m.a.forEach(function (r) { if (r && r[0] !== net.me && r.length === 12) pushSample(r[0], r.slice(1)); });
        break;
    }
  }

  /* ------------------------------------------------------------------ race data */
  function mySample() {
    var s = window.state;
    if (!s) return null;
    return [r3(s.d), r3(s.l), r3(s.yaw), r3(s.vel), r3(s.sideVel), r3(s.rot), r3(s.steer), r3(s.roll), r3(s.pitch), s.brakeLight > 0.1 ? 1 : 0, s.finished ? 1 : 0];
  }
  function pushSample(slot, v) {
    var b = net.bufs[slot] || (net.bufs[slot] = []);
    b.push({ t: performance.now(), v: v });
    if (b.length > 14) b.shift();
  }
  function netTick() {
    // watch the car choice while in the lobby
    if (gameReady() && mp.phase === 'lobby') {
      var c = myCar(), key = c.carId + ':' + c.tint;
      if (key !== net.lastCar) {
        net.lastCar = key;
        if (net.host) { var me = playerBySlot(0); if (me) { me.carId = c.carId; me.tint = c.tint; broadcastLobby(); } }
        else safeSend(net.conn, { t: 'car', carId: c.carId, tint: c.tint });
      }
    }
    if (mp.phase !== 'countdown' && mp.phase !== 'racing') return;
    var mine = mySample();
    if (!mine) return;
    if (net.host) {
      var arr = [[0].concat(mine)];
      Object.keys(net.latest).forEach(function (k) { arr.push([+k].concat(net.latest[k])); });
      sendAll({ t: 'S', a: arr });
    } else {
      safeSend(net.conn, { t: 's', a: mine });
    }
  }

  // called by the game for every online rival, instead of the AI driver
  window.__mpStep = function (i, dt) {
    var slot = i.slotId;
    if (net.gone[slot]) { i.vel = Math.max(0, i.vel - 9 * dt); i.d += i.vel * dt; i.brake = 1; return; }
    var b = net.bufs[slot];
    if (!b || !b.length) return;
    var now = performance.now() - BUFFER_MS, a = null, c = null, k, v;
    for (k = b.length - 1; k >= 0; k--) { if (b[k].t <= now) { a = b[k]; c = b[k + 1] || null; break; } }
    if (!a) v = b[0].v;
    else if (c) {
      var f = Math.min(1, Math.max(0, (now - a.t) / Math.max(1, c.t - a.t)));
      v = a.v.map(function (x, j) { return x + (c.v[j] - x) * f; });
    } else {
      var lag = Math.min(0.5, (now - a.t) / 1000);
      v = a.v.slice(); v[0] = a.v[0] + a.v[3] * lag;
    }
    i.d = v[0]; i.l = i.lane = i.targetLane = v[1]; i.yaw = v[2]; i.vel = v[3]; i.sideVel = v[4]; i.rot = v[5];
    i.steer = v[6]; i.roll = v[7]; i.pitch = v[8]; i.brake = v[9] > 0.5 ? 1 : 0;
    i.travel += v[3] * dt;
  };

  // called by the game every physics tick: hold the car on the line until GO
  window.__mpHook = function (s, input) {
    if (!mp.active) return;
    if (s.mode !== 'race' && (mp.phase === 'countdown' || mp.phase === 'racing')) { endRace(); return; }
    // "Race again" / restart after the online race: go back to a normal solo race
    if (mp.phase === 'racing' && !s.started) { endRace(); return; }
    if (mp.phase === 'countdown') {
      input.throttle = 0; input.brake = 1; input.hand = 1;
      if (performance.now() >= mp.goAt) {
        mp.phase = 'racing';
        if (!s.started) { s.started = true; if (s.event) s.event('start'); }
        flashCount('GO');
      }
    }
  };
  function endRace() {
    mp.active = false;
    mp.phase = net.peer ? 'lobby' : 'idle';
    hideCount(); render();
  }

  function gridD(slot) { return (3 - (slot >> 1)) * 14; }
  function gridLane(slot) { return (slot % 2 ? 1 : -1) * 1.67; }

  function closeGameMenus() {
    var a = window.app, n = 0;
    while (a && a.menu && a.menu.page && n++ < 8) { try { a.menu.act('back'); } catch (e) { break; } }
  }

  async function beginRace(players, goIn) {
    if (!gameReady()) return;
    var me = null;
    players.forEach(function (p) { if (p.slot === net.me) me = p; });
    if (!me) return;
    var a = window.app;
    mp.active = false; mp.phase = 'lobby';
    try { if (a.state.carId !== me.carId) await a.select(me.carId); } catch (e) { /* keep the current car */ }
    mp.drivers = players.filter(function (p) { return p.slot !== net.me; }).map(function (p) {
      return { name: p.name, carId: p.carId, tint: p.tint, slot: p.slot, net: true };
    });
    net.bufs = {}; net.latest = {}; net.gone = {};
    mp.name = me.name; mp.slot = net.me; mp.d = gridD(net.me); mp.lane = gridLane(net.me);
    mp.goAt = performance.now() + goIn - (net.host ? 0 : net.owd);
    mp.active = true; mp.phase = 'countdown';
    closeGameMenus();
    ui.open = false; setUiOpen(false); render();
    a.restart(0, 'race');
    runCountdown();
  }

  function hostStart() {
    if (!net.host || net.players.length < 2) return;
    var c = myCar(), me = playerBySlot(0);
    if (me) { me.carId = c.carId; me.tint = c.tint; }
    var msg = { t: 'start', goIn: COUNTDOWN_MS, players: net.players };
    sendAll(msg);
    beginRace(net.players, COUNTDOWN_MS);
  }

  /* ------------------------------------------------------------------ countdown overlay */
  var countTimer = 0;
  function runCountdown() {
    clearInterval(countTimer);
    countTimer = setInterval(function () {
      if (mp.phase !== 'countdown') { clearInterval(countTimer); return; }
      var left = Math.ceil((mp.goAt - performance.now()) / 1000);
      showCount(left > 0 ? String(left) : '');
    }, 100);
  }
  function showCount(t) { if (!els.count) return; els.count.textContent = t; els.count.style.opacity = t ? '1' : '0'; }
  function flashCount(t) { showCount(t); setTimeout(hideCount, 1100); }
  function hideCount() { if (els.count) els.count.style.opacity = '0'; }

  /* ------------------------------------------------------------------ interface */
  var CSS = [
    '#so-root{position:fixed;inset:0;z-index:2147483000;pointer-events:none;font:14px/1.4 system-ui,Segoe UI,Roboto,sans-serif;color:#eef1ee}',
    '#so-root *{box-sizing:border-box}',
    '#so-pill{position:fixed;top:10px;left:50%;transform:translateX(-50%);pointer-events:auto;cursor:pointer;background:rgba(14,18,20,.78);border:1px solid rgba(255,255,255,.22);border-radius:999px;padding:5px 14px;font-size:12px;letter-spacing:.14em;text-transform:uppercase;backdrop-filter:blur(6px)}',
    '#so-pill:hover{border-color:#e8b04b;color:#e8b04b}',
    '#so-pill b{color:#e8b04b;font-weight:600}',
    '#so-card{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:min(420px,94vw);max-height:92vh;overflow:auto;pointer-events:auto;background:rgba(14,18,20,.96);border:1px solid rgba(255,255,255,.18);border-radius:14px;padding:20px 22px;box-shadow:0 20px 60px rgba(0,0,0,.6)}',
    '#so-card h2{margin:0 0 2px;font-size:20px;font-weight:600;letter-spacing:.04em}',
    '#so-card .sub{margin:0 0 14px;color:#9aa5a2;font-size:13px}',
    '#so-card label{display:block;margin:12px 0 4px;font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#9aa5a2}',
    '#so-card input[type=text],#so-card select{width:100%;padding:9px 11px;background:#0a0d0e;color:#eef1ee;border:1px solid rgba(255,255,255,.22);border-radius:8px;font:inherit}',
    '#so-card input:focus,#so-card select:focus{outline:none;border-color:#e8b04b}',
    '#so-card button{font:inherit;cursor:pointer;border-radius:8px;padding:9px 14px;border:1px solid rgba(255,255,255,.28);background:#1b2226;color:#eef1ee}',
    '#so-card button:hover:not(:disabled){border-color:#e8b04b}',
    '#so-card button.pri{background:#e8b04b;color:#15110a;border-color:#e8b04b;font-weight:600}',
    '#so-card button:disabled{opacity:.45;cursor:default}',
    '#so-card .row{display:flex;gap:8px;margin-top:10px}',
    '#so-card .row>*{flex:1}',
    '#so-card .msg{margin-top:12px;padding:8px 10px;border-radius:8px;background:rgba(232,176,75,.12);border:1px solid rgba(232,176,75,.4);font-size:13px}',
    '#so-card .code{font-size:34px;letter-spacing:.3em;font-weight:700;text-align:center;color:#e8b04b;margin:6px 0 2px}',
    '#so-card .list{margin-top:10px;border:1px solid rgba(255,255,255,.14);border-radius:10px;overflow:hidden}',
    '#so-card .pl{display:flex;align-items:center;gap:10px;padding:8px 12px;border-top:1px solid rgba(255,255,255,.08)}',
    '#so-card .pl:first-child{border-top:0}',
    '#so-card .pl .n{flex:1;font-weight:600}',
    '#so-card .pl .c{color:#9aa5a2;font-size:12px}',
    '#so-card .dot{width:12px;height:12px;border-radius:50%;border:1px solid rgba(255,255,255,.4);flex:none}',
    '#so-card .tag{font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:#e8b04b;border:1px solid #e8b04b;border-radius:4px;padding:0 5px}',
    '#so-card .sw{display:flex;gap:7px;margin-top:6px;flex-wrap:wrap}',
    '#so-card .sw i{width:24px;height:24px;border-radius:50%;border:2px solid transparent;cursor:pointer;display:block}',
    '#so-card .sw i.on{border-color:#fff}',
    '#so-card .x{position:absolute;right:12px;top:10px;width:30px;padding:2px 0!important;line-height:1;font-size:18px}',
    '#so-card .hint{margin-top:12px;color:#7d8885;font-size:12px}',
    '#so-count{position:fixed;left:50%;top:32%;transform:translate(-50%,-50%);font-size:min(22vh,180px);font-weight:800;letter-spacing:.04em;color:#e8b04b;text-shadow:0 4px 30px rgba(0,0,0,.8);opacity:0;transition:opacity .15s;pointer-events:none}'
  ].join('\n');

  function build() {
    var st = $('style'); st.textContent = CSS; document.head.appendChild(st);
    els.root = $('div'); els.root.id = 'so-root';
    els.pill = $('div'); els.pill.id = 'so-pill'; els.pill.title = 'Online race (O)';
    els.pill.addEventListener('click', function () { toggle(); });
    els.card = $('div'); els.card.id = 'so-card'; els.card.style.display = 'none';
    els.count = $('div'); els.count.id = 'so-count';
    els.root.appendChild(els.pill); els.root.appendChild(els.card); els.root.appendChild(els.count);
    document.body.appendChild(els.root);
    // keep game keys out of the text boxes (the game listens on window)
    ['keydown', 'keyup', 'keypress'].forEach(function (type) {
      window.addEventListener(type, function (e) {
        if (e.target && els.card && els.card.contains(e.target)) e.stopImmediatePropagation();
      }, true);
    });
    window.addEventListener('keydown', function (e) {
      if ((e.key === 'o' || e.key === 'O') && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
        var t = e.target;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
        toggle();
      }
    });
    try { ui.name = localStorage.getItem(NAME_KEY) || ''; } catch (e) { ui.name = ''; }
    var m = /[#?&]lobby=([A-Za-z0-9]+)/.exec(location.hash + location.search);
    if (m) { ui.joinCode = cleanCode(m[1]); setOpen(true); }
    render();
  }
  function saveName() {
    var inp = els.card && els.card.querySelector('#so-name');
    if (inp) ui.name = cleanName(inp.value);
    if (!ui.name) ui.name = 'Driver';
    try { localStorage.setItem(NAME_KEY, ui.name); } catch (e) { /* private mode */ }
  }
  function setUiOpen(on) {
    window.__stradaUiOpen = on;
    if (on && document.pointerLockElement && document.exitPointerLock) { try { document.exitPointerLock(); } catch (e) { /* ignore */ } }
  }
  function setOpen(on) { ui.open = on; setUiOpen(on); render(); }
  function toggle() { setOpen(!ui.open); }

  function render() {
    if (!els.card) return;
    var inLobby = mp.phase === 'lobby' || mp.phase === 'countdown' || mp.phase === 'racing';
    els.pill.textContent = '';
    els.pill.appendChild(document.createTextNode('Online'));
    if (inLobby) { els.pill.appendChild(document.createTextNode(' \u00b7 ')); els.pill.appendChild($('b', '', net.code)); els.pill.appendChild(document.createTextNode(' \u00b7 ' + net.players.length + '/' + MAX_PLAYERS)); }
    els.card.style.display = ui.open ? 'block' : 'none';
    if (!ui.open) return;
    var keepName = els.card.querySelector('#so-name'), typed = keepName ? keepName.value : null;
    els.card.textContent = '';
    var x = $('button', 'x', '\u00d7'); x.title = 'Close (O)'; x.addEventListener('click', function () { setOpen(false); });
    els.card.appendChild(x);
    if (inLobby) renderLobby(); else renderStart(typed);
    if (ui.msg) els.card.appendChild($('div', 'msg', ui.msg));
  }

  function renderStart(typed) {
    els.card.appendChild($('h2', '', 'Online race'));
    els.card.appendChild($('p', 'sub', 'Race up to 7 friends on the same road.'));
    els.card.appendChild($('label', '', 'Your name'));
    var name = $('input'); name.type = 'text'; name.id = 'so-name'; name.maxLength = 14; name.placeholder = 'Enter your name';
    name.value = typed != null ? typed : ui.name; name.autocomplete = 'off';
    els.card.appendChild(name);
    var create = $('button', 'pri', 'Create lobby'); create.disabled = ui.busy;
    create.addEventListener('click', function () { if (!cleanName(name.value)) { setMsg('Type your name first.'); name.focus(); return; } ui.name = cleanName(name.value); createLobby(); });
    var row = $('div', 'row'); row.appendChild(create); els.card.appendChild(row);
    els.card.appendChild($('label', '', 'Or join a friend'));
    var code = $('input'); code.type = 'text'; code.id = 'so-code'; code.maxLength = 8; code.placeholder = 'Lobby code'; code.autocomplete = 'off'; code.value = ui.joinCode;
    code.addEventListener('input', function () { ui.joinCode = cleanCode(code.value); });
    var join = $('button', '', 'Join'); join.disabled = ui.busy;
    var doJoin = function () { if (!cleanName(name.value)) { setMsg('Type your name first.'); name.focus(); return; } ui.name = cleanName(name.value); ui.joinCode = cleanCode(code.value); joinLobby(ui.joinCode); };
    join.addEventListener('click', doJoin);
    code.addEventListener('keydown', function (e) { if (e.key === 'Enter') doJoin(); });
    var row2 = $('div', 'row'); row2.appendChild(code); row2.appendChild(join); row2.lastChild.style.flex = '0 0 90px';
    els.card.appendChild(row2);
    els.card.appendChild($('div', 'hint', 'The host sends the link or the code to friends. Everyone needs an internet connection. Press O to open or close this window.'));
  }

  function renderLobby() {
    els.card.appendChild($('h2', '', net.host ? 'Your lobby' : 'Lobby'));
    els.card.appendChild($('div', 'code', net.code));
    var lk = $('div', 'sub', net.host ? 'Send this code, or the link, to your friends.' : 'Waiting for the host to start the race.');
    lk.style.textAlign = 'center'; els.card.appendChild(lk);
    if (net.host) {
      var copy = $('button', '', 'Copy invite link');
      copy.addEventListener('click', function () {
        var done = function () { copy.textContent = 'Link copied'; setTimeout(function () { copy.textContent = 'Copy invite link'; }, 1600); };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link()).then(done, function () { window.prompt('Copy this link:', link()); });
        else window.prompt('Copy this link:', link());
      });
      var row = $('div', 'row'); row.appendChild(copy); els.card.appendChild(row);
    }
    var list = $('div', 'list'), names = carNames();
    net.players.forEach(function (p) {
      var line = $('div', 'pl');
      var dot = $('span', 'dot'); dot.style.background = paintHex(p.tint);
      line.appendChild(dot);
      line.appendChild($('span', 'n', p.name + (p.slot === net.me ? ' (you)' : '')));
      line.appendChild($('span', 'c', (names[p.carId] || 'Car') + ' \u00b7 ' + paintName(p.tint)));
      if (p.slot === 0) line.appendChild($('span', 'tag', 'host'));
      list.appendChild(line);
    });
    els.card.appendChild(list);
    // my car
    var locked = mp.phase === 'countdown' || mp.phase === 'racing';
    els.card.appendChild($('label', '', 'Your car'));
    var sel = $('select'); sel.disabled = locked;
    var cur = myCar();
    names.forEach(function (n, i) { var o = $('option', '', n); o.value = String(i); if (i === cur.carId) o.selected = true; sel.appendChild(o); });
    sel.addEventListener('change', async function () {
      try { await window.app.select(+sel.value); } catch (e) { /* ignore */ }
      render();
    });
    els.card.appendChild(sel);
    var sw = $('div', 'sw');
    (window.__paints || []).forEach(function (p, i) {
      var d = $('i', i === cur.tint ? 'on' : ''); d.style.background = p[1]; d.title = p[0];
      d.addEventListener('click', function () {
        if (locked) return;
        var a = window.app; a.prefs.paints[a.state.carId] = i;
        try { a.setPaint(); } catch (e) { try { a.applyDesign(); } catch (e2) { /* ignore */ } }
        try { a.save(); } catch (e3) { /* ignore */ }
        render();
      });
      sw.appendChild(d);
    });
    els.card.appendChild(sw);
    // actions
    var row2 = $('div', 'row');
    if (net.host) {
      var go = $('button', 'pri', net.players.length < 2 ? 'Waiting for players...' : 'Start race');
      go.disabled = net.players.length < 2 || mp.phase === 'countdown';
      go.addEventListener('click', hostStart);
      row2.appendChild(go);
    }
    var leave = $('button', '', 'Leave lobby');
    leave.addEventListener('click', function () { resetNet(); try { window.state.mode === 'race' && window.app.restart(window.state.d, 'drive'); } catch (e) { /* ignore */ } });
    row2.appendChild(leave);
    els.card.appendChild(row2);
    els.card.appendChild($('div', 'hint', net.host ? 'The race is the full road from the lake to Punta Stella. Start again any time after your own race.' : 'Pick your car and colour. The host starts the race and everybody gets the same countdown.'));
  }

  window.StradaOnline = { net: net, mp: mp, ui: ui, createLobby: createLobby, joinLobby: joinLobby, start: hostStart, leave: resetNet, open: setOpen, tick: netTick };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build);
  else build();
})();
