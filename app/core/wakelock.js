// Minimal Screen Wake Lock wrapper.
//
// Dice/card games are played at a table with the phone lying face-up,
// often untouched for a minute or more between turns — exactly the
// pattern a phone's screen timeout is designed to catch. Without this,
// the screen locks mid-game and the next player has to unlock it just
// to see whose turn it is.
//
// Falls back to doing nothing on browsers without the API (iOS Safari
// before 16.4, some WebViews): the game is still fully usable, it just
// doesn't keep the screen on. A missing feature, not a broken one.

let sentinel = null;
let wanted = false;

async function acquire() {
  if (!wanted || sentinel || !('wakeLock' in navigator)) return;
  try {
    sentinel = await navigator.wakeLock.request('screen');
    sentinel.addEventListener('release', () => { sentinel = null; });
  } catch {
    // Request can be refused (tab hidden, battery saver, etc.). Nothing
    // to do here — handleVisibility() below retries once conditions
    // that commonly cause a refusal (tab hidden) change.
    sentinel = null;
  }
}

function handleVisibility() {
  if (document.visibilityState === 'visible') acquire();
}

// Call when a game screen becomes active.
export function keepScreenAwake() {
  if (wanted) return;
  wanted = true;
  document.addEventListener('visibilitychange', handleVisibility);
  acquire();
}

// Call when leaving the game screen (e.g. back to the home chooser).
export function allowScreenSleep() {
  wanted = false;
  document.removeEventListener('visibilitychange', handleVisibility);
  if (sentinel) {
    sentinel.release().catch(() => {});
    sentinel = null;
  }
}
