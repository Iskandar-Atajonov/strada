/*
 * STRADA - Passo Sera: mouse gearbox (fast H-gate with neutral)
 *
 * With Settings > Driving > Transmission = "Paddles", the mouse becomes a
 * gear lever. The cursor is hidden and captured, and a gate appears at the
 * bottom of the screen showing where the lever is.
 *
 *            1   3   5   7      <- push forward
 *            |   |   |   |
 *      N  ---+---+---+---+---   <- neutral channel (slide sideways here)
 *            |   |   |   |
 *            2   4   6          <- pull back
 *
 *  - Calm lever: at the default SENS 0.6 a gear is about 70 mouse pixels from the
 *    middle line, and the columns are about 120 pixels apart. Nothing is lost to a
 *    lag filter, so fast flicks count in full.
 *  - Too twitchy or too sluggish for your mouse? Press ] for shorter throws or
 *    [ for longer throws while you drive (steps of 15%, SENS 0.15 - 4). The gate
 *    shows the new SENS value and the setting is remembered.
 *  - To change column: pull out of the gear (you are in NEUTRAL), sweep
 *    sideways, push into a slot. You do not need to aim: the column nearest to
 *    the lever catches it, and a hard sweep to either end of the gate always
 *    stops at the last column.
 *  - Sweeping sideways never changes gear, even when your hand drifts up or
 *    down, and sweeping sideways while in a gear does nothing at all.
 *  - Pull out of a slot and you are in NEUTRAL: the engine is disconnected, the
 *    car coasts and the throttle only revs the engine.
 *  - The game's own gear rules still apply. If the car refuses a gear (too fast
 *    for it, or too slow) the lever springs back to neutral, the gate flashes
 *    and says TOO FAST or TOO SLOW.
 *  - Z / X still work. Nothing happens in Automatic, with cruise on, or while a
 *    menu is open (the cursor comes back for menus). Esc pauses as usual.
 *
 * How to install:
 *   1. Put this file next to index.html.
 *   2. In index.html, add this line as the FIRST thing inside <head>, before
 *      the <script type="module"> line:
 *          <script src="./mouse-paddles.js"></script>
 *
 * Why it must come first: the game only shares its car state with outside
 * scripts when the page address has ?diagnostics. This script adds that to
 * the address (without reloading) before the game starts.
 */
