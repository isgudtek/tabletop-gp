import { requestExpandedMode, context } from '@devvit/web/client';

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
