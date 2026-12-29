// Shared by all pages: theme button and small helpers
const $ = (id) => document.getElementById(id);

// ---- light and dark mode: button; theme.js sets the mode when the page opens
const isDark = () => document.documentElement.classList.contains('dark');
function setTheme(dark) {
  document.documentElement.classList.toggle('dark', dark);
  $('theme').textContent = dark ? 'Light mode' : 'Dark mode';
  try {
    localStorage.setItem('egt-theme', dark ? 'dark' : 'light');
  } catch (e) {
    /* storage blocked: choice not kept */
  }
}
setTheme(isDark()); // theme.js, in <head>, has already chosen the mode
$('theme').onclick = () => setTheme(!isDark());

// fingers instead of a mouse: a drag on a plot must scroll the page, or visitors cannot get past the plot
const TOUCH = matchMedia('(pointer: coarse)');
// phone, upright or sideways: smaller sizes; same condition as in page.css
const PHONE = matchMedia('(max-width: 600px), (pointer: coarse) and (max-height: 500px)');

// plot sizes follow the text size of the page (html font-size in page.css), as rem does
const px = (v) => (v * parseFloat(getComputedStyle(document.documentElement).fontSize)) / 16;

function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  Object.assign(e, attrs || {});
  kids.forEach((k) => e.append(k));
  return e;
}
// at most 6 significant digits, exponent form for very large or small values
function fmt(v) {
  const s = Number(v.toPrecision(6));
  return s >= 1e7 || (s > 0 && s < 1e-3) ? s.toExponential().replace('e+', 'e') : String(s);
}

// ---- citations: numbers follow the order of REFS (data/groups.js), as in the list on the sources page
const refNo = (key) => Object.keys(REFS).indexOf(key) + 1;
// <a href="sources.html#ref-KEY" title="p. 12">[Author 2000]</a> in the text becomes [n], with the full reference and
// the page on hover. Table cells and links without square brackets keep their text.
document.querySelectorAll('a[href*="#ref-"]').forEach((a) => {
  const key = a.getAttribute('href').split('#ref-')[1];
  if (a.closest('td') || !a.textContent.startsWith('[') || !refNo(key)) return;
  a.textContent = `[${refNo(key)}]`;
  a.title = [REFS[key].text, a.title].filter(Boolean).join(', ');
});
