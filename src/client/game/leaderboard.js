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
 * @param {string} circuit
 * @param {'daily'|'all'} scope 'daily' resets every UTC day; 'all' is each player's best lap ever
 * @returns {Promise<import('../../shared/game').LeaderboardResponse>}
 */
export const fetchBoard = (circuit, scope) => call(`/api/leaderboard/${encodeURIComponent(circuit)}?scope=${scope}`);

/**
 * @param {import('../../shared/game').FinishRequest} race
 * @returns {Promise<import('../../shared/game').FinishResponse>}
 */
export const postFinish = (race) => call('/api/finish', { method: 'POST', body: JSON.stringify(race) });
