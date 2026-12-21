/* STRADA mod loader v1
 * Loads the original game bundle, applies small text patches in memory, then runs it.
 *  - adds 3 more drivable cars (the traffic cars: Livia Turismo, Rocca Q4, Borgo Furgone)
 *  - exposes window.game / window.state / window.app (needed by the add-on scripts)
 *  - hooks for the online race lobby (strada-online.js): other players appear as race rivals
 *  - switches off the built-in 'Private drive' entry (it needs the original website's server)
 * If any patch does not match (a different game version), the original game starts unchanged.
 * No files in /assets are modified.
 */
(function () {
  'use strict';
  var tag = document.currentScript;
  var BUNDLE = (tag && tag.getAttribute('data-bundle')) || window.__STRADA_BUNDLE || './assets/index-CobbB2bV.js';

  /* ---- new cars: id 3,4,5 reuse the chassis of 0,1,2 and the low-poly traffic bodies ---- */
  var EI_NEW =
    ',{name:"Livia Turismo",year:"2024",type:"Turbo four-cylinder touring car",power:340,weight:1380,speed:248,grip:1.02,edge:.994,tint:4}' +
    ',{name:"Rocca Q4",year:"2023",type:"Twin-turbo V6 all-wheel drive",power:400,weight:1700,speed:262,grip:1.0,edge:1.04,tint:5}' +
    ',{name:"Borgo Furgone",year:"2022",type:"Diesel delivery van",power:220,weight:1950,speed:178,grip:.9,edge:.955,tint:2}';

  var I1_NEW =
    ',{wb:2.54,radius:.352,front:.421,height:.465,inertia:1.55,drive:.34,nose:2.24,tail:2.274,redline:6900,gears:[58,98,140,182,222,252],corner:10.6,aero:110e-6,delivery:.13,spring:1,brakes:.58,lock:.487,boost:.99}' +
    ',{wb:2.77,radius:.364,front:.438,height:.412,inertia:1.624,drive:0,nose:2.305,tail:2.36,redline:6600,gears:[62,104,150,196,240,270],corner:10.8,aero:140e-6,delivery:.12,spring:1.08,brakes:.6,lock:.441,boost:.97}' +
    ',{wb:2.49,radius:.334,front:.484,height:.528,inertia:1.47,drive:0,nose:2.215,tail:2.208,redline:5400,gears:[40,70,105,142,182],corner:8.9,aero:60e-6,delivery:.3,spring:.85,brakes:.56,lock:.524,boost:.95}';

  var TK_NEW =
    ',{front:4650,rear:4070,skin:.148,link:237,duct:1,area:.082,soft:433,hot:698,loss:.49}' +
    ',{front:5090,rear:4550,skin:.167,link:316,duct:1.26,area:.091,soft:527,hot:799,loss:.43}' +
    ',{front:3220,rear:2900,skin:.132,link:172,duct:.81,area:.061,soft:395,hot:623,loss:.533}';

  /* ---- key steering strength: when you HOLD a steering key the car keeps turning (the road-following help no
          longer pulls it straight against you). The help itself is unchanged when no key is pressed.
          Press K in the game to change: Normal (original) / More / Max. ---- */
  var SK_NAMES = ['Normal', 'More', 'Max'];
  var SK_K = [0, .8, 1];        /* how much the 'pull back to the road' is switched off while a key is held */
  var SK_CAP = [0, .15, .35];   /* extra turning allowed while a key is held (more than the normal grip-based limit) */
  var skLevel = 1;
  try { var sv = parseInt(localStorage.getItem('strada-key-steer'), 10); if (sv >= 0 && sv <= 2) skLevel = sv; } catch (e) { /* ignore */ }
  window.__SK = {
    get level() { return skLevel; },
    names: SK_NAMES,
    k: function () { return SK_K[skLevel]; },
    cap: function () { return SK_CAP[skLevel]; },
    set: function (n) { skLevel = Math.max(0, Math.min(2, n | 0)); try { localStorage.setItem('strada-key-steer', String(skLevel)); } catch (e) { /* ignore */ } }
  };
  var skToast = null, skTimer = 0;
  function showToast(text) {
    if (!document.body) return;
    if (!skToast) {
      skToast = document.createElement('div');
      skToast.style.cssText = 'position:fixed;left:50%;top:14%;transform:translateX(-50%);z-index:99999;pointer-events:none;' +
        'padding:10px 20px;border-radius:999px;background:rgba(19,24,24,.88);color:#f4f1e8;font:600 15px/1.2 system-ui,Segoe UI,sans-serif;' +
        'letter-spacing:.02em;box-shadow:0 4px 18px rgba(0,0,0,.4);transition:opacity .35s;opacity:0';
      document.body.appendChild(skToast);
    }
    skToast.textContent = text; skToast.style.opacity = '1';
    clearTimeout(skTimer); skTimer = setTimeout(function () { skToast.style.opacity = '0'; }, 2200);
  }
  addEventListener('keydown', function (e) {
    if (e.code !== 'KeyK' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    var t = e.target; if (t && t.closest && t.closest('input,textarea,select,[contenteditable]')) return;
    window.__SK.set((skLevel + 1) % 3); showToast('Key steering: ' + SK_NAMES[skLevel] + '   (K = change)');
  });

  var PATCHES = [
    ['cars list', 'edge:.955,tint:3}]', 'edge:.955,tint:3}' + EI_NEW + ']'],
    ['physics tables', 'boost:.941}];function B7(', 'boost:.941}' + I1_NEW + '];function B7('],
    ['shift times', '[.151,.092,.243][i.carId]', '[.151,.092,.243,.151,.092,.243][i.carId]'],
    ['brake heat', 'loss:.533}];function U7(', 'loss:.533}' + TK_NEW + '];function U7('],
    ['tyre skim', 'Lk=[33,30.5,34]', 'Lk=[33,30.5,34,33,30.5,34]'],
    ['suspension', '[.823,-1.177,1.313]].map(([i,t,e])=>({x:Math.fround(i)+.034',
      '[.823,-1.177,1.313],[.842,-1.202,1.338],[.885,-1.317,1.453],[.823,-1.177,1.313]].map(([i,t,e])=>({x:Math.fround(i)+.034'],
    ['race numbers', 'sw=["24","68","82"]', 'sw=["24","68","82","31","47","90"]'],
    ['engine sound', 'this.cars[t]||this.cars[0]', 'this.cars[t]||this.cars[t%3]||this.cars[0]'],
    ['default car', 'car:ei.length-1', 'car:2'],
    ['crash boxes', 't===0?.178:t===1?.137:.091', '[.178,.137,.091][t%3]'],
    ['load traffic body', 'this.data[t]||await this.model(t),H8(this.data[t])',
      'this.data[t]||(t>2&&this.trafficData&&this.trafficData[t]?this.data[t]=this.trafficData[t]:await this.model(t)),H8(this.data[t])'],
    ['expose game', '(An||Nc.has("diagnostics"))&&(Object.assign(window,{game:e,', '(!0)&&(Object.assign(window,{__cars:ei,__paints:Wn,game:e,'],
    /* online race: other players become race rivals that are driven by the network */
    ['online rival driver', 'const s=this.driver=sR[e],r=zh[e];this.name=r.name,this.grid=e+1,',
      'const STRADA_R=window.__mp&&window.__mp.active&&window.__mp.phase==="countdown"?window.__mp.drivers:zh,s=this.driver=sR[e%5],r=STRADA_R[e];this.name=r.name,this.net=!!r.net,this.slotId=r.slot,this.grid=(r.slot==null?e:r.slot)+1,'],
    ['online grid slot', 'this.side=e%2?1:-1,this.l=this.targetLane=this.lane=this.side*1.67,this.d=this.before=(2-(e>>1))*17.5,',
      'this.side=(r.slot==null?e:r.slot)%2?1:-1,this.l=this.targetLane=this.lane=this.side*1.67,this.d=this.before=r.slot==null?(2-(e>>1))*17.5:(3-(r.slot>>1))*14,'],
    ['online race setup', 'i.traffic=[],i.l=1.67;for(let s=0;s<zh.length;s++){',
      'i.traffic=[],i.l=1.67,window.__mp&&window.__mp.active&&window.__mp.phase==="countdown"&&(i.l=window.__mp.lane,i.d=window.__mp.d);for(let s=0;s<(window.__mp&&window.__mp.active&&window.__mp.phase==="countdown"?window.__mp.drivers:zh).length;s++){'],
    ['online player name', 'const n=u6("You",6,i.carId,null,i.d,null);',
      'const n=u6(window.__mp&&window.__mp.active&&window.__mp.phase==="countdown"?window.__mp.name:"You",window.__mp&&window.__mp.active&&window.__mp.phase==="countdown"?window.__mp.slot+1:6,i.carId,null,i.d,null);'],
    ['online rival step', 'function hR(i,t){i.delay=ci(0,i.delay-t);',
      'function hR(i,t){if(i.net){window.__mpStep&&window.__mpStep(i,t);return}i.delay=ci(0,i.delay-t);'],
    ['online rival hits', '!o.finished&&ii(r.d-o.d)<5.5&&Ph(o,r,!1)}Lh(r,!1,i.rails),V7(r,t)',
      '!o.finished&&!o.net&&!r.net&&ii(r.d-o.d)<5.5&&Ph(o,r,!1)}r.net||Lh(r,!1,i.rails),V7(r,t)'],
    ['online rival plan', 's.player||s.finishTime!=null||(np(i,s.car),lR(i,s.car))',
      's.player||s.finishTime!=null||s.car.net||(np(i,s.car),lR(i,s.car))'],
    ['online start gate', '!this.started&&(t.throttle>.01||this.vel>.21)&&(this.started=!0,this.event("start"))',
      '(window.__mpHook&&window.__mpHook(this,t)),!this.started&&(t.throttle>.01||this.vel>.21)&&(this.started=!0,this.event("start"))'],
    ['private drive off', 'this.online=!e&&/^https?:$/.test(location.protocol)', 'this.online=!1'],
    /* the low-poly bodies lack some paint uniforms that the player car needs every frame */
    ['low-poly car params', 't.lite||(a.surfaceTag={value:.04},a.coatState=',
      't.lite&&(a.surfaceTag={value:.04},a.coatState={value:new Ut(.85,.044,.044,.174)},a.sillState={value:new B(.018,.018,0)}),t.lite||(a.surfaceTag={value:.04},a.coatState='],
    /* key steering strength (see window.__SK above): weaker "pull back to the road" while a steering key is held */
    ['key steering', 'St=et?0:Ft-gt*Mt,',
      'St=et?0:Ft-gt*Mt*(1-(r||!window.__SK?0:window.__SK.k())*Math.min(1,Math.abs(i.angle))),'],
    ['key steering limit', 'tt*(o?1.06:1.2)/oi(3,v)',
      'tt*(o?1.06:1.2)*(1+(r||!window.__SK?0:window.__SK.cap())*Math.min(1,Math.abs(i.angle)))/oi(3,v)']
  ];

  function apply(src) {
    var failed = [];
    for (var i = 0; i < PATCHES.length; i++) {
      var p = PATCHES[i], from = p[1], at = src.indexOf(from);
      if (at < 0 || src.indexOf(from, at + 1) >= 0) { failed.push(p[0]); continue; }
      src = src.slice(0, at) + p[2] + src.slice(at + from.length);
    }
    return { src: src, failed: failed };
  }

  async function boot() {
    var url = BUNDLE;
    try {
      var text = await (await fetch(BUNDLE)).text();
      var out = apply(text);
      if (out.failed.length) console.warn('[strada-mod] patches did not match, starting the original game:', out.failed.join(', '));
      else url = URL.createObjectURL(new Blob([out.src], { type: 'text/javascript' }));
    } catch (e) { console.warn('[strada-mod] could not patch, starting the original game', e); }
    if (document.readyState === 'loading')
      await new Promise(function (r) { document.addEventListener('DOMContentLoaded', r, { once: true }); });
    await import(url);
  }

  window.StradaMod = { apply: apply, patches: PATCHES, boot: boot };
  if (!window.__STRADA_TEST) boot();
})();
