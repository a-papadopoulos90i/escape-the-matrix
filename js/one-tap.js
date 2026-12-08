// Google One Tap: a visitor who is signed in to Google in this browser is offered "Continue as Andreas"
// as soon as Levelix opens, without pressing anything first. Someone who has already used it here is
// signed straight back in, with no click (when Google finds one such account; with several, it asks).
// It only hands over Google's ID token; auth.js signs in with it. Without Google's script (offline, blocked)
// nothing happens and the ordinary sign-in button is there as always.
const SCRIPT = 'https://accounts.google.com/gsi/client';
const ASK_KEY = 'levelix:oneTapAsk'; // set when the person signs out or deletes the account, until the next sign-in

/** The person chose to leave: next time One Tap offers the account and waits, it never signs in by itself. */
export function askNextTime() {
  try {
    localStorage.setItem(ASK_KEY, '1');
  } catch {
    /* storage blocked: the browser is told below */
  }
  navigator.credentials?.preventSilentAccess?.().catch(() => {});
}

/** Signed in again, by any method: One Tap may sign this browser in by itself from now on. */
export function welcomeBack() {
  try {
    localStorage.removeItem(ASK_KEY);
  } catch {
    /* storage blocked */
  }
}

function mustAsk() {
  try {
    return localStorage.getItem(ASK_KEY) === '1';
  } catch {
    return true; // cannot tell whether they signed out on purpose: ask
  }
}

/** Loads Google's script once; resolves to google.accounts.id, or null when it cannot load. */
export function loadGoogleId() {
  const ready = () => window.google?.accounts?.id ?? null;
  if (ready()) return Promise.resolve(ready());
  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = SCRIPT;
    script.async = true;
    script.onload = () => resolve(ready());
    script.onerror = () => resolve(null);
    document.head.append(script);
  });
}

/** One page's One Tap: offer(onToken) shows it once; stop() takes it away (signed in some other way). */
export function createOneTap({ clientId, load = loadGoogleId }) {
  let stopped = false;
  let google = null;
  return {
    async offer(onToken) {
      if (!clientId || stopped) return;
      google = await load();
      if (!google || stopped) return; // signed in while the script was loading
      google.initialize({
        client_id: clientId,
        callback: ({ credential }) => credential && !stopped && onToken(credential),
        auto_select: !mustAsk(),
        cancel_on_tap_outside: false, // a click on the planner is not a "no"
        context: 'signin',
        itp_support: true, // Safari and Firefox too
        use_fedcm_for_prompt: true,
      });
      google.prompt();
    },
    stop() {
      stopped = true;
      google?.cancel();
    },
  };
}
