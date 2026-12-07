/**
 * Talks to the Devvit server (src/server/routes/api.ts): the player's daily progress, the per-circuit leaderboards,
 * and finished races. Outside Reddit (plain `vite` dev) there is no server: the game then runs offline, with every
 * circuit open and nothing saved.
 */

async function call(path, init) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...init });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || data.type === 'error') {
    const err = new Error(data?.message || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

/** @returns {Promise<import('../../shared/game').ProgressResponse>} */
export const fetchProgress = () => call('/api/progress');

/**
 * The circuit of the post the game runs in, as the server stored it when the app made the post. `circuit` is null for
 * any other post. Server: GET /api/post-info (src/server/routes/api.ts).
 * @returns {Promise<{ type: 'post-info', circuit: string | null, kind: string | null }>}
 */
export const fetchPostInfo = () => call('/api/post-info');

/**
 * @param {string} circuit
 * @param {'daily'|'all'} scope 'daily' resets every UTC day; 'all' is each player's best lap ever
 * @returns {Promise<import('../../shared/game').LeaderboardResponse>}
 */
export const fetchBoard = (circuit, scope) => call(`/api/leaderboard/${encodeURIComponent(circuit)}?scope=${scope}`);

/**
 * The universal (cross-installation) record of a circuit: a single holder, from the hub wiki.
 * @param {string} circuit
 * @returns {Promise<import('../../shared/game').WorldRecordResponse>}
 */
export const fetchWorldRecord = (circuit) => call(`/api/world-record/${encodeURIComponent(circuit)}`);

export async function fetchGhost(circuit) {
  return call(`/api/ghost/${encodeURIComponent(circuit)}`);
}

/**
 * The challenger's own lap for the player challenge post this game is running in. Empty samples when there is none.
 * @returns {Promise<import('../../shared/game').GhostResponse>}
 */
export const fetchChallengeGhost = () => call('/api/challenge-ghost');

/**
 * @param {import('../../shared/game').FinishRequest} race
 * @returns {Promise<import('../../shared/game').FinishResponse>}
 */
export const postFinish = (race) => call('/api/finish', { method: 'POST', body: JSON.stringify(race) });

/**
 * CHALLENGE click on a fastest-lap post: unlocks that circuit for good and returns the progress.
 * @param {string} circuit
 * @returns {Promise<import('../../shared/game').ProgressResponse>}
 */
export const postChallenge = (circuit) => call('/api/challenge', { method: 'POST', body: JSON.stringify({ circuit }) });

/**
 * Saves the car the player races with. The server refuses cars that are still locked.
 * @param {string} model
 * @returns {Promise<import('../../shared/game').ProgressResponse>}
 */
export const postCar = (model) => call('/api/car', { method: 'POST', body: JSON.stringify({ model }) });

/**
 * QUALI: posts the best clean lap of a quali run as a challenge post (any player can race that circuit from it).
 * The server allows 3 posts per player per UTC day (all circuits); a post past that answers 429 with a message.
 * `ghost` is that lap's samples, so whoever accepts races against the challenger rather than the record holder.
 * @param {string} circuit
 * @param {number} lapMs
 * @param {import('../../shared/game').GhostSample[]} [ghost]
 * @returns {Promise<import('../../shared/game').QualiPostResponse>}
 */
export const postQualiPost = (circuit, lapMs, ghost) =>
  call('/api/quali-post', {
    method: 'POST',
    body: JSON.stringify({ circuit, lapMs, ...(ghost && ghost.length ? { ghost } : {}) }),
  });

/**
 * CHALLENGE won: the player beat a challenge post's lap. The server posts one won post per winner, circuit and UTC day
 * (429 with a message when that day's post is used). The launcher's name and lap are the challenge post's values.
 * @param {string} circuit
 * @param {number} lapMs the player's lap in ms
 * @param {string} launcher the challenge post's user name
 * @param {number} launcherMs the challenge lap in ms
 * @returns {Promise<import('../../shared/game').WonPostResponse>}
 */
export const postChallengeWon = (circuit, lapMs, launcher, launcherMs) =>
  call('/api/challenge-won', { method: 'POST', body: JSON.stringify({ circuit, lapMs, launcher, launcherMs }) });
