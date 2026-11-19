// Tiny entry for the expanded view: the loader in game.html is already on screen; the game loads behind it.
import('./main.js').catch((err) => {
  console.error('game failed to load', err);
  const txt = document.querySelector('#boot-loader .boot-txt');
  if (txt) txt.textContent = 'COULD NOT LOAD. RELOAD THE POST.';
});
