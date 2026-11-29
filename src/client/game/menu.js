/**
 * Menus: title screen, garage, circuit chooser (with daily unlocks), leaderboard, results.
 */

const SPEAKER_ON = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M4 10h4l5-4v12l-5-4H4z" fill="currentColor"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
const SPEAKER_OFF = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M4 10h4l5-4v12l-5-4H4z" fill="currentColor"/><path d="M16.5 9.5l5 5M21.5 9.5l-5 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

const BTN_STYLE = {
  font: '700 13px monospace',
  padding: '8px 10px',
  borderRadius: '6px',
  border: '1px solid #2a3344',
  background: '#10151d',
  color: '#e8edf3',
  cursor: 'pointer',
};

function styleBtn(b, on) {
  Object.assign(b.style, BTN_STYLE);
  b.tabIndex = -1; // keeps Space (throttle) from activating a focused button
  if (on) {
    b.style.borderColor = '#58d68d';
    b.style.background = '#16351f';
  }
  return b;
}

/**
 * Results modal shown when a race finishes (desktop only; XR shows the result on the HUD).
 * @param {{ again: () => void, exit: () => void }} actions
 */
export function mountResults(actions) {
  const wrap = document.createElement('div');
  wrap.id = 'results';
  Object.assign(wrap.style, {
    position: 'fixed',
    inset: '0',
    display: 'none',
    alignItems: 'center',
    justifyContent: 'center',
    background: 'rgba(5, 7, 10, 0.6)',
    zIndex: '20',
  });
  const card = document.createElement('div');
  Object.assign(card.style, {
    width: 'min(360px, 92vw)',
    boxSizing: 'border-box',
    maxHeight: '92vh',
    overflowY: 'auto',
    padding: '22px',
    borderRadius: '10px',
    background: '#10151d',
    border: '1px solid #2a3344',
    color: '#e8edf3',
    font: '600 15px monospace',
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
  });
  const title = document.createElement('div');
  title.style.font = '700 22px monospace';
  const table = document.createElement('div');
  Object.assign(table.style, { display: 'flex', flexDirection: 'column', gap: '4px', color: '#c9d1dc' });
  const note = document.createElement('div'); // leaderboard and unlock news, filled in when the server answers
  Object.assign(note.style, { display: 'none', flexDirection: 'column', gap: '4px', padding: '8px 10px', borderRadius: '8px',
    background: 'rgba(92,46,160,0.25)', border: '1px solid rgba(180,140,255,0.35)', color: '#efe6ff', font: '600 13px monospace' });
  const buttons = document.createElement('div');
  Object.assign(buttons.style, { display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '6px' });
  const option = (label, fn) => {
    const b = styleBtn(document.createElement('button'), false);
    b.textContent = label;
    b.style.textAlign = 'center';
    b.addEventListener('click', () => {
      if (b.disabled) return;
      wrap.style.display = 'none';
      fn();
    });
    return b;
  };
  const againBtn = option('RACE AGAIN', actions.again);
  buttons.append(againBtn, option('EXIT TO MENU', actions.exit));
  card.append(title, table, note, buttons);
  wrap.appendChild(card);
  document.body.appendChild(wrap);

  const fmt = (t) => (t == null ? '--' : `${Math.floor(t / 60)}:${(t % 60).toFixed(3).padStart(6, '0')}`);
  return {
    /** Lines under the times (leaderboard rank, a new circuit). An empty list hides the box. */
    setNote(lines) {
      note.replaceChildren(
        ...lines.map((text) => {
          const line = document.createElement('div');
          line.textContent = text;
          return line;
        }),
      );
      note.style.display = lines.length ? 'flex' : 'none';
    },
    show(r, circuit, lines = []) {
      this.setNote(lines);
      const won = r.winner === 'player';
      title.textContent = r.mode === 'TT' ? 'TIME TRIAL COMPLETE' : won ? 'YOU WIN' : `${r.rivalName} WINS`;
      title.style.color = won || r.mode === 'TT' ? '#58d68d' : '#ff8b82';
      const rows = [
        ['Circuit', circuit],
        ['Laps', String(r.laps)],
        ['Winner', r.mode === 'TT' ? 'YOU' : won ? 'YOU' : r.rivalName],
        ['Your best lap', fmt(r.playerBest)],
        ...(r.mode === 'VS' ? [[`${r.rivalName} best lap`, fmt(r.rivalBest)]] : []),
        ['Total time', fmt(r.total)],
      ];
      table.replaceChildren(
        ...rows.map(([k, v]) => {
          const line = document.createElement('div');
          line.style.display = 'flex';
          line.style.justifyContent = 'space-between';
          line.innerHTML = `<span></span><b></b>`;
          line.firstChild.textContent = k;
          line.lastChild.textContent = v;
          return line;
        }),
      );
      wrap.style.display = 'flex';
    },
    hide() {
      wrap.style.display = 'none';
    },
  };
}

// ---------------------------------------------------------------- desktop title screen and in-race exit

