import { requestExpandedMode, context } from '@devvit/web/client';

const startButton = document.getElementById('start-button') as HTMLButtonElement;

/** Play / CHALLENGE: switch the button to a spinner and open the game in expanded mode. */
function openGame(e: MouseEvent): void {
  if (startButton.disabled) return;
  // Show a spinner until the game screen has drawn its first frame (game.html removes its loader then).
  startButton.disabled = true;
  startButton.classList.add('loading');
  const label = startButton.querySelector('.label');
  if (label) label.textContent = 'Loading';
  requestExpandedMode(e, 'game');
}

startButton.addEventListener('click', (e) => openGame(e));

/**
 * Turns a stored lap time into the "x.xxx secs" text the record line shows. Accepts "x.xxx secs" or "xx.xxx secs"
 * (current posts) and "m:ss.mmm" (older posts). Anything else gives an empty string.
 */
function displayLapTime(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  if (/^\d{1,3}\.\d{3} secs$/.test(raw)) return raw;
  const parts = /^(\d):([0-5]\d)\.(\d{3})$/.exec(raw);
  if (!parts) return '';
  const [, minutes, seconds, millis] = parts;
  const totalMs = Number(minutes) * 60000 + Number(seconds) * 1000 + Number(millis);
  return `${(totalMs / 1000).toFixed(3)} secs`;
}

/** Names are shown only when they match Reddit's username shape. Anything else shows as an empty string. */
function validName(raw: unknown): string {
  return typeof raw === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(raw) ? raw : '';
}

/**
 * The daily "circuit unlocks today" post sets postData: { circuit, name }. Its art already carries the name, so the
 * splash shows the art alone. Other posts show only the subtitle and Play.
 */
function showTodaysCircuit(): void {
  const data = context.postData as { circuit?: unknown; kind?: unknown; user?: unknown; time?: unknown; origin?: unknown; against?: unknown } | undefined;
  const key = typeof data?.circuit === 'string' && /^[a-z0-9-]+$/.test(data.circuit) ? data.circuit : null;
  if (!key) return;
  const box = document.getElementById('today') as HTMLDivElement;
  const img = document.getElementById('shape') as HTMLImageElement;
  // Won challenges and player challenge posts use the NEW CHALLENGE art. Game-made record posts keep NEW FASTEST LAP.
  // Others use the daily art.
  const isWon = data?.kind === 'won';
  const artFolder = isWon
    ? 'circuits-challenge'
    : data?.kind === 'record'
      ? data.origin === 'player'
        ? 'circuits-challenge'
        : 'circuits-record'
      : 'circuits';
  img.src = `./${artFolder}/${key}.png`;
  // The whole banner (art and record line) is a button too: tapping it does the same as Play / CHALLENGE IT!.
  box.addEventListener('click', (e) => openGame(e));
  if (data?.kind === 'record' || isWon) {
    const label = startButton.querySelector('.label');
    if (label) label.textContent = 'CHALLENGE IT!';
  }
  box.hidden = false;
  // A fastest-lap post or a won challenge: the record line under the art (names and times are checked before they are shown).
  if (data?.kind === 'record' || isWon) {
    const user = validName(data.user);
    const time = displayLapTime(data.time);
    const rec = document.getElementById('record') as HTMLDivElement;
    const head = document.querySelector<HTMLSpanElement>('.record-head');
    const line = document.getElementById('rec-user');
    if (isWon) {
      // A won challenge: "CHALLENGE WON" and "u/winner beat u/launcher", with the winner's time below.
      const against = validName(data.against);
      if (line) line.textContent = user && against ? `u/${user} beat u/${against}` : '';
      if (head) head.textContent = 'CHALLENGE WON';
    } else {
      if (line) line.textContent = user ? `u/${user}` : '';
      // A player's challenge post reads NEW CHALLENGE in place of FASTEST LAP. The game's own record posts keep FASTEST LAP.
      if (data.origin === 'player' && head) head.textContent = 'NEW CHALLENGE';
    }
    document.getElementById('rec-time')!.textContent = time;
    rec.hidden = false;
  }
}
showTodaysCircuit();

/**
 * The install post only (`postData: { welcome: true }`): the featured video above the subtitle, autoplayed muted.
 * Any other post leaves the element hidden, so nothing else downloads or shows the video.
 */
function showWelcome(): void {
  const data = context.postData as { welcome?: unknown } | undefined;
  if (data?.welcome !== true) return;
  document.body.classList.add('welcome');
  const box = document.getElementById('welcome') as HTMLDivElement;
  const video = document.getElementById('welcome-video') as HTMLVideoElement;
  box.hidden = false;
  const start = (): void => {
    video.muted = true;
    video.play().catch(() => undefined); // autoplay blocked: the tap handler below starts it
  };
  start();
  video.addEventListener('click', () => {
    if (video.paused) start();
    else video.pause();
  });
}
showWelcome();
