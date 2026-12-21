/* iPhone fix: while the match is playing the page changes many times a second, and iOS Safari can
   treat a tap on a changing page as a "hover" and never send the click. Toggle on the touch itself. */
(function () {
  var btn = document.getElementById('play');
  if (!btn) return;
  var sx = 0, sy = 0, tracking = false;
  btn.addEventListener('touchstart', function (e) {
    if (e.touches.length !== 1) { tracking = false; return; }
    tracking = true; sx = e.touches[0].clientX; sy = e.touches[0].clientY;
  }, { passive: true });
  btn.addEventListener('touchmove', function (e) {
    var t = e.touches[0];
    if (Math.abs(t.clientX - sx) > 10 || Math.abs(t.clientY - sy) > 10) tracking = false;
  }, { passive: true });
  btn.addEventListener('touchcancel', function () { tracking = false; });
  btn.addEventListener('touchend', function (e) {
    if (!tracking) return;
    tracking = false;
    e.preventDefault();   // stops the browser's own (possibly lost or duplicate) click
    window.__plTouch=(window.__plTouch||0)+1; btn.click();          // runs the viewer's normal play/pause handlers
  }, { passive: false });
})();
