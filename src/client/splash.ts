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

/**
 * The daily "circuit unlocks today" post sets postData: { circuit, name }. Its art already carries the name, so the
 * splash shows the art alone. Other posts show only the subtitle and Play.
 */
function showTodaysCircuit(): void {
  const data = context.postData as { circuit?: unknown } | undefined;
  const key = typeof data?.circuit === 'string' && /^[a-z0-9-]+$/.test(data.circuit) ? data.circuit : null;
  if (!key) return;
  const box = document.getElementById('today') as HTMLDivElement;
  const img = document.getElementById('shape') as HTMLImageElement;
  img.src = `./circuits/${key}.png`;
  box.hidden = false;
}
showTodaysCircuit();
