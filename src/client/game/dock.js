/**
 * Race dock: three round buttons in the bottom-right corner, replacing the old key-hint block and the camera panel.
 *   (gear) options overlay (and EXIT TO MENU)
 *   (cam) a vertical menu of round camera buttons: modes and preset viewpoints, plus the cockpit TVs
 *   (spk) sound on / off
 * The corner arrow, big arrow and billboards switches live in the instructions overlay, not in the dock.
 */

import { hideReveal, revealButtons } from './revealer.js';
import { faGear, faMusic } from '@fortawesome/free-solid-svg-icons';

const ICON = {
  gear: `<svg viewBox="0 0 ${faGear.icon[0]} ${faGear.icon[1]}" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="${faGear.icon[4]}"/></svg>`,
  music: `<svg viewBox="0 0 ${faMusic.icon[0]} ${faMusic.icon[1]}" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="${faMusic.icon[4]}"/></svg>`,
  musicOff: `<svg viewBox="0 0 ${faMusic.icon[0]} ${faMusic.icon[1]}" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="${faMusic.icon[4]}"/><path d="M48 48L464 464" stroke="currentColor" stroke-width="56" stroke-linecap="round"/></svg>`,
  help: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M9.2 9.4a2.8 2.8 0 1 1 3.9 2.6c-.8.4-1.1.9-1.1 1.7v.6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="17.6" r="1.3" fill="currentColor"/></svg>',
  cam: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>',
  on: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M4 10h4l5-4v12l-5-4H4z" fill="currentColor"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  off: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M4 10h4l5-4v12l-5-4H4z" fill="currentColor"/><path d="M16.5 9.5l5 5M21.5 9.5l-5 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  close: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  sign: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="3" y="4" width="18" height="10" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 14v6M16 14v6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  signOff: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="3" y="4" width="18" height="10" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 14v6M16 14v6M3 3l18 18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
};

