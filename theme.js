// Runs in <head>, before anything is drawn, so a dark page does not flash white while it loads.
// Saved choice, else the system setting. The button is set up in page.js.
(() => {
  let saved = null;
  try {
    saved = localStorage.getItem('egt-theme');
  } catch (e) {
    /* storage blocked */
  }
  const dark = saved ? saved === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.classList.toggle('dark', dark);
})();