const STYLE = `
#title { position: fixed; inset: 0; display: flex; align-items: center; justify-content: space-between; padding: 0 4vw; z-index: 12; pointer-events: none;
  font-family: Georgia, 'Times New Roman', serif; color: #e8e2f5; }
#title .card { pointer-events: auto; width: 340px; max-height: 96vh; overflow-y: auto; padding: 16px 16px 12px; border-radius: 16px;
  background: rgba(12,14,24,0.62); backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px); border: 1px solid rgba(255,255,255,0.08);
  box-shadow: 0 0 60px rgba(120,60,255,0.16); display: flex; flex-direction: column; gap: 9px; scrollbar-width: thin; }
#title .brand { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
#title h1 { margin: 0; font-size: 25px; letter-spacing: .12em; white-space: nowrap; color: #f1eaff; text-shadow: 0 0 16px rgba(170,110,255,0.5); }
#title .kicker { font: 600 9px monospace; letter-spacing: .28em; color: #8f86a8; text-transform: uppercase; }
#title button { font: 700 11px monospace; letter-spacing: .03em; padding: 7px 6px; border-radius: 8px; cursor: pointer; min-height: 32px;
  border: 1px solid rgba(255,255,255,0.12); background: rgba(20,22,34,0.8); color: #d8d0ea; transition: background .15s, border-color .15s; }
#title button:hover { border-color: rgba(190,140,255,0.6); }
#title button.on { background: rgba(92,46,160,0.6); border-color: #b48cff; color: #fff; }
#title button:disabled { opacity: .4; cursor: default; }
/* HAUNTED: black with a glowing yellow label and slime drips, spookier than the other chips. */
#title button[data-act=haunted] { position: relative; overflow: visible; background: #050505; border: 1px solid #3a3200; color: #ffd400;
  font-family: Georgia, 'Times New Roman', serif; font-style: italic; letter-spacing: .1em;
  text-shadow: 0 0 6px rgba(255,212,0,0.55), 0 1px 0 #000; box-shadow: inset 0 0 10px rgba(255,212,0,0.08); }
#title button[data-act=haunted]:hover { border-color: #ffd400; }
#title button[data-act=haunted].on { background: #000; border-color: #ffd400; color: #ffe95c;
  box-shadow: 0 0 14px rgba(255,212,0,0.35), inset 0 0 12px rgba(255,212,0,0.18); animation: haunt-flicker 3.2s infinite steps(1); }
#title button[data-act=haunted]::after { content: ''; position: absolute; left: 14%; right: 14%; top: 100%; height: 7px; pointer-events: none;
  background: radial-gradient(circle at 12% 0, #ffd400 0 2px, transparent 2.5px), radial-gradient(circle at 47% 0, #ffd400 0 1.5px, transparent 2px),
  radial-gradient(circle at 80% 0, #ffd400 0 2.5px, transparent 3px); opacity: .7; }
#title button[data-act=haunted]:not(.on)::after { opacity: .25; }
@keyframes haunt-flicker { 0%, 100% { opacity: 1; } 41% { opacity: .55; } 43% { opacity: 1; } 77% { opacity: .75; } 78% { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { #title button[data-act=haunted].on { animation: none; } }
#title .circuit { display: grid; grid-template-columns: 30px 1fr 30px; align-items: center; gap: 6px; }
#title .circuit .arrow { height: 54px; padding: 0; font-size: 13px; }
#title .pv { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 6px; line-height: 1.2; }
#title .pv canvas { width: 88px; height: 88px; border-radius: 8px; background: #0a0d12; display: block; }
#title .pv .name { font: 700 12px monospace; color: #e8e2f5; text-align: center; }
#title .pv .all { font: 600 9px monospace; letter-spacing: .18em; color: #8f86a8; }
#title .sec { display: grid; grid-template-columns: 46px 1fr; align-items: center; gap: 8px; }
#title .lab { font: 700 9px monospace; letter-spacing: .2em; color: #8f86a8; }
#title .seg { display: flex; gap: 0; }
#title .seg button { flex: 1; border-radius: 0; margin-left: -1px; }
#title .seg button:first-child { border-radius: 8px 0 0 8px; margin-left: 0; }
#title .seg button:last-child { border-radius: 0 8px 8px 0; }
#title .seg button small { display: block; font-size: 9px; font-weight: 600; color: #a79cc4; letter-spacing: 0; }
#title .chips { display: flex; gap: 5px; flex-wrap: wrap; }
#title .chips > * { flex: 1 1 auto; }
#title .chips .seg { flex: 0 0 auto; }
#title .chips .seg button { padding: 7px 9px; }
#title .size { display: flex; align-items: center; gap: 4px; }
#title .size button { width: 30px; flex: 0 0 30px; padding: 0; font-size: 14px; }
#title .size span { flex: 1; text-align: center; font: 700 11px monospace; color: #c9bfe0; }
#title .car { text-align: left; padding-left: 10px; }
#title .start { font-size: 14px; padding: 12px; letter-spacing: .14em; background: linear-gradient(180deg,#5c2ea0,#3d1d6e); border-color: #b48cff; color: #fff; }
#title .foot { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
#title .foot button { padding: 5px 9px; min-height: 0; font-size: 10px; color: #8f86a8; }
#title .foot .keys { font: 600 9px monospace; color: #6f6788; letter-spacing: .04em; }
#title .board-slot:empty { display: none; }
/* Leaderboard: on wide screens a card like the main one (#title .card), mirrored on the right. */
#board { flex-direction: column; gap: 9px; font-family: monospace; color: #e8e2f5; }
#board.card { pointer-events: auto; width: 300px; max-height: 96vh; overflow-y: auto; padding: 16px 16px 12px; border-radius: 16px; box-sizing: content-box;
  background: rgba(12,14,24,0.62); backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px); border: 1px solid rgba(255,255,255,0.08);
  box-shadow: 0 0 60px rgba(120,60,255,0.16); scrollbar-width: thin; }
#board .bhead { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
#board h2 { margin: 0; font: 700 20px Georgia, 'Times New Roman', serif; letter-spacing: .12em; color: #f1eaff; text-shadow: 0 0 16px rgba(170,110,255,0.5); white-space: nowrap; }
#board .kicker { font: 600 9px monospace; letter-spacing: .28em; color: #8f86a8; text-transform: uppercase; }
#board .stats { display: flex; gap: 6px; }
#board .stat { flex: 1; padding: 7px 8px; border-radius: 8px; background: rgba(20,22,34,0.8); border: 1px solid rgba(255,255,255,0.1); }
#board .stat b { display: block; font: 700 16px monospace; color: #ffd400; }
#board .stat span { font: 600 9px monospace; letter-spacing: .14em; color: #a79cc4; }
#board .msg { font: 600 11px monospace; color: #c9bfe0; line-height: 1.45; }
#board .tabs { display: flex; }
#board .tabs button { flex: 1; font: 700 11px monospace; letter-spacing: .08em; padding: 7px 6px; min-height: 32px; cursor: pointer;
  border: 1px solid rgba(255,255,255,0.12); background: rgba(20,22,34,0.8); color: #d8d0ea; margin-left: -1px; }
#board .tabs button:first-child { border-radius: 8px 0 0 8px; margin-left: 0; }
#board .tabs button:last-child { border-radius: 0 8px 8px 0; }
#board .tabs button.on { background: rgba(92,46,160,0.6); border-color: #b48cff; color: #fff; }
#board .circ { font: 700 11px monospace; letter-spacing: .1em; color: #b48cff; }
#board .rows { display: flex; flex-direction: column; gap: 3px; }
#board .row { display: grid; grid-template-columns: 26px 1fr auto; gap: 8px; align-items: center; padding: 5px 8px; border-radius: 6px;
  font: 600 12px monospace; background: rgba(20,22,34,0.6); }
#board .row .rk { color: #8f86a8; }
#board .row .nm { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#board .row .tm { color: #58d68d; font-weight: 700; }
#board .row.me { background: rgba(92,46,160,0.55); border: 1px solid #b48cff; }
#board .gap { text-align: center; color: #6f6788; font: 700 10px monospace; line-height: 1; }
#board .empty { font: 600 11px monospace; color: #a79cc4; padding: 12px 10px; border-radius: 8px; text-align: center; border: 1px dashed rgba(255,255,255,0.14); }
/* Phones: inside the main card, no card chrome of its own, and a shorter list. */
#board.docked { gap: 7px; }
#board.docked .bhead { display: none; }
#board.docked .rows { max-height: 22vh; overflow-y: auto; }
#board.docked .stat b { font-size: 14px; }
/* Phones: the title card does not scroll. Best laps open in a popup; SOUND sits top-left, BEST LAPS top-right. */
#board-open { display: none; position: absolute; top: -58px; right: 0; z-index: 2; font: 700 15px monospace; letter-spacing: .08em; padding: 10px 14px;
  min-height: 42px; border-radius: 12px; cursor: pointer; border: 1px solid rgba(190,140,255,0.5); background: rgba(20,22,34,0.9); color: #e8e2f5; }
#board-pop { position: fixed; inset: 0; display: none; align-items: center; justify-content: center; padding: 16px; box-sizing: border-box;
  background: rgba(5,6,10,0.7); z-index: 25; font-family: monospace; }
#board-pop.on { display: flex; }
#board-pop #board.docked { width: min(340px, 92vw); max-height: 80vh; box-sizing: border-box; padding: 16px; border-radius: 16px;
  background: rgba(12,14,24,0.97); border: 1px solid rgba(255,255,255,0.1); gap: 9px; }
#board-pop #board.docked .rows { max-height: 52vh; overflow-y: auto; }
@media (max-width: 760px) {
  #title .card { max-height: none; overflow: visible; position: relative; padding: 12px 12px 20px; }
  #title .foot { position: absolute; top: -58px; right: 150px; left: auto; bottom: auto; padding: 0; z-index: 2; }
  #title .foot .keys { display: none; }
  #title .foot button { padding: 10px 14px; min-height: 42px; font-size: 15px; border-radius: 12px; }
  #title .board-slot { display: none; }
  #board-open { display: block; }
  #title .start { margin-top: 4px; }
}
@media (max-width: 760px) {
  #title { align-items: flex-end; padding: 0; }
  #title .card { width: 100%; box-sizing: border-box; max-height: 70vh; border-radius: 16px 16px 0 0; padding: 12px 12px 10px;
    padding-bottom: max(10px, env(safe-area-inset-bottom)); gap: 8px; }
  #title h1 { font-size: 21px; }
  #title .pv canvas { width: 63px; height: 63px; }
  #title .circuit .arrow { height: 44px; }
  #title button { min-height: 36px; } /* finger-sized */
  #title .foot .keys { display: none; }
}
#garage-pop .garage { display: flex; flex-direction: column; gap: 8px; }
#garage-pop .garage .gh { font: 700 11px monospace; letter-spacing: .2em; color: #8f86a8; }
#garage-pop .garage .gh span { letter-spacing: 0; color: #6f6788; font-weight: 400; }
#garage-pop .gcars { display: flex; gap: 6px; }
#garage-pop .gcars button { font-size: 10px; padding: 7px 4px; letter-spacing: 0; }
#garage-pop .gprev canvas { width: 100%; height: auto; display: block; border-radius: 10px; background: #0a0d12; border: 1px solid rgba(255,255,255,0.08); }
#garage-pop .gstats { display: flex; flex-direction: column; gap: 5px; }
#garage-pop .gstats .srow { display: flex; align-items: center; gap: 8px; font: 700 11px monospace; color: #c9bfe0; }
#garage-pop .gstats .lab { width: 52px; }
#garage-pop .gstats .bar { flex: 1; height: 8px; background: rgba(255,255,255,0.08); border-radius: 4px; overflow: hidden; }
#garage-pop .gstats .fill { height: 100%; background: linear-gradient(90deg, #7b4bd6, #c49bff); transition: width .3s; }
#chooser { position: fixed; inset: 0; display: none; align-items: center; justify-content: center; z-index: 30;
  background: rgba(5,6,10,0.7); font-family: monospace; }
#chooser .box { width: min(720px, 94vw); max-height: min(86vh, 860px); box-sizing: border-box; display: flex; flex-direction: column;
  padding: clamp(12px, 3vw, 22px); border-radius: 14px; background: rgba(12,14,24,0.92); border: 1px solid rgba(255,255,255,0.08); color: #e8e2f5; }
#chooser .head { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 6px; }
#chooser h2 { margin: 0; font: 700 16px Georgia, serif; letter-spacing: .12em; }
#chooser .sub { font: 600 11px monospace; color: #a79cc4; margin-bottom: 12px; line-height: 1.4; }
#chooser .sub b { color: #ffd400; }
#chooser .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(88px, 1fr)); gap: 6px; overflow-x: hidden; overflow-y: auto; min-height: 0;
  padding-right: 2px; scrollbar-width: thin; }
#chooser .grid button { position: relative; padding: 4px; border-radius: 8px; cursor: pointer; line-height: 0;
  border: 1px solid rgba(255,255,255,0.1); background: rgba(20,22,34,0.8); color: #d8d0ea; }
#chooser .grid button canvas { width: 100%; height: auto; aspect-ratio: 1; display: block; border-radius: 6px; }
#chooser .grid button:hover { border-color: rgba(190,140,255,0.6); }
#chooser .grid button.on { background: rgba(92,46,160,0.6); border-color: #b48cff; color: #fff; }
#chooser .grid button.locked { border-style: dashed; }
#chooser .grid button.locked canvas { opacity: .8; }
#chooser .grid button .day { position: absolute; left: 50%; top: 10px; transform: translateX(-50%); line-height: 1.2; white-space: nowrap; max-width: 94%; overflow: hidden; text-overflow: ellipsis;
  font: 700 10px monospace; letter-spacing: .08em; color: #ffd400; background: rgba(5,6,10,0.85); padding: 3px 6px; border-radius: 5px; }
#chooser .grid button:not(.locked) .day { display: none; }
#chooser .grid button.next .day { color: #fff; background: rgba(92,46,160,0.9); }
#chooser .close { font: 700 12px monospace; padding: 8px 14px; border-radius: 8px; cursor: pointer; background: rgba(20,22,34,0.8); color: #d8d0ea;
  border: 1px solid rgba(255,255,255,0.12); }
@media (max-width: 420px) { #chooser .grid { grid-template-columns: repeat(auto-fill, minmax(72px, 1fr)); gap: 5px; }
  #chooser .grid button .day { font-size: 8px; padding: 2px 4px; letter-spacing: 0; top: 6px; } }
#garage-pop { position: fixed; inset: 0; display: none; align-items: center; justify-content: center; z-index: 30;
  background: rgba(5,6,10,0.7); font-family: monospace; }
#garage-pop .box { width: min(380px, 92vw); max-height: 88vh; overflow: auto; padding: 22px; border-radius: 14px;
  background: rgba(12,14,24,0.92); border: 1px solid rgba(255,255,255,0.08); color: #e8e2f5; }
#garage-pop .head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; }
#garage-pop h2 { margin: 0; font: 700 16px Georgia, serif; letter-spacing: .12em; }
#garage-pop .gcars button { font: 700 11px monospace; padding: 8px 4px; border-radius: 8px; cursor: pointer; flex: 1;
  border: 1px solid rgba(255,255,255,0.12); background: rgba(20,22,34,0.8); color: #d8d0ea; }
#garage-pop .gcars button.on { background: rgba(92,46,160,0.6); border-color: #b48cff; color: #fff; }
#garage-pop .close { font: 700 12px monospace; padding: 6px 12px; border-radius: 8px; cursor: pointer; background: rgba(20,22,34,0.8); color: #d8d0ea; border: 1px solid rgba(255,255,255,0.12); }
#garage-pop .gpick { display: grid; grid-template-columns: 34px 1fr 34px; align-items: center; gap: 8px; }
#garage-pop .gpick .arrow { height: 60px; padding: 0; font-size: 14px; border-radius: 8px; cursor: pointer; color: #e8e2f5; background: rgba(20,22,34,0.85); border: 1px solid rgba(190,140,255,0.45); }
#garage-pop .gpick .arrow:hover { border-color: #b48cff; }
#garage-pop .gname { font: 700 14px monospace; letter-spacing: .12em; text-align: center; color: #f4f6ff; margin: 2px 0 6px; }
/* Phones: round race-style buttons outside the menu, a collapsible title card, the GAS pad and the logo in the preview. */
#gas-pad, #menu-peek, #intro-logo { display: none; }
@media (max-width: 760px) {
  #title .foot { position: fixed; top: 12px; left: 12px; right: auto; bottom: auto; padding: 0; z-index: 26; }
  #title .foot .keys { display: none; }
  #board-open { position: fixed; top: 12px; right: 12px; left: auto; z-index: 26; display: grid; }
  #title .foot button, #board-open { width: 48px; height: 48px; min-height: 48px; padding: 0; border-radius: 50%; display: grid; place-items: center;
    font-size: 0; color: #e8e2f5; background: rgba(12,14,24,0.72); border: 1px solid rgba(190,140,255,0.45);
    box-shadow: 0 4px 16px rgba(0,0,0,0.35); cursor: pointer; }
  #title .foot button svg, #board-open svg { width: 22px; height: 22px; }
  #title .card { transition: transform 0.35s ease; }
  #title.menu-closed .card { transform: translateY(110%); pointer-events: none; }
  #menu-peek { position: fixed; inset: 0; height: auto; border: 0; z-index: 11; color: #fff; font: 700 14px monospace; letter-spacing: .2em;
    cursor: pointer; background: rgba(5,6,10,0.18); display: none; justify-content: center; align-items: flex-start; padding-top: 70vh; box-sizing: border-box; }
  #preview-cam { position: fixed; bottom: 12px; left: 50%; transform: translateX(-50%); width: 48px; height: 48px; border-radius: 50%; z-index: 26;
    display: none; place-items: center; cursor: pointer; padding: 0; color: #e8e2f5; background: rgba(12,14,24,0.72); border: 1px solid rgba(190,140,255,0.45);
    box-shadow: 0 4px 16px rgba(0,0,0,0.35); pointer-events: auto; }
  #preview-cam svg { width: 22px; height: 22px; }
  #title.menu-closed #chrome-foot, #title.menu-closed #board-open { top: auto; bottom: 12px; }
  #title #chrome-foot, #title #board-open { pointer-events: auto; }
  #title button[data-act=haunted] { display: none !important; }
#best-flash { position: fixed; left: 50%; top: 18%; transform: translate(-50%, -50%); z-index: 40; pointer-events: none; display: none; font: 700 22px monospace; color: #ffd400; background: rgba(5,6,10,0.82); padding: 12px 18px; border-radius: 14px; border: 2px solid #ffd400; text-align: center; letter-spacing: .08em; box-shadow: 0 0 24px rgba(255,212,0,0.5); }
#board-open { width: auto; height: 48px; padding: 0 16px; border-radius: 24px; font: 700 12px monospace; font-size: 12px; letter-spacing: .1em; color: #fff; white-space: nowrap; }
  #menu-hide { position: absolute; top: 8px; right: 8px; z-index: 3; font: 700 10px monospace; letter-spacing: .1em; padding: 6px 9px; border-radius: 8px;
    cursor: pointer; background: rgba(20,22,34,0.9); color: #e8e2f5; border: 1px solid rgba(190,140,255,0.45); }
  #gas-pad { position: fixed; width: 84px; height: 84px; border-radius: 50%; border: 2px solid rgba(255,255,255,0.55); background: transparent;
    color: rgba(255,255,255,0.8); font: 700 13px monospace; letter-spacing: .15em; align-items: center; justify-content: center;
    touch-action: none; user-select: none; -webkit-user-select: none; z-index: 6; }
  #intro-logo { position: fixed; z-index: 11; width: min(64vw, 260px); height: auto; transform: translate(-50%, -50%); pointer-events: none; }
}
@media (min-width: 761px) { #intro-logo { display: none !important; } }
`;

