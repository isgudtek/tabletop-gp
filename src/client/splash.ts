import { requestExpandedMode, context } from '@devvit/web/client';

// The game reads this key when it opens, so the sound setting carries over.
const MUTE_KEY = 'tgp-muted';
const ICON_ON = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M4 10h4l5-4v12l-5-4H4z" fill="currentColor"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
const ICON_OFF = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M4 10h4l5-4v12l-5-4H4z" fill="currentColor"/><path d="M16.5 9.5l5 5M21.5 9.5l-5 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

const soundBtn = document.getElementById('sound-btn') as HTMLButtonElement;
let muted = readMuted();
const paintSound = (): void => {
  soundBtn.innerHTML = muted ? ICON_OFF : ICON_ON;
};
soundBtn.addEventListener('click', () => {
  muted = !muted;
  try {
    localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
  } catch {
    // storage blocked: the choice lasts for this view only
  }
  paintSound();
});
paintSound();

const startButton = document.getElementById('start-button') as HTMLButtonElement;

startButton.addEventListener('click', (e) => {
  // Show a spinner until the game screen has drawn its first frame (game.html removes its loader then).
  startButton.disabled = true;
  startButton.classList.add('loading');
  const label = startButton.querySelector('.label');
  if (label) label.textContent = 'Loading';
  requestExpandedMode(e, 'game');
});

/** The daily "circuit unlocks today" post sets postData: { circuit, name }. Other posts show only the title. */
function showTodaysCircuit(): void {
  const data = context.postData as { circuit?: unknown; name?: unknown } | undefined;
  const key = typeof data?.circuit === 'string' && /^[a-z0-9-]+$/.test(data.circuit) ? data.circuit : null;
  const name = typeof data?.name === 'string' ? data.name.slice(0, 60) : null;
  if (!key || !name) return;
  const box = document.getElementById('today') as HTMLDivElement;
  const img = document.getElementById('shape') as HTMLImageElement;
  img.src = `./circuits/${key}.png`;
  img.alt = name;
  document.getElementById('circuit-name')!.textContent = name;
  box.hidden = false;
  // The daily post art already carries the logo, the flag and the name: show it alone.
  const logo = document.querySelector('.logo') as HTMLElement | null;
  if (logo) logo.hidden = true;
  (box.querySelector('.kicker') as HTMLElement | null)?.setAttribute('hidden', '');
  document.getElementById('circuit-name')?.setAttribute('hidden', '');
  img.style.width = 'min(92vw, 360px)';
  img.style.height = 'auto';
  img.style.borderRadius = '0';
}
showTodaysCircuit();
