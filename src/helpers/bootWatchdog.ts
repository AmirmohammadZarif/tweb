/**
 * Boot watchdog + one-shot guarded recovery.
 *
 * The installed PWA can relaunch into a permanent white screen: the app shell
 * (`#page-chats`) stays `display: none` until very late in boot, and several
 * boot-critical `await`s (SharedWorker `invoke('isLocked')` / `sendAllStates`,
 * the `bootstrapIm` dynamic import) have no timeout or fallback. A wedged
 * SharedWorker that survived the previous session, or a stale `index.html`
 * pointing at a hashed bundle that no longer exists, leaves those promises
 * pending forever and the UI never mounts.
 *
 * This watchdog fires when boot makes no progress for a while (or throws) and
 * performs a graduated, loop-guarded recovery instead of leaving the user on a
 * blank page:
 *   attempt 0 → drop the service worker's asset cache + unregister service
 *               workers, then reload (fixes stale HTML/JS and a broken or
 *               uncontrolled service worker)
 *   attempt 1 → reload with `?noSharedWorker=1` (bypasses a wedged SharedWorker)
 *   attempt ≥2 → show a minimal, self-contained error screen with manual
 *               recovery actions (never auto-loop forever)
 *
 * The attempt counter lives in `window.sessionStorage` so it survives the
 * recovery reloads but resets on a fresh app launch; `bootSucceeded()` also
 * resets it so a transient stall that recovers doesn't poison later boots.
 *
 * Two properties matter for not making things worse. The timeout is generous
 * and is pushed forward at every boot milestone, because the failure mode we
 * are guarding against is an *infinite* wait, not a slow one — and misfiring on
 * a slow cold start used to guarantee the next boot was slower still. And the
 * automatic recovery only drops `cachedAssets` (the compiled JS/CSS the service
 * worker caches), never the user's media caches: wiping `cachedFiles` and the
 * stream-chunk stores forces a full re-download of everything the user had
 * already cached, which cannot fix a boot hang and makes the retry heavier.
 */

// The recovery screen and cache clearing live in the inline boot guard in
// index.html, which has to work before any bundle loads; this module drives
// it once the entry is running.
declare global {
  interface Window {
    bootGuard?: {
      started(): void,
      succeeded(): void,
      showError(reason: string): void,
      clearCaches(names?: string[]): Promise<unknown>
    };
  }
}

const DEFAULT_TIMEOUT = 60000;

// Mirrors CACHE_ASSETS_NAME in @lib/serviceWorker/cache — inlined rather than
// imported so this module stays dependency-free and safe to load first.
const ASSETS_CACHE_NAME = 'cachedAssets';
const ATTEMPTS_KEY = 'boot_recovery_attempts';
const MAX_AUTO_RECOVERIES = 2;

let timeout: ReturnType<typeof setTimeout>;
let timeoutMs = DEFAULT_TIMEOUT;
let finished = false;

function getAttempts(): number {
  try {
    return parseInt(window.sessionStorage.getItem(ATTEMPTS_KEY)) || 0;
  } catch(err) {
    return 0;
  }
}

function setAttempts(n: number) {
  try {
    if(n) window.sessionStorage.setItem(ATTEMPTS_KEY, '' + n);
    else window.sessionStorage.removeItem(ATTEMPTS_KEY);
  } catch(err) {}
}

export function startBootWatchdog(ms = DEFAULT_TIMEOUT) {
  // the entry module is running, so the inline guard in index.html hands over
  window.bootGuard?.started();
  timeoutMs = ms;
  finished = false;
  arm();
}

function arm() {
  clearTimeout(timeout);
  timeout = setTimeout(() => onBootStall('timeout'), timeoutMs);
}

/**
 * Push the deadline forward — call after each boot milestone so a slow but
 * progressing boot (e.g. first install on a slow network) is never mistaken
 * for a hang; only a genuinely stuck phase trips the watchdog.
 */
export function bootProgress() {
  if(finished) return;
  arm();
}

export function bootSucceeded() {
  if(finished) return;
  finished = true;
  clearTimeout(timeout);
  setAttempts(0);
  window.bootGuard?.succeeded();
}

export function onBootStall(reason: string) {
  if(finished) return;
  finished = true;
  clearTimeout(timeout);
  recover(reason);
}

/**
 * Automatic recovery: everything that can plausibly hold a stale *app bundle*,
 * and nothing else. The user's downloaded media stays put.
 */
function clearAssetCacheAndServiceWorkers() {
  return window.bootGuard?.clearCaches([ASSETS_CACHE_NAME]);
}

function reload() {
  location.reload();
}

function reloadWithNoSharedWorker() {
  try {
    const url = new URL(location.href);
    url.searchParams.set('noSharedWorker', '1');
    location.replace(url.toString());
  } catch(err) {
    reload();
  }
}

async function recover(reason: string) {
  console.error('[bootWatchdog] boot stalled, recovering. reason:', reason);

  const attempts = getAttempts();
  if(attempts >= MAX_AUTO_RECOVERIES) {
    window.bootGuard?.showError(reason);
    return;
  }

  setAttempts(attempts + 1);

  try {
    if(attempts === 0) {
      await clearAssetCacheAndServiceWorkers();
      reload();
    } else {
      reloadWithNoSharedWorker();
    }
  } catch(err) {
    reload();
  }
}
