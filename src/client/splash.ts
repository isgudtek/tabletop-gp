import { requestExpandedMode } from '@devvit/web/client';

const startButton = document.getElementById('start-button') as HTMLButtonElement;

startButton.addEventListener('click', (e) => {
  // Show a spinner until the game screen has drawn its first frame (game.html removes its loader then).
  startButton.disabled = true;
  startButton.classList.add('loading');
  const label = startButton.querySelector('.label');
  if (label) label.textContent = 'Loading';
  requestExpandedMode(e, 'game');
});