/**
 * Title screen: circuit, play mode (SOLO / VS AI), rival, rules, car, START. Mobile first: on narrow
 * screens it becomes a bottom sheet with finger-sized controls.
 * @param {{ prev, next, pick, scale, setPlay, setRival, setLaps, start, toggleSound }} actions
 * @param {(canvas: HTMLCanvasElement, index: number, state: string) => void} drawPreview
 * @param {{ label: string, name: string }[]} circuits
 */
export function mountTitle(actions, drawPreview, circuits, garage) {
  if (!document.getElementById('phantom-style')) {
    const st = document.createElement('style');
    st.id = 'phantom-style';
    st.textContent = STYLE;
    document.head.appendChild(st);
  }
  const root = document.createElement('div');
  root.id = 'title';
  // Grouped by what goes together: the circuit; how you play (SOLO or VS AI, and the rival only exists for VS AI);
  // the race rules; your car; START; then on phones the leaderboard.
  root.innerHTML = `
    <div class="card">
      <div class="circuit">
        <button class="arrow" data-act="prev" aria-label="Previous circuit">&#9664;</button>
        <button class="pv" data-act="choose" aria-label="All circuits">
          <canvas width="240" height="240"></canvas>
          <span class="name"></span><span class="all">ALL CIRCUITS &#9662;</span>
        </button>
        <button class="arrow" data-act="next" aria-label="Next circuit">&#9654;</button>
      </div>
      <div class="sec"><span class="lab">PLAY</span>
        <div class="seg" data-group="play">
          <button data-value="solo">SOLO<small>time trial</small></button>
          <button data-value="ai">VS AI<small>rival</small></button>
        </div>
      </div>
      <div class="sec rival-sec"><span class="lab">RIVAL</span>
        <div class="seg" data-group="rival">
          <button data-value="rookie">SPECTER<small>rookie</small></button>
          <button data-value="pro">BANSHEE<small>pro</small></button>
          <button data-value="maniac">REAPER<small>maniac</small></button>
        </div>
      </div>
      <div class="sec"><span class="lab">RULES</span>
        <div class="chips">
          <div class="seg" data-group="laps"><button data-value="3">3<small>laps</small></button><button data-value="5">5<small>laps</small></button><button data-value="0">QUALI<small>no limit</small></button></div>
          <button data-act="day" title="Day or night (N)"></button>
          <button data-act="haunted" title="Monsters on the track"></button>
          <button data-act="quality" title="Track detail: low, medium or high"></button>
        </div>
      </div>
      <div class="sec"><span class="lab">CAR</span><button class="car" data-act="garage"></button></div>
      <button class="start" data-act="start">START RACE</button>
      <div class="board-slot"></div>
      <div class="foot"><button data-act="sound"></button><span class="keys">SPACE throttle · C camera · N sky · M sound</span></div>
    </div>`;
  document.body.appendChild(root);
  const q = (sel) => root.querySelector(sel);
  const preview = q('canvas');
  q('[data-act=prev]').addEventListener('click', () => actions.prev());
  q('[data-act=next]').addEventListener('click', () => actions.next());
  q('[data-act=start]').addEventListener('click', () => actions.start());

  // CHOOSE popup: every circuit as a button.
  const chooser = document.createElement('div');
  chooser.id = 'chooser';
  chooser.innerHTML = `<div class="box">
    <div class="head"><h2>CHOOSE A CIRCUIT</h2><button class="close">CLOSE</button></div>
    <div class="sub"></div>
    <div class="grid"></div></div>`;
  document.body.appendChild(chooser);
  const grid = chooser.querySelector('.grid');
  const closeChooser = () => (chooser.style.display = 'none');
  // Each circuit is drawn as its outline tile, the same style as the in-game picker.
  const thumbs = circuits.map((c, i) => {
    const b = document.createElement('button');
    b.dataset.index = String(i);
    b.title = c.name;
    const cv = document.createElement('canvas');
    cv.width = cv.height = 128;
    const day = document.createElement('span');
    day.className = 'day';
    b.append(cv, day);
    b.addEventListener('click', () => {
      closeChooser();
      actions.pick(i); // locked circuits can be previewed, not raced
    });
    grid.appendChild(b);
    return { b, cv, day, state: '' };
  });
  const chooserSub = chooser.querySelector('.sub');
  chooser.querySelector('.close').addEventListener('click', closeChooser);
  chooser.addEventListener('click', (e) => {
    if (e.target === chooser) closeChooser();
  });
  q('[data-act=choose]').addEventListener('click', () => (chooser.style.display = 'flex'));

  // Garage popup: three car buttons, the turning preview, and stat bars for the selected car.
  const garagePop = document.createElement('div');
  garagePop.id = 'garage-pop';
  garagePop.innerHTML = `<div class="box">
    <div class="head"><h2>GARAGE</h2><button class="close">CLOSE</button></div>
    <div class="garage">
      <div class="gh">YOUR CAR <span>(the rival picks another)</span></div>
      <div class="gname"></div>
      <div class="gpick">
        <button class="arrow" data-g="prev" aria-label="Previous car">&#9664;</button>
        <div class="gprev"></div>
        <button class="arrow" data-g="next" aria-label="Next car">&#9654;</button>
      </div>
      <div class="gstats"></div>
    </div></div>`;
  document.body.appendChild(garagePop);
  const gq = (sel) => garagePop.querySelector(sel);
  garagePop.querySelector('.close').addEventListener('click', () => (garagePop.style.display = 'none'));
  garagePop.addEventListener('click', (e) => {
    if (e.target === garagePop) garagePop.style.display = 'none';
  });
  q('[data-act=garage]').addEventListener('click', () => (garagePop.style.display = 'flex'));
  const gname = gq('.gname');
  gq('[data-g=prev]').addEventListener('click', () => actions.cycleCar(-1));
  gq('[data-g=next]').addEventListener('click', () => actions.cycleCar(1));
  gq('.gprev').appendChild(garage.canvas);
  const statRows = {};
  const gstats = gq('.gstats');
  for (const [key, label] of [['top', 'TOP SPEED'], ['accel', 'ACCEL'], ['grip', 'CORNER GRIP']]) {
    const row = document.createElement('div');
    row.className = 'srow';
    row.innerHTML = `<span class="lab">${label}</span><div class="bar"><div class="fill"></div></div>`;
    gstats.appendChild(row);
    statRows[key] = row.querySelector('.fill');
  }
  q('[data-act=sound]').addEventListener('click', () => actions.toggleSound());
  q('[data-act=day]').addEventListener('click', () => actions.toggleDay());
  q('[data-act=haunted]').addEventListener('click', () => actions.toggleHaunted());
  q('[data-act=quality]').addEventListener('click', () => actions.cycleQuality());

  for (const [group, fn] of [['play', actions.setPlay], ['rival', actions.setRival], ['laps', actions.setLaps]]) {
    root.querySelectorAll(`[data-group=${group}] button`).forEach((b) =>
      b.addEventListener('click', () => fn(group === 'laps' ? Number(b.dataset.value) : b.dataset.value)),
    );
  }
  const groupButtons = (group) => [...root.querySelectorAll(`[data-group=${group}] button`)];
  let drawnIndex = -2;
  return {
    el: root,
    /** On small screens the leaderboard sits inside the card, under START. */
    boardSlot: q('.board-slot'),
    show(on) {
      root.style.display = on ? 'flex' : 'none';
    },
    /**
     * @param {{ index: number, name: string, mode: string, rivalKey: string, laps: number, busy: boolean, muted: boolean,
     *   rivalsEnabled: boolean, unlock: { count: number, total: number, playedToday: boolean, message: string } }} s
     */
    refresh(s) {
      if (drawnIndex !== s.index) {
        drawPreview(preview, s.index);
        drawnIndex = s.index;
      }
      q('.name').textContent = s.name;
      // Tiles: the rail. Figure-8 first, then today's track, then the days after it. Open ones are playable.
      const u = s.unlock;
      for (const i of u.rail) grid.appendChild(thumbs[i].b);
      thumbs.forEach((t, i) => {
        const locked = !u.open[i];
        const state = i === s.index ? 'active' : 'idle';
        if (t.state !== state) {
          drawPreview(t.cv, i, state);
          t.state = state;
        }
        t.b.classList.toggle('on', i === s.index);
        t.b.classList.toggle('locked', locked);
        t.b.classList.toggle('next', !locked && u.days[i] === 0);
        t.b.title = locked ? `${circuits[i].name}: opens on its day` : circuits[i].name;
        const d = u.days[i];
        t.day.textContent = !locked ? (d === 0 ? 'TODAY' : '') : `\u{1F512} ${d == null ? 'LOCKED' : d === 1 ? 'TOMORROW' : `IN ${d} DAYS`}`;
      });
      chooserSub.innerHTML = '';
      const open = document.createElement('b');
      open.textContent = `${u.openCount}/${u.total}`;
      chooserSub.append(open, document.createTextNode(` open. ${u.message}`));
      const play = s.mode === 'TT' ? 'solo' : 'ai';
      for (const b of groupButtons('play')) b.classList.toggle('on', b.dataset.value === play);
      q('.rival-sec').style.display = play === 'ai' ? '' : 'none'; // the rival only exists against the AI
      for (const b of groupButtons('rival')) {
        b.classList.toggle('on', b.dataset.value === s.rivalKey);
        b.disabled = !s.rivalsEnabled || s.busy;
        b.style.opacity = s.rivalsEnabled ? '1' : '0.4';
      }
      for (const b of groupButtons('laps')) b.classList.toggle('on', (Number(b.dataset.value) || Infinity) === s.laps);
      for (const b of groupButtons('play')) b.disabled = s.busy;
      for (const b of groupButtons('laps')) b.disabled = s.busy;
      const startBtn = q('[data-act=start]');
      startBtn.disabled = s.busy || s.locked;
      startBtn.textContent = s.locked ? '\u{1F512} LOCKED' : 'START RACE';
      for (const sel of ['[data-act=prev]', '[data-act=next]', '[data-act=choose]', '[data-act=day]', '[data-act=haunted]']) q(sel).disabled = s.busy;
      const sb = q('[data-act=sound]');
      sb.innerHTML = s.muted ? SPEAKER_OFF : SPEAKER_ON;
      sb.setAttribute('aria-label', s.muted ? 'Sound off' : 'Sound on');
      q('[data-act=day]').textContent = s.day ? '\u2600 DAY' : '\u263E NIGHT';
      q('[data-act=quality]').textContent = `DETAIL: ${(s.quality || 'medium').toUpperCase()}`;
      const h = q('[data-act=haunted]');
      h.textContent = s.haunted ? '\u2620 HAUNTED: ON' : '\u2620 HAUNTED: OFF';
      h.classList.toggle('on', !!s.haunted);
      const chosen = garage.models.find((m) => m.key === s.playerModel);
      q('[data-act=garage]').textContent = `${chosen.name}  \u203A`;
      gname.textContent = chosen.name;
      for (const k of ['top', 'accel', 'grip']) statRows[k].style.width = `${chosen.stats[k]}%`;
    },
  };
}

