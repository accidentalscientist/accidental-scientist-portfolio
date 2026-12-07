// StillPoint app only: connects the timer to the native SitBells service, so
// a sit's bells are played by Android itself and ring with the screen off.
// timer.js looks for window.StillPointNativeBells; on the website it never
// exists and the timer plays its bells in the page as before.
(function () {
  var cap = window.Capacitor;
  if (!cap || !cap.isNativePlatform || !cap.isNativePlatform()) return;
  var plugin = cap.registerPlugin ? cap.registerPlugin('SitBells') : (cap.Plugins || {}).SitBells;
  if (!plugin) return;
  window.StillPointNativeBells = {
    // plan: { endAt: epoch ms, bells: [{ at: epoch ms, url: 'audio/x.mp3', level: 0..1 }] }
    start: function (plan) { return plugin.start(plan).catch(function () {}); },
    stop: function () { return plugin.stop().catch(function () {}); }
  };
})();
