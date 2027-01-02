/* Visitor counter for BIO·X. It sends one small request to GoatCounter when a page opens, and one the first time a feature is used.
   It never sends the chosen place, plot, search words, project name or any personal detail, and it keeps no cookie.
   Off until data-code holds the GoatCounter code. Off on this computer, for browsers that ask not to be tracked, and on any device that has opened the site once with ?notme */
(() => {
  const code = (document.currentScript.dataset.code || '').trim(), here = new URLSearchParams(location.search), FROM = ['linkedin', 'instagram', 'whatsapp', 'summit', 'poster', 'email'];
  let mine = false; try { if (here.has('notme')) localStorage.setItem('biox-notme', '1'); mine = localStorage.getItem('biox-notme') === '1'; } catch (e) { /* storage is off */ }
  const from = FROM.find(x => x === (here.get('from') || '').toLowerCase());
  // the label is taken off the address, so a link that somebody copies later is not counted under it
  if (here.has('from') || here.has('notme')) history.replaceState(null, '', location.pathname + location.hash);
  const off = !/^[a-z0-9-]{2,50}$/.test(code) || mine || /^(localhost|127\.0\.0\.1|)$/.test(location.hostname) || navigator.webdriver || navigator.globalPrivacyControl || navigator.doNotTrack === '1';
  let site = from || ''; if (!site && document.referrer) try { const h = new URL(document.referrer).hostname; if (h !== location.hostname) site = h; } catch (e) { /* no sender */ }
  const send = o => { const i = new Image(); i.referrerPolicy = 'no-referrer'; i.src = `https://${code}.goatcounter.com/count?` + new URLSearchParams({...o, rnd: Math.random().toString(36).slice(2, 8)}); }, done = new Set();
  window.tally = name => { if (off || done.has(name)) return; done.add(name); send({p: name, t: name, e: 'true'}); };
  if (!off) send({p: /terms/.test(location.pathname) ? '/terms' : '/', t: /terms/.test(location.pathname) ? 'Terms page' : 'Map', ...(site && {r: site}), s: [screen.width, screen.height, devicePixelRatio || 1].join()});
  document.addEventListener('click', e => {
    const l = e.target.closest?.('[data-layer]'), a = e.target.closest?.('a[href^="guide.pdf"]');
    if (l) setTimeout(() => { if (l.getAttribute('aria-pressed') === 'true') tally('layer ' + l.dataset.layer); }); else if (a) tally('guide');
  });
})();