const fmtLap = (ms) => {
  const t = ms / 1000;
  return `${Math.floor(t / 60)}:${(t % 60).toFixed(3).padStart(6, '0')}`;
};

/**
 * Leaderboard panel: your open circuits and next unlock, then the fastest laps on the circuit on the table, with
 * tabs for today's board (resets every UTC day) and the all-time board. `onScope(scope)` is called when a tab is tapped. On wide
 * screens it is a second card on the right of the title screen; on phones it sits inside the main card above START.
 */
export function mountBoard(onScope) {
  const wrap = document.createElement('div');
  wrap.id = 'board';
  wrap.style.display = 'none';
  wrap.innerHTML = `
    <div class="bhead"><h2>LEADERBOARD</h2><span class="kicker">Best laps</span></div>
    <div class="stats">
      <div class="stat"><b class="v-next">-</b><span>TODAY'S TRACK</span></div>
      <div class="stat"><b class="v-open">1/41</b><span>CIRCUITS</span></div>
    </div>
    <div class="msg"></div>
    <div class="tabs"><button type="button" data-scope="daily">TODAY</button><button type="button" data-scope="all">ALL TIME</button></div>
    <div class="circ"></div>
    <div class="rows"></div>`;
  const q = (sel) => wrap.querySelector(sel);
  const rows = q('.rows');
  for (const b of wrap.querySelectorAll('.tabs button')) {
    b.tabIndex = -1; // keeps Space (throttle) from activating a focused button
    b.addEventListener('click', () => onScope(b.dataset.scope));
  }
  const row = (e, me) => {
    const el = document.createElement('div');
    el.className = me ? 'row me' : 'row';
    const rk = document.createElement('span');
    rk.className = 'rk';
    rk.textContent = `#${e.rank}`;
    const nm = document.createElement('span');
    nm.className = 'nm';
    nm.textContent = e.username;
    if (me) el.title = 'You';
    const tm = document.createElement('span');
    tm.className = 'tm';
    tm.textContent = fmtLap(e.lapMs);
    el.append(rk, nm, tm);
    return el;
  };
  const note = (text) => {
    const el = document.createElement('div');
    el.className = 'empty';
    el.textContent = text;
    return el;
  };
  return {
    el: wrap,
    show: (on) => (wrap.style.display = on ? 'flex' : 'none'),
    /** Phones: inside `slot` (the main card). Wide screens: a card of its own inside `pane` (the title layer). */
    dock(slot, pane) {
      const docked = !!slot;
      (docked ? slot : pane).appendChild(wrap);
      wrap.classList.toggle('docked', docked);
      wrap.classList.toggle('card', !docked);
    },
    /**
     * @param {{ status: 'loading'|'ready'|'offline', username: string|null, nextUnlock: string, scope: 'daily'|'all', today: string,
     *   unlocked: number, total: number, message: string, circuit: string,
     *   board: { top: { rank: number, username: string, lapMs: number }[], me: object|null } | null }} s
     */
    render(s) {
      q('.v-next').textContent = s.nextUnlock || 'DONE';
      q('.v-open').textContent = `${s.unlocked}/${s.total}`;
      for (const b of wrap.querySelectorAll('.tabs button')) b.classList.toggle('on', b.dataset.scope === s.scope);
      q('.msg').textContent = s.message;
      q('.circ').textContent = s.scope === 'daily' ? `${s.circuit.toUpperCase()} \u00b7 ${s.today || 'TODAY'}` : s.circuit.toUpperCase();
      if (s.status === 'loading') return rows.replaceChildren(note('Loading...'));
      if (s.status === 'offline') return rows.replaceChildren(note('Leaderboard offline. Times are not saved.'));
      const b = s.board;
      if (!b) return rows.replaceChildren(note('Loading...'));
      if (!b.top.length) return rows.replaceChildren(note(s.scope === 'daily' ? 'No laps today yet. Set the first time!' : 'No laps yet. Set the first time!'));
      const mine = s.username;
      const list = b.top.map((e) => row(e, e.username === mine));
      if (b.me && !b.top.some((e) => e.username === b.me.username)) {
        const gap = document.createElement('div');
        gap.className = 'gap';
        gap.textContent = '\u22ef';
        list.push(gap, row(b.me, true));
      }
      rows.replaceChildren(...list);
    },
  };
}