(function () {
  "use strict";
  if (window.__stradaMouseShifter) return;
  window.__stradaMouseShifter = true;

  // ---- settings ---------------------------------------------------------
  var SENS = 0.6;               // lever speed. Higher = shorter throws, lower = calmer lever. Change it in the game with [ and ]
  var COL_PX = 72;              // mouse travel between two columns
  var ROW_PX = 42;              // mouse travel from the middle line to the end of a slot
  var SEAT_IN = 0.52;           // push this far (share of ROW_PX) to engage a gear
  var SEAT_OUT = 0.36;          // pull back to this to come out of gear (neutral)
  var CENTERING = 0.80;         // how firmly a sideways sweep straightens the lever (0.5 - 1.0)
  var HIDE_CURSOR = true;       // hide the mouse arrow while the shifter is in use
  var USE_POINTER_LOCK = true;  // capture the mouse so it never hits a screen edge
  var SHOW_GATE = true;         // gate display at the bottom centre
  var GEARS_BY_CAR = [7, 7, 5, 6, 6, 5]; // forward gears: Corsa 6S, Falco R, Strale 82, Livia Turismo, Rocca Q4, Borgo Furgone
  // -----------------------------------------------------------------------

  // Let the game share its state (window.app). Runs before the game script
  // starts when this file is loaded first in <head>.
  try {
    var q = location.search;
    if (!/[?&]diagnostics(=|&|$)/.test(q)) {
      history.replaceState(history.state, "", location.pathname + (q ? q + "&" : "?") + "diagnostics" + location.hash);
    }
  } catch (e) { /* the address bar is only cosmetic */ }

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  var NEU = { on: false, sim: 960, display: 960, thr: 0 }; // neutral state used by the physics hook
  var fx = 0;                // where the lever is along the gate, in mouse pixels
  var lv = { x: 0, y: 0 };   // what the knob shows: x is pulled onto the column as you push. y < 0 is forward
  var seated = 0;            // gear slot the lever is pushed into (0 = none)
  var held = 0;              // gear the car is in because of the lever (0 = neutral)
  var engaging = null;       // gear we asked the game for and are waiting on
  var blockUntil = 0;        // ignore push/pull for a moment after a refused gear
  var msg = { text: "", until: 0, warn: false };
  var lastMove = 0;
  var active = false, patched = false, depth = 0, weUnlocked = false;
  var resume = null, curN = 0, menuWatched = false, gearWatched = false, noLockUntil = 0;

  function game() {
    var a = window.app;
    return a && a.ready && a.menu && a.state ? { app: a, st: a.state } : null;
  }
  function gearCount(g) {
    var n = GEARS_BY_CAR[g.st.carId];
    return n > 0 ? n : 7;
  }
  function usable(g) {
    var s = g.st;
    return !!(s.manual && !s.autopilot && !s.wrecked && !s.finished && !g.app.menu.page && !window.__stradaUiOpen);
  }

  // ---- the lever -------------------------------------------------------------
  function colOf(x) { return Math.round(x / COL_PX); }
  // a column that has no bottom slot (the last one of a 7-speed) stops the lever early
  function maxDown(c, n) { return 2 * c + 2 <= n ? ROW_PX : ROW_PX * 0.15; }

  function placeAtGear(gear, n) {
    var c = Math.floor((gear - 1) / 2);
    fx = c * COL_PX;
    lv.y = gear % 2 === 1 ? -ROW_PX : ROW_PX;
    lv.x = fx;
    seated = held = gear;
  }

  // Work out which slot the lever is in and where the knob is drawn.
  function settle(n) {
    var c = colOf(fx), seatIn = SEAT_IN * ROW_PX, seatOut = SEAT_OUT * ROW_PX;
    lv.y = clamp(lv.y, -ROW_PX, maxDown(c, n));
    var f = Math.abs(lv.y), slot = 0;
    if (f > 0) {
      var cand = lv.y < 0 ? 2 * c + 1 : 2 * c + 2;
      if (cand <= n && (cand === seated ? f >= seatOut : f >= seatIn)) slot = cand;
    }
    seated = slot;
    if (slot) fx = c * COL_PX;                 // in a gear the lever is guided by the slot
    var t = slot ? 1 : clamp(f / seatIn, 0, 1);
    lv.x = fx + (c * COL_PX - fx) * t;         // pushing draws the lever onto the nearest column
  }

  // Move the lever by (dx, dy) mouse pixels.
  //  - in a gear: only back and forth along the slot (sideways does nothing)
  //  - not in a gear: slide sideways freely; a sideways sweep pulls the lever back onto the
  //    middle line, so hand drift can never push it into a slot; a push towards a slot
  //    engages it as soon as it is deep enough, in the column nearest to the lever
  function moveLever(dx, dy, n) {
    var width = (Math.ceil(n / 2) - 1) * COL_PX;
    if (!seated && dx) {
      fx = clamp(fx + dx, 0, width);
      var pull = Math.min(Math.abs(lv.y), Math.abs(dx) * CENTERING);
      lv.y += lv.y < 0 ? pull : -pull;
    }
    if (dy && Date.now() >= blockUntil) lv.y += dy;
    settle(n);
  }

  // ---- neutral: hooks into the game's physics step ---------------------------
  function zeroRatio() { return 0; }

  function neutralTick(st, orig, input, dt) {
    var step = dt > 0 && dt < 0.25 ? dt : 1 / 60;
    var pedal = input && input.throttle > 0 ? Math.min(1, +input.throttle) : 0;
    var inp = input && input.throttle ? Object.create(input, { throttle: { value: 0 } }) : input;
    st.request = 0;
    st.throttle = 0;
    st.driveLoad = 0;               // no power reaches the wheels
    NEU.display = st.rpm;
    st.rpm = NEU.sim;               // the car's own maths sees an idling engine: no engine braking
    st.setRatio = zeroRatio;        // ...and no wheel-driven rpm
    try {
      return orig.call(st, inp, dt);
    } finally {
      delete st.setRatio;
      NEU.sim = st.rpm;
      // what the driver sees and hears: the engine revving freely with the pedal
      NEU.thr += (pedal - NEU.thr) * (1 - Math.exp(-step * 10));
      var top = (st.maxRPM > 0 ? st.maxRPM : 8000) * 0.93;
      var goal = NEU.sim + NEU.thr * (top - NEU.sim);
      NEU.display += (goal - NEU.display) * (1 - Math.exp(-step * (goal > NEU.display ? 7 : 4)));
      st.rpm = NEU.display;
      st.throttle = NEU.thr;
      st.driveLoad = NEU.thr * 0.5;
      if (pedal > 0) st.idle = 0;
    }
  }

  function install(g) {
    if (patched) return;
    var proto = Object.getPrototypeOf(g.st);
    if (!proto || typeof proto.tick !== "function") return;
    patched = true;
    var orig = proto.tick;
    proto.tick = function (input, dt) {
      var a = window.app;
      var neutral = NEU.on && depth === 0 && a && this === a.state;
      depth++;
      try {
        return neutral ? neutralTick(this, orig, input, dt) : orig.apply(this, arguments);
      } finally {
        depth--;
      }
    };
  }

  function setNeutral(g, on) {
    if (on && !NEU.on) {
      NEU.sim = 960;
      NEU.display = g.st.rpm;
      NEU.thr = g.st.throttle || 0;
    }
    NEU.on = on;
  }

  // ---- connecting the lever to the car --------------------------------------
  function refuse(g, to) {
    var s = g.st, n = gearCount(g);
    engaging = null;
    held = seated = 0;
    lv.y = 0;
    settle(n);
    blockUntil = Date.now() + 200;
    setNeutral(g, true);
    msg.text = to < s.gear ? "TOO FAST" : "TOO SLOW";
    msg.warn = true;
    msg.until = Date.now() + 1100;
    if (gate) {
      gate.classList.remove("deny");
      void gate.offsetWidth;
      gate.classList.add("deny");
      setTimeout(function () { if (gate) gate.classList.remove("deny"); }, 460);
    }
  }

  function drive(g, n) {
    var s = g.st, now = Date.now();
    if (s.gear < 0) { setNeutral(g, false); engaging = null; return; } // reversing: the game's own logic
    // the game changed gear itself (Z / X, stopping, restart): follow it
    if (!engaging && seated && held && s.gear !== held) placeAtGear(s.gear, n);
    if (!seated) {
      if (engaging) { if (s.request !== 0) s.request = 0; engaging = null; }
      held = 0;
      setNeutral(g, true);
      return;
    }
    if (!engaging) {
      if (seated === s.gear) { held = seated; setNeutral(g, false); return; }
      if (s.request === 0 && s.shift <= 0) {
        setNeutral(g, false);
        s.request = seated - s.gear;          // the game decides if that gear is allowed
        engaging = { to: seated, at: now };
      } else {
        setNeutral(g, true);
      }
      return;
    }
    if (s.request === 0) {                    // the game has answered
      if (s.gear === engaging.to) { held = engaging.to; engaging = null; }
      else refuse(g, engaging.to);
    } else if (now - engaging.at > 900) {
      s.request = 0;
      refuse(g, engaging.to);
    }
  }

  function syncToCar(g, n) {
    engaging = null;
    NEU.on = false;
    if (g.st.gear > 0) placeAtGear(Math.min(g.st.gear, n), n);
    else { fx = 0; lv.x = 0; lv.y = 0; seated = held = 0; }
  }

  function deactivate(g) {
    // pausing in neutral keeps you in neutral when you come back
    resume = NEU.on && g.st.manual && g.st.kmh > 3 ? { x: fx, carId: g.st.carId } : null;
    active = false;
    engaging = null;
    held = seated = 0;
    NEU.on = false;
    document.documentElement.classList.remove("mg-nocursor");
    if (document.pointerLockElement) {
      weUnlocked = true;
      setTimeout(function () { weUnlocked = false; }, 400);
      try { document.exitPointerLock(); } catch (e) {}
    }
  }

  // ---- mouse input ----------------------------------------------------------------
  var lastX = null, lastY = null;
  window.addEventListener("pointermove", function (e) {
    if (e.pointerType && e.pointerType !== "mouse") return;
    var dx = e.movementX, dy = e.movementY;
    if (dx === undefined || dy === undefined) {           // very old browsers
      dx = lastX === null ? 0 : e.clientX - lastX;
      dy = lastY === null ? 0 : e.clientY - lastY;
    }
    lastX = e.clientX; lastY = e.clientY;
    var g = game();
    if (!g || !usable(g) || !active || (!dx && !dy)) return;
    lastMove = Date.now();
    var n = gearCount(g);
    dx = clamp(dx, -250, 250); dy = clamp(dy, -250, 250);
    moveLever(dx * SENS, dy * SENS, n);
    drive(g, n);
    paint(g, true);
  }, { passive: true, capture: true });

  // Capture the mouse on the first key press or click while driving.
  function gesture(e) {
    if (!USE_POINTER_LOCK || document.pointerLockElement || Date.now() < noLockUntil) return;
    if (e.type === "keydown" && (e.code === "Escape" || e.repeat)) return;
    var g = game();
    if (!g || !usable(g)) return;
    var el = document.getElementById("world") || document.body;
    if (!el || !el.requestPointerLock) return;
    try {
      var p = el.requestPointerLock();
      if (p && p.catch) p.catch(function () {});
    } catch (err) { /* the browser said no: the hidden cursor still works */ }
  }
  window.addEventListener("keydown", gesture, true);
  window.addEventListener("pointerdown", gesture, true);

  // [ and ] change the lever sensitivity while driving, and the value is remembered.
  var SENS_KEY = "strada-mouse-shifter-sens2"; // new name: an older saved value (made for the faster default) is ignored
  try {
    var savedSens = parseFloat(localStorage.getItem(SENS_KEY));
    if (savedSens >= 0.15 && savedSens <= 4) SENS = savedSens;
  } catch (e) { /* no storage: the default stays */ }
  window.addEventListener("keydown", function (e) {
    if ((e.code !== "BracketLeft" && e.code !== "BracketRight") || e.repeat) return;
    var g = game();
    if (!g || !usable(g)) return;
    SENS = clamp(Math.round(SENS * (e.code === "BracketRight" ? 1.15 : 1 / 1.15) * 100) / 100, 0.15, 4);
    try { localStorage.setItem(SENS_KEY, String(SENS)); } catch (err) {}
    msg.text = "SENS " + SENS.toFixed(2);
    msg.warn = false;
    msg.until = Date.now() + 1300;
    paintKey = "";
    paint(g, true);
  }, true);

  // If the browser refuses to capture the mouse, stop asking for a while. The
  // hidden cursor and the lever still work, you just can't swing past a screen edge.
  document.addEventListener("pointerlockerror", function () { noLockUntil = Date.now() + 10000; });

  // Esc releases the captured mouse first. Turn that into the normal pause menu.
  document.addEventListener("pointerlockchange", function () {
    if (document.pointerLockElement) return;
    if (weUnlocked) { weUnlocked = false; return; }
    setTimeout(function () {
      var g = game();
      if (g && usable(g)) g.app.action("pause");
    }, 80);
  });

  // ---- gate display ----------------------------------------------------------------
  var VC = 50, VR = 32, PX = 26, PY = 30;     // gate drawing: column spacing, slot reach, padding
  var gate = null, knob = null, readout = null, statusEl = null, nline = null, gateN = 0;
  var slotEls = [], labelEls = [], colEls = [], paintKey = "";

  function injectCss() {
    var css = document.createElement("style");
    css.textContent =
      "html.mg-nocursor,html.mg-nocursor *{cursor:none!important}" +
      "#mouseGate{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:3;display:flex;align-items:center;gap:16px;" +
      "padding:12px 20px 12px 16px;border-radius:20px;background:linear-gradient(180deg,rgba(30,35,40,.93),rgba(10,12,15,.96));" +
      "border:1px solid rgba(255,255,255,.14);box-shadow:0 12px 34px rgba(0,0,0,.5),inset 0 1px 0 rgba(255,255,255,.09);" +
      "backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);pointer-events:none;user-select:none;" +
      "font-family:Bahnschrift,'Segoe UI',system-ui,sans-serif;transition:opacity .35s}" +
      "#mouseGate[hidden]{display:none}" +
      "#mouseGate.idle{opacity:.82}" +
      "#mouseGate .mg-read{width:74px;text-align:center;line-height:1}" +
      "#mouseGate .mg-read small{display:block;margin-bottom:6px;font-size:10px;letter-spacing:.24em;color:rgba(255,255,255,.45)}" +
      "#mouseGate .mg-read b{display:block;font-size:54px;font-weight:700;color:#ffd854;text-shadow:0 0 18px rgba(255,216,84,.45)}" +
      "#mouseGate.neutral .mg-read b{color:#8de7b0;text-shadow:0 0 18px rgba(141,231,176,.45)}" +
      "#mouseGate.rev .mg-read b{color:#ff8a7a;text-shadow:0 0 18px rgba(255,138,122,.45)}" +
      "#mouseGate .mg-read em{display:block;min-height:11px;margin-top:7px;font-style:normal;font-size:9px;font-weight:700;letter-spacing:.16em;color:rgba(141,231,176,.85)}" +
      "#mouseGate.warn .mg-read em{color:#ff8a7a}" +
      "#mouseGate .mg-gate{position:relative;flex:none}" +
      "#mouseGate svg{display:block;overflow:visible}" +
      "#mouseGate .t0{fill:none;stroke:rgba(255,255,255,.1);stroke-width:30;stroke-linecap:round;stroke-linejoin:round}" +
      "#mouseGate .t1{fill:none;stroke:rgba(3,5,7,.92);stroke-width:22;stroke-linecap:round;stroke-linejoin:round}" +
      "#mouseGate .cl{fill:none;stroke:rgba(255,216,84,0);stroke-width:22;stroke-linecap:round;transition:stroke .12s}" +
      "#mouseGate .cl.hot{stroke:rgba(255,216,84,.17)}" +
      "#mouseGate .cl.in{stroke:rgba(255,216,84,.24)}" +
      "#mouseGate .nl{fill:none;stroke:rgba(255,255,255,.18);stroke-width:1.6;stroke-dasharray:2 5;stroke-linecap:round}" +
      "#mouseGate .nl.on{stroke:rgba(141,231,176,.95)}" +
      "#mouseGate .sl{fill:rgba(255,255,255,.05);stroke:rgba(255,255,255,.24);stroke-width:1.3}" +
      "#mouseGate .sl.on{fill:rgba(255,216,84,.24);stroke:#ffd854}" +
      "#mouseGate .lb{fill:rgba(255,255,255,.62);font:700 14px Bahnschrift,'Segoe UI',system-ui,sans-serif;text-anchor:middle}" +
      "#mouseGate .lb.on{fill:#ffd854}" +
      "#mouseGate .mg-knob{position:absolute;left:0;top:0;width:30px;height:30px;margin:-15px 0 0 -15px;border-radius:50%;" +
      "background:radial-gradient(circle at 34% 28%,#fff 0,#d3dade 32%,#7d878d 78%,#4d555a 100%);" +
      "box-shadow:0 4px 9px rgba(0,0,0,.6),inset 0 -2px 4px rgba(0,0,0,.35);will-change:transform}" +
      "#mouseGate .mg-knob.in{background:radial-gradient(circle at 34% 28%,#fff6cf 0,#ffd854 38%,#d09a12 100%);" +
      "box-shadow:0 0 0 2px rgba(255,216,84,.55),0 0 20px rgba(255,216,84,.8),0 4px 9px rgba(0,0,0,.6)}" +
      "#mouseGate.deny{border-color:rgba(255,110,96,.9);animation:mgdeny .44s}" +
      "@keyframes mgdeny{0%,100%{transform:translateX(-50%)}25%{transform:translateX(calc(-50% - 6px))}75%{transform:translateX(calc(-50% + 6px))}}";
    document.head.appendChild(css);
  }

  function buildGate(n) {
    if (!gate) {
      injectCss();
      gate = document.createElement("div");
      gate.id = "mouseGate";
      gate.setAttribute("aria-hidden", "true");
      document.body.appendChild(gate);
    }
    var cols = Math.ceil(n / 2);
    var w = (cols - 1) * VC + PX * 2, h = VR * 2 + PY * 2, cy = PY + VR;
    var t = "", cl = "", s = "", c, k;
    t += "M" + PX + " " + cy + "H" + (PX + (cols - 1) * VC);
    for (c = 0; c < cols; c++) {
      var xc = PX + c * VC, yb = 2 * c + 2 <= n ? PY + 2 * VR : cy;
      t += "M" + xc + " " + PY + "V" + yb;
      cl += '<path class="cl" d="M' + xc + " " + PY + "V" + yb + '"/>';
    }
    s += '<svg width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + " " + h + '">';
    s += '<path class="t0" d="' + t + '"/><path class="t1" d="' + t + '"/>' + cl;
    s += '<path class="nl" d="M' + PX + " " + cy + "H" + (PX + (cols - 1) * VC) + '"/>';
    for (k = 1; k <= n; k++) {
      var cc = Math.floor((k - 1) / 2), top = k % 2 === 1;
      var sx = PX + cc * VC, sy = top ? PY : PY + 2 * VR;
      s += '<circle class="sl" cx="' + sx + '" cy="' + sy + '" r="12"/>';
      s += '<text class="lb" x="' + sx + '" y="' + (top ? sy - 19 : sy + 25) + '">' + k + "</text>";
    }
    s += "</svg>";
    gate.innerHTML = '<div class="mg-read"><small>GEAR</small><b>1</b><em></em></div><div class="mg-gate" style="width:' + w + "px;height:" + h + 'px">' + s + '<i class="mg-knob"></i></div>';
    readout = gate.querySelector(".mg-read b");
    statusEl = gate.querySelector(".mg-read em");
    knob = gate.querySelector(".mg-knob");
    nline = gate.querySelector(".nl");
    slotEls = gate.querySelectorAll(".sl");
    labelEls = gate.querySelectorAll(".lb");
    colEls = gate.querySelectorAll(".cl");
    gateN = n;
    paintKey = "";
  }

  function paint(g, on) {
    if (!SHOW_GATE || !document.body) return;
    var hud = document.getElementById("hud");
    var show = !!(on && hud && !hud.hidden);
    if (!show) { if (gate) gate.hidden = true; return; }
    var n = gearCount(g);
    if (!gate || gateN !== n) buildGate(n);
    gate.hidden = false;
    var s = g.st, now = Date.now();
    var reverse = s.gear < 0, neutral = !reverse && NEU.on;
    var inGear = !reverse && !NEU.on && held;
    var col = colOf(fx), f = Math.abs(lv.y);
    var target = 0, ready = 0;                       // the slot the lever is heading into
    if (!reverse && !seated && f > 1.5) {
      var cand = lv.y < 0 ? 2 * col + 1 : 2 * col + 2;
      if (cand <= n) { target = cand; ready = Math.min(1, f / (SEAT_IN * ROW_PX)); }
    }
    var hot = !reverse && !inGear ? col : -1;        // the column a push would go into
    var engCol = inGear ? Math.floor((s.gear - 1) / 2) : -1;
    var shown = now < msg.until;
    var warn = shown && msg.warn;
    var text = reverse ? "R" : neutral ? "N" : String(s.gear);
    var note = shown ? msg.text : neutral ? "NEUTRAL" : "";
    var vx = PX + lv.x / COL_PX * VC, vy = PY + VR + lv.y / ROW_PX * VR;
    var idle = now - lastMove > 2500;
    var key = [vx.toFixed(1), vy.toFixed(1), text, inGear ? 1 : 0, target, Math.round(ready * 8), hot, engCol, idle ? 1 : 0, note].join("/");
    if (key === paintKey) return;
    paintKey = key;
    knob.style.transform = "translate(" + vx.toFixed(1) + "px," + vy.toFixed(1) + "px)";
    knob.className = "mg-knob" + (inGear ? " in" : "");
    readout.textContent = text;
    statusEl.textContent = note;
    gate.classList.toggle("neutral", neutral);
    gate.classList.toggle("rev", reverse);
    gate.classList.toggle("idle", idle);
    gate.classList.toggle("warn", warn);
    nline.setAttribute("class", "nl" + (neutral ? " on" : ""));
    var c, k;
    for (c = 0; c < colEls.length; c++) {
      colEls[c].setAttribute("class", "cl" + (c === hot ? " hot" : "") + (c === engCol ? " in" : ""));
    }
    for (k = 1; k <= n; k++) {
      var lit = inGear && k === s.gear, el = slotEls[k - 1];
      el.setAttribute("class", "sl" + (lit ? " on" : ""));
      if (k === target) {
        el.style.fill = "rgba(255,216,84," + (0.06 + 0.32 * ready).toFixed(2) + ")";
        el.style.stroke = "rgba(255,216,84," + (0.3 + 0.7 * ready).toFixed(2) + ")";
      } else {
        el.style.fill = "";
        el.style.stroke = "";
      }
      labelEls[k - 1].setAttribute("class", "lb" + (lit || (k === target && ready > 0.5) ? " on" : ""));
    }
  }

  // The game's own gear readout has no neutral: show N there too. The game only
  // rewrites it when its own value changes, so set it now and fix it back if it does.
  function showNeutralInHud() {
    if (!NEU.on) return;
    var el = document.getElementById("gear");
    if (el && el.textContent !== "N") el.textContent = "N";
  }
  function watchGearReadout() {
    var el = document.getElementById("gear");
    if (!el) return false;
    new MutationObserver(showNeutralInHud).observe(el, { childList: true, characterData: true, subtree: true });
    return true;
  }

  function update() {
    var g = game();
    if (!g) return;
    install(g);
    lookForGameParts();
    var on = usable(g);
    if (!on) {
      if (active) deactivate(g);
      paint(g, false);
      return;
    }
    var n = gearCount(g);
    if (!active) {
      active = true;
      lastMove = Date.now();
      curN = n;
      if (resume && resume.carId === g.st.carId && g.st.gear > 0 && g.st.kmh > 3) {
        syncToCar(g, n);
        fx = clamp(resume.x, 0, (Math.ceil(n / 2) - 1) * COL_PX);
        lv.y = 0;
        seated = held = 0;
        settle(n);
        setNeutral(g, true);
      } else {
        syncToCar(g, n);
      }
      resume = null;
    } else if (curN !== n) {
      curN = n;
      syncToCar(g, n);                      // another car
    }
    document.documentElement.classList.toggle("mg-nocursor", HIDE_CURSOR);
    drive(g, n);
    showNeutralInHud();
    paint(g, true);
  }
  setInterval(update, 33);

  // ---- Controls page: list the mouse gate under the paddle keys --------------
  function addControlsRow(root) {
    var all = root.querySelectorAll("*");
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el.children.length || el.textContent.trim() !== "Paddles down / up") continue;
      var row = el.parentElement;
      if (!row || row.dataset.mouseRow) return;
      if (row.nextElementSibling && row.nextElementSibling.dataset.mouseRow) return;
      var copy = row.cloneNode(true);
      copy.dataset.mouseRow = "1";
      var spans = copy.querySelectorAll("*");
      for (var j = 0; j < spans.length; j++) {
        if (!spans[j].children.length && spans[j].textContent.trim() === "Paddles down / up") {
          spans[j].textContent = "Paddles by mouse";
        }
      }
      var keys = copy.querySelectorAll("kbd");
      if (!keys.length) continue;
      keys[0].textContent = "Mouse H-gate";
      for (var k = 1; k < keys.length; k++) keys[k].remove();
      row.parentNode.insertBefore(copy, row.nextSibling);
      return;
    }
  }

  function watchMenu() {
    var o = document.getElementById("overlay");
    if (!o) return false;
    new MutationObserver(function () {
      if (!o.hidden && o.textContent.indexOf("Paddles down / up") !== -1) addControlsRow(o);
    }).observe(o, { childList: true, subtree: true });
    return true;
  }
  // The menu and the HUD are built by the game; keep looking until they exist.
  function lookForGameParts() {
    if (!menuWatched) menuWatched = watchMenu();
    if (!gearWatched) gearWatched = watchGearReadout();
  }
  lookForGameParts();
  document.addEventListener("DOMContentLoaded", lookForGameParts);

  // For testing from the console: stradaMouseShifter.debug()
  window.stradaMouseShifter = {
    debug: function () {
      return { x: lv.x, fx: fx, y: lv.y, seated: seated, held: held, neutral: NEU.on, engaging: !!engaging, active: active };
    }
  };
})();