const STYLE = `
#dock { position: fixed; right: 12px; bottom: 12px; z-index: 22; /* above the quali menu and results card, so "?" works there */ display: none; gap: 10px; align-items: flex-end; font-family: monospace; }
#dock .rb { width: 48px; height: 48px; border-radius: 50%; display: grid; place-items: center; cursor: pointer; padding: 0;
  color: #e8e2f5; background: rgba(12,14,24,0.72); border: 1px solid rgba(190,140,255,0.45);
  backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); box-shadow: 0 4px 16px rgba(0,0,0,0.35); transition: background .15s, border-color .15s, transform .1s; }
#dock .rb:hover { border-color: #b48cff; }
#dock .rb:active { transform: scale(0.94); }
#dock .rb.on { background: rgba(92,46,160,0.75); border-color: #b48cff; }
#dock .rb.muted { color: #ff8b82; border-color: rgba(255,139,130,0.6); }
#dock .soundcol { display: flex; flex-direction: column; align-items: center; gap: 10px; }
#dock .camwrap { position: relative; }
#dock .cammenu { position: absolute; right: 2px; bottom: 58px; display: none; flex-direction: column-reverse; flex-wrap: wrap-reverse; align-content: flex-end;
  gap: 8px; max-height: calc(100vh - 90px); }
#dock .cammenu.open { display: flex; }
#dock .item { display: flex; align-items: center; justify-content: flex-end; gap: 8px; }
#dock .item .lab { font: 700 11px monospace; letter-spacing: .06em; padding: 5px 8px; border-radius: 6px; white-space: nowrap;
  color: #e8e2f5; background: rgba(12,14,24,0.82); border: 1px solid rgba(255,255,255,0.1); pointer-events: none; }
#dock .item .rb { width: 42px; height: 42px; font: 700 11px monospace; letter-spacing: .02em; }
#dock .sep { height: 1px; width: 42px; align-self: flex-end; background: rgba(255,255,255,0.14); margin: 2px 0; }
/* Title screen: only the "?" button shows. It sits above the title card (z 12). */
#dock.help-only { z-index: 13; }
#dock.help-only > :not(#help-btn) { display: none !important; }
:is(#help-pop, #help-ctx) { position: fixed; inset: 0; z-index: 30; display: none; align-items: center; justify-content: center; background: rgba(5,6,10,0.6); font-family: monospace; }
:is(#help-pop, #help-ctx) .box { width: min(440px, 92vw); max-height: 86vh; overflow: auto; padding: 20px; border-radius: 14px; box-sizing: border-box;
  background: rgba(12,14,24,0.94); border: 1px solid rgba(255,255,255,0.08); color: #e8e2f5; }
:is(#help-pop, #help-ctx) .head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
:is(#help-pop, #help-ctx) h2 { margin: 0; font: 700 16px Georgia, serif; letter-spacing: .12em; }
:is(#help-pop, #help-ctx) .x { width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; cursor: pointer; color: #e8e2f5; background: rgba(20,22,34,0.85); border: 1px solid rgba(255,255,255,0.14); }
:is(#help-pop, #help-ctx) h3 { margin: 14px 0 6px; font: 700 10px monospace; letter-spacing: .22em; color: #8f86a8; }
:is(#help-pop, #help-ctx) .row { display: grid; grid-template-columns: 120px 1fr; gap: 8px; font-size: 12px; line-height: 1.5; padding: 3px 0; border-bottom: 1px solid rgba(255,255,255,0.05); }
:is(#help-pop, #help-ctx) .row b { color: #f1eaff; }
:is(#help-pop, #help-ctx) kbd { font: 700 11px monospace; padding: 1px 6px; border-radius: 4px; border: 1px solid rgba(255,255,255,0.22); background: rgba(255,255,255,0.06); }
:is(#help-pop, #help-ctx) .acts { display: flex; gap: 8px; margin-top: 16px; position: sticky; bottom: -20px; padding: 10px 0 2px; background: rgba(12,14,24,0.96); }
:is(#help-pop, #help-ctx) .acts button { flex: 1; font: 700 12px monospace; letter-spacing: .08em; padding: 11px; border-radius: 8px; cursor: pointer; color: #e8e2f5;
  background: rgba(20,22,34,0.85); border: 1px solid rgba(255,255,255,0.14); }
:is(#help-pop, #help-ctx) .tgls { display: flex; gap: 6px; margin: 4px 0 2px; }
:is(#help-pop, #help-ctx) .tgl { flex: 1; font: 700 10px monospace; letter-spacing: .04em; padding: 9px 6px; border-radius: 999px; cursor: pointer; white-space: nowrap;
  color: #c9bfe0; background: rgba(20,22,34,0.85); border: 1px solid rgba(255,255,255,0.14); }
:is(#help-pop, #help-ctx) .tgl.on { color: #fff; background: rgba(92,46,160,0.75); border-color: #b48cff; }
:is(#help-pop, #help-ctx) .tgl:hover { border-color: #b48cff; }
:is(#help-pop, #help-ctx) .acts .primary { background: linear-gradient(180deg,#5c2ea0,#3d1d6e); border-color: #b48cff; color: #fff; }
:is(#help-pop, #help-ctx) .gcar { display: grid; grid-template-columns: 40px 1fr 40px; align-items: center; gap: 8px; margin-top: 4px; padding: 8px; border-radius: 10px; box-sizing: border-box;
  background: rgba(12,14,24,0.94); border: 1px solid rgba(255,255,255,0.08); touch-action: pan-y; }
:is(#help-pop, #help-ctx) .gcar .arr { height: 44px; padding: 0; font-size: 13px; border-radius: 8px; cursor: pointer; color: #e8e2f5; background: rgba(20,22,34,0.85); border: 1px solid rgba(190,140,255,0.45); }
:is(#help-pop, #help-ctx) .gcar .arr:hover { border-color: #b48cff; }
:is(#help-pop, #help-ctx) .gcar .gpic { background: #ffffff; border-radius: 8px; padding: 4px; cursor: pointer; }
:is(#help-pop, #help-ctx) .gcar .gpic canvas { width: 100%; height: auto; display: block; border-radius: 6px; background: #ffffff; }
:is(#help-pop, #help-ctx) .gcar .gname { font: 700 13px monospace; letter-spacing: .12em; text-align: center; color: #f1eaff; margin-bottom: 6px; }
:is(#help-pop, #help-ctx) .gcar .ghint { font: 700 10px monospace; letter-spacing: .08em; text-align: center; color: #a79cc4; min-height: 13px; margin-top: 6px; }
:is(#help-pop, #help-ctx) .gcar .ghint.locked { color: #f0b86a; }
:is(#help-pop, #help-ctx) .gcar .glock { font: 700 10px monospace; letter-spacing: .04em; text-align: center; color: #f0b86a; margin-top: 2px; }
:is(#help-pop, #help-ctx) .gcar.locked .gname { color: #a79cc4; }
/* Short screens (a phone on its side): the camera menu becomes a grid of columns, filled top to bottom. */
@media (max-height: 560px) {
  #dock .cammenu.open { display: grid; grid-auto-flow: column; grid-template-rows: repeat(5, auto); gap: 6px 14px; max-height: none; }
  #dock .sep { display: none; }
  :is(#help-pop, #help-ctx) .box { padding: 14px 16px; }
  :is(#help-pop, #help-ctx) h3 { margin: 8px 0 4px; }
  :is(#help-pop, #help-ctx) .row { font-size: 11px; line-height: 1.35; }
}
@media (max-width: 760px), (max-height: 500px) {
  #dock { right: 10px; bottom: 10px; gap: 8px; }
  #dock .rb { width: 44px; height: 44px; }
  #dock .item .rb { width: 40px; height: 40px; }
  #dock .soundcol { gap: 8px; }
  #dock .cammenu { bottom: 52px; gap: 6px; }
}
`;

