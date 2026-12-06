// Mod making is private for now.
//
// This is the one line: while it is true, every link to the modding
// instructions is hidden, the "make your own" section is hidden, and the two
// instruction pages show a short notice instead of their content. Set it to
// false to put all of it back.
const AUTHORING_PRIVATE = true;

(function () {
  if (!AUTHORING_PRIVATE) return;

  const instruction = /(^|\/)(cli|mod-api)\.html([?#]|$)/;

  const hide = (node) => {
    node.hidden = true;
    node.setAttribute('aria-hidden', 'true');
    node.style.display = 'none';
  };

  for (const link of document.querySelectorAll('a[href]')) {
    if (instruction.test(link.getAttribute('href') || '')) hide(link);
  }
  for (const block of document.querySelectorAll('[data-authoring]')) hide(block);

  // The two instruction pages are the instructions themselves, so they are
  // replaced rather than left one click away.
  const page = location.pathname.split('/').pop();
  if (page === 'cli.html' || page === 'mod-api.html') {
    const body = document.querySelector('main article') || document.querySelector('main');
    if (body) {
      body.innerHTML =
        '<h1>Making mods is closed for now</h1>' +
        '<p>Only the official Toastie account is building mods at the moment, so the modding instructions are not public.</p>' +
        '<p><a href="../mods.html">Browse the mods</a></p>';
    }
  }
})();
