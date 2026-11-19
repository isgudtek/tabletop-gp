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
  const data = context.postData as { circuit?: unknown; kind?: unknown; user?: unknown; time?: unknown } | undefined;
  const key = typeof data?.circuit === 'string' && /^[a-z0-9-]+$/.test(data.circuit) ? data.circuit : null;
  if (!key) return;
  const box = document.getElementById('today') as HTMLDivElement;
  const img = document.getElementById('shape') as HTMLImageElement;
  img.src = data?.kind === 'record' ? `./circuits-record/${key}.png` : `./circuits/${key}.png`;
  if (data?.kind === 'record') {
    const label = startButton.querySelector('.label');
    if (label) label.textContent = 'CHALLENGE IT!';
  }
  box.hidden = false;
  // A fastest-lap post: the record line under the art (name and time are checked before they are shown).
  if (data?.kind === 'record') {
    const user = typeof data.user === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(data.user) ? data.user : '';
    const time = typeof data.time === 'string' && /^\d{1,2}:\d{2}\.\d{3}$/.test(data.time) ? data.time : '';
    const rec = document.getElementById('record') as HTMLDivElement;
    document.getElementById('rec-user')!.textContent = user ? `u/${user}` : '';
    document.getElementById('rec-time')!.textContent = time;
    rec.hidden = false;
  }
}
showTodaysCircuit();