function rb(html, title) {
  const b = document.createElement('button');
  b.className = 'rb';
  b.type = 'button';
  b.tabIndex = -1; // Space is the throttle: never press a focused button with it
  b.title = title;
  b.setAttribute('aria-label', title);
  b.innerHTML = html;
  return b;
}

/**
 * One block of the "?" overlay: a heading and rows of [label, text].
 * @typedef {{ heading: string, rows: [string, string][] }} HelpSection
 * @typedef {{ title: string, sections: HelpSection[] }} HelpText
 */

/**
 * @param {{
 *   getHelpText: () => HelpText,   // the "?" text for the part of the screen shown now
 *   items: { id: string, short: string, label: string, act: () => void, isOn: () => boolean, sep?: boolean }[],
 *   toggleSound: () => void, isMuted: () => boolean, exit: () => void,
 *   toggleMusic: () => void, isRaceMusicMuted: () => boolean,
 *   onCornerArrow: () => void, cornerArrowOn: () => boolean,
 *   onBigArrow: () => void, bigArrowOn: () => boolean,
 *   onBillboards: () => void, billboardsOn: () => boolean,
 *   garage: {
 *     cars: () => { key: string, name: string, open: boolean, days: number }[],
 *     current: () => string,   // the car the next race uses (pending pick, or the car on the track)
 *     pick: (key: string) => void, // called for every car when picked; a locked car only shows the lock toast
 *     still: (key: string) => HTMLCanvasElement, // a still picture of the car
 *   },
 * }} o
 */
export function mountDock(o) {
  if (!document.getElementById('dock-style')) {
    const st = document.createElement('style');
    st.id = 'dock-style';
    st.textContent = STYLE;
    document.head.appendChild(st);
  }
  const dock = document.createElement('div');
  dock.id = 'dock';
  const info = rb(ICON.gear, 'Options');
  info.dataset.dock = 'info';
  const helpBtn = rb(ICON.help, 'Help for this screen');
  helpBtn.id = 'help-btn';
  helpBtn.dataset.dock = 'help';
  const camWrap = document.createElement('div');
  camWrap.className = 'camwrap';
  const cam = rb(ICON.cam, 'Cameras');
  cam.dataset.dock = 'cam';
  const menu = document.createElement('div');
  menu.className = 'cammenu';
  camWrap.append(menu, cam);
  const sound = rb(ICON.on, 'Sound on / off');
  sound.dataset.dock = 'sound';
  const music = rb(ICON.music, 'Race music on / off');
  music.dataset.dock = 'music';
  const soundCol = document.createElement('div');
  soundCol.className = 'soundcol';
  soundCol.append(music, sound);
  dock.append(info, helpBtn, camWrap, soundCol);
  document.body.appendChild(dock);

  // Camera menu: one round button per entry, with its name beside it. column-reverse keeps the first entry nearest the
  // camera button; wrap-reverse adds a second column when a short screen (a phone on its side) runs out of height.
  const entries = o.items.map((it) => {
    if (it.sep) {
      const s = document.createElement('div');
      s.className = 'sep';
      menu.appendChild(s);
      return null;
    }
    const row = document.createElement('div');
    row.className = 'item';
    const lab = document.createElement('span');
    lab.className = 'lab';
    lab.textContent = it.label;
    const b = rb(`<span>${it.short}</span>`, it.label);
    b.dataset.cam = it.id;
    b.addEventListener('click', () => {
      it.act();
      refresh();
      if (!it.keepOpen) setMenu(false);
    });
    row.append(lab, b);
    menu.appendChild(row);
    return { it, b };
  }).filter(Boolean);

  const setMenu = (open) => {
    menu.classList.toggle('open', open);
    cam.classList.toggle('on', open);
  };
  cam.addEventListener('click', () => setMenu(!menu.classList.contains('open')));
  // A tap anywhere else closes the menu (the tap still drives the car).
  window.addEventListener('pointerdown', (e) => {
    if (menu.classList.contains('open') && !camWrap.contains(e.target)) setMenu(false);
  }, true);

  sound.addEventListener('click', () => {
    o.toggleSound();
    refresh();
  });
  music.addEventListener('click', () => {
    o.toggleMusic();
    refresh();
  });

  // Instructions overlay.
  const pop = document.createElement('div');
  pop.id = 'help-pop';
  pop.innerHTML = `<div class="box" role="dialog" aria-label="Instructions">
    <div class="head"><h2>HOW TO RACE</h2><button class="x" type="button" aria-label="Close">${ICON.close}</button></div>
    <h3>GARAGE</h3>
    <div class="gcar">
      <button type="button" class="arr" data-g="prev" aria-label="Previous car" tabindex="-1">&#9664;</button>
      <div><div class="gname"></div><div class="gpic"></div><div class="ghint"></div><div class="glock"></div></div>
      <button type="button" class="arr" data-g="next" aria-label="Next car" tabindex="-1">&#9654;</button>
    </div>
    <div class="tgls">
      <button type="button" class="tgl" data-tgl="corner">Corner arrow <span></span></button>
      <button type="button" class="tgl" data-tgl="big">Big arrow <span></span></button>
      <button type="button" class="tgl" data-tgl="bill">Billboards <span></span></button>
    </div>
    <h3>DRIVE</h3>
    <div class="row"><b>Throttle</b><span>Slide a finger or the mouse up and down anywhere: low is slow, high is fast. Keys: hold <kbd>Space</kbd> or <kbd>&uarr;</kbd>. Gamepad: <kbd>RT</kbd>.</span></div>
    <div class="row"><b>Change lane</b><span>Press <kbd>X</kbd>, or tap the lane button on a phone.</span></div>
    <div class="row"><b>Grip</b><span>The bar on the screen edge shows your throttle. Amber and red mean the next bend will throw you off the slot: ease off.</span></div>
    <div class="row"><b>De-slotted</b><span>The car tumbles for 0.6 s, then it is put back on the slot.</span></div>
    <h3>CAMERAS</h3>
    <div class="row"><b>Camera button</b><span>OVERVIEW (whole track), TV (trackside cameras), CHASE (behind your car), FREE, and preset views. <kbd>C</kbd> cycles the modes.</span></div>
    <div class="row"><b>Free camera</b><span>Two fingers, or right-drag, rotate. Pinch or the wheel zooms. Middle-drag or <kbd>Shift</kbd>-drag pans.</span></div>
    <h3>MORE</h3>
    <div class="row"><b>Find your car</b><span>A yellow arrow points at your car at the start. Press <kbd>I</kbd>, or turn on the big arrow above, to show it again.</span></div>
    <div class="row"><b>Sound</b><span>The speaker button, or <kbd>M</kbd>. <kbd>N</kbd> switches day and night on the title screen.</span></div>
    <div class="row"><b>Menu</b><span>EXIT TO MENU below, or <kbd>Esc</kbd>.</span></div>
    <div class="acts"><button type="button" class="exit">EXIT TO MENU</button><button type="button" class="primary resume">RESUME</button></div>
  </div>`;
  document.body.appendChild(pop);
  const showHelp = (on) => (pop.style.display = on ? 'flex' : 'none');
  info.addEventListener('click', () => {
    browse = null;
    refresh();
    showHelp(true);
  });
  // Garage row. The arrows step through every car, locked ones too. Swiping steps the same way; a swipe or a tap on the
  // preview picks the car shown and closes the overlay. A locked car is never picked: garage.pick shows the lock toast.
  // `browse` is the car the row shows; null means the car the next race uses.
  const gar = {
    row: pop.querySelector('.gcar'),
    pic: pop.querySelector('.gpic'),
    picKey: null,
    name: pop.querySelector('.gname'),
    hint: pop.querySelector('.ghint'),
    lock: pop.querySelector('.glock'),
  };
  let browse = null;
  const garageShown = () => browse ?? o.garage.current();
  const shownCar = () => o.garage.cars().find((c) => c.key === garageShown()) ?? o.garage.cars()[0];
  const stepCar = (d) => {
    const cars = o.garage.cars();
    const i = cars.findIndex((c) => c.key === garageShown());
    browse = cars[(i + d + cars.length) % cars.length].key;
    refresh();
  };
  const pickCar = (key) => {
    const car = o.garage.cars().find((c) => c.key === key);
    o.garage.pick(key); // a locked car only shows the lock toast here
    if (car?.open) {
      browse = null;
      showHelp(false);
    }
  };
  pop.querySelector('[data-g=prev]').addEventListener('click', () => stepCar(-1));
  pop.querySelector('[data-g=next]').addEventListener('click', () => stepCar(1));
  gar.pic.addEventListener('click', () => pickCar(shownCar().key));

  // Swipe on the row, copied from the title menu's swipeable(): at least 40 px and more than 1.5 times the vertical move.
  // A swipe also steps to the car it lands on, and picks that car when it is open.
  let swipeStart = null;
  let suppressClickUntil = 0;
  gar.row.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    swipeStart = { id: e.pointerId, x: e.clientX, y: e.clientY };
  });
  gar.row.addEventListener('pointerup', (e) => {
    if (!swipeStart || e.pointerId !== swipeStart.id) return;
    const dx = e.clientX - swipeStart.x;
    const dy = e.clientY - swipeStart.y;
    swipeStart = null;
    if (Math.abs(dx) < 40 || Math.abs(dx) <= 1.5 * Math.abs(dy)) return;
    suppressClickUntil = performance.now() + 400;
    stepCar(dx < 0 ? 1 : -1);
    const car = shownCar();
    if (car.open) pickCar(car.key);
    else refresh();
  });
  gar.row.addEventListener('pointercancel', () => (swipeStart = null));
  // The swipe's own click must not also act on the arrow or the preview under the finger.
  gar.row.addEventListener(
    'click',
    (e) => {
      if (performance.now() >= suppressClickUntil) return;
      suppressClickUntil = 0;
      e.stopPropagation();
      e.preventDefault();
    },
    true,
  );
  // Toggles: each calls its callback, then refreshes the overlay so the ON / OFF text shows the new state.
  const tgl = { corner: pop.querySelector('[data-tgl=corner]'), big: pop.querySelector('[data-tgl=big]'), bill: pop.querySelector('[data-tgl=bill]') };
  tgl.corner.addEventListener('click', () => {
    o.onCornerArrow();
    refresh();
  });
  tgl.big.addEventListener('click', () => {
    o.onBigArrow();
    refresh();
  });
  tgl.bill.addEventListener('click', () => {
    o.onBillboards();
    refresh();
  });
  pop.querySelector('.x').addEventListener('click', () => showHelp(false));
  pop.querySelector('.resume').addEventListener('click', () => showHelp(false));
  pop.querySelector('.exit').addEventListener('click', () => {
    showHelp(false);
    o.exit();
  });
  pop.addEventListener('click', (e) => {
    if (e.target === pop) showHelp(false);
  });

  // "?" overlay: the text comes from o.getHelpText(), read on each open, so it matches the screen shown now.
  const ctx = document.createElement('div');
  ctx.id = 'help-ctx';
  ctx.innerHTML = `<div class="box" role="dialog" aria-label="Help">
    <div class="head"><h2></h2><button class="x" type="button" aria-label="Close">${ICON.close}</button></div>
    <div class="body"></div>
    <div class="acts"><button type="button" class="primary close-ctx">CLOSE</button></div>
  </div>`;
  document.body.appendChild(ctx);
  const showCtx = (on) => (ctx.style.display = on ? 'flex' : 'none');
  const renderCtx = (text) => {
    ctx.querySelector('h2').textContent = text.title;
    ctx.querySelector('.body').replaceChildren(
      ...text.sections.map((sec) => {
        const block = document.createElement('div');
        const h = document.createElement('h3');
        h.textContent = sec.heading;
        block.append(h);
        for (const [label, body] of sec.rows) {
          const row = document.createElement('div');
          row.className = 'row';
          const b = document.createElement('b');
          b.textContent = label;
          const s = document.createElement('span');
          s.textContent = body;
          row.append(b, s);
          block.append(row);
        }
        return block;
      }),
    );
  };
  // "?" labels the buttons on screen (revealer.js). The text panel is only the fallback when none is visible.
  helpBtn.addEventListener('click', () => {
    if (revealButtons()) return;
    renderCtx(o.getHelpText());
    showCtx(true);
  });
  ctx.querySelector('.x').addEventListener('click', () => showCtx(false));
  ctx.querySelector('.close-ctx').addEventListener('click', () => showCtx(false));
  ctx.addEventListener('click', (e) => {
    if (e.target === ctx) showCtx(false);
  });

  function refresh() {
    for (const { it, b } of entries) b.classList.toggle('on', !!it.isOn());
    const muted = o.isMuted();
    sound.innerHTML = muted ? ICON.off : ICON.on;
    sound.classList.toggle('muted', muted);
    sound.title = muted ? 'Sound off (tap to turn on)' : 'Sound on (tap to mute)';
    const raceMusicMuted = o.isRaceMusicMuted();
    music.innerHTML = raceMusicMuted ? ICON.musicOff : ICON.music;
    music.classList.toggle('muted', raceMusicMuted);
    music.title = raceMusicMuted ? 'Race music off (tap to turn on)' : 'Race music on (tap to mute)';
    music.setAttribute('aria-label', music.title);
    const setTgl = (b, on) => {
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.querySelector('span').textContent = on ? 'ON' : 'OFF';
    };
    setTgl(tgl.corner, o.cornerArrowOn());
    setTgl(tgl.big, o.bigArrowOn());
    setTgl(tgl.bill, o.billboardsOn());
    const shown = shownCar();
    if (gar.picKey !== shown.key) {
      gar.pic.replaceChildren(o.garage.still(shown.key));
      gar.picKey = shown.key;
    }
    gar.name.textContent = shown.name;
    gar.hint.textContent = shown.open ? 'click to choose' : 'locked';
    gar.hint.classList.toggle('locked', !shown.open);
    gar.lock.textContent = shown.open ? '' : `unlocks after ${shown.days} race days`;
    gar.row.classList.toggle('locked', !shown.open);
  }
  refresh();

  return {
    el: dock,
    show(on, helpOnly = false) {
      dock.style.display = on ? 'flex' : 'none';
      // helpOnly (title screen): the dock shows just the "?" button.
      dock.classList.toggle('help-only', on && helpOnly);
      if (!on) {
        setMenu(false);
        showHelp(false);
        showCtx(false);
        hideReveal();
      }
    },
    refresh,
    /** Esc first closes an open overlay or menu; returns true if it did. */
    closeOverlays() {
      const revealWas = hideReveal();
      const open = revealWas || pop.style.display === 'flex' || ctx.style.display === 'flex' || menu.classList.contains('open');
      showHelp(false);
      showCtx(false);
      setMenu(false);
      return open;
    },
    get helpOpen() {
      return pop.style.display === 'flex';
    },
  };
}
