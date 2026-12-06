import {createRoot, createSignal} from 'solid-js';
import type JanusType from 'janus-gateway';
import type {JanusJS} from 'janus-gateway';
import rootScope from '@lib/rootScope';
import {hotListen} from '@helpers/hotModule';
import {CrmPbxSession, CrmPbxUnavailableReason} from '@lib/crm/types';

// The agent's browser phone in tweb: the same thing the CRM panel's call bar
// runs (resources/js/pbx-phone.js), a small state machine over the Janus SIP
// plugin. The CRM hands out the session (Janus URL + signed token, TURN, the
// agent's own SIP extension and password); the browser registers to the PBX
// through Janus as that extension and places the call itself, so the CRM
// never sees the audio and the PBX logs the call like one from Zoiper.
//
// It registers only when the agent dials and lets go again after a short
// idle spell: a registration left up would also ring here for every incoming
// call meant for the panel or Zoiper on the same extension.
//
// States: off → connecting → registered ⇄ incoming / calling → in_call → registered
//                          ↘ error

export type CrmPhoneState = 'off' | 'connecting' | 'registered' | 'incoming' | 'calling' | 'in_call' | 'error';

export type CrmPhoneCall = {
  number: string,
  name?: string,
  direction: 'inbound' | 'outbound',
  /** ms timestamp the other side answered; undefined while ringing. */
  startedAt?: number
};

export type CrmPhoneError = {
  kind: 'unavailable' | 'gateway' | 'register' | 'media' | 'busy',
  message?: string,
  reason?: CrmPbxUnavailableReason
};

/** Let the registration go after this long with no call. */
const IDLE_MS = 3 * 60e3;
/** Give up on bringing the phone up after this long. */
const CONNECT_TIMEOUT_MS = 20e3;
/** Re-fetch credentials this long before they expire. */
const EXPIRY_MARGIN_MS = 5 * 60e3;

const LIVE: CrmPhoneState[] = ['incoming', 'calling', 'in_call'];

const [state, setState] = createRoot(() => createSignal<CrmPhoneState>('off'));
const [call, setCall] = createRoot(() => createSignal<CrmPhoneCall>());
const [muted, setMuted] = createRoot(() => createSignal(false));
const [error, setError] = createRoot(() => createSignal<CrmPhoneError>());

let Janus: typeof JanusType;
let janus: JanusType;
let sip: JanusJS.PluginHandle;
let session: CrmPbxSession;
let audio: HTMLAudioElement;
let pendingOffer: JanusJS.JSEP;
let idleTimer: number;
let destroyed = false;
// Bumped by every teardown: a Janus session or handle from before it may still
// report "destroyed" or "unregistered" late, and must not touch the new one.
let generation = 0;
let connecting: Promise<boolean>;
let resolveRegistered: (ok: boolean) => void;

function set(next: CrmPhoneState) {
  setState(next);
  if(LIVE.includes(next)) {
    clearTimeout(idleTimer);
    void mountWidget();
  } else if(next === 'registered') {
    scheduleIdle();
  }
}

function fail(kind: CrmPhoneError['kind'], message?: string) {
  setError({kind, message});
  resolveRegistered?.(false);
  resolveRegistered = undefined;
  teardown();
  setState('error');
  void mountWidget();
}

function scheduleIdle() {
  clearTimeout(idleTimer);
  idleTimer = window.setTimeout(() => {
    if(!LIVE.includes(state())) shutdown();
  }, IDLE_MS);
}

/** What the widget drives; handed over at mount so it never imports this module. */
export type CrmPhoneApi = typeof phoneApi;

function mountWidget() {
  return import('@components/crmCallWidget').then((m) => m.mountCrmCallWidget(phoneApi));
}

async function loadJanus() {
  if(Janus) return;
  const [{default: lib}, {default: adapter}] = await Promise.all([
    import('janus-gateway/npm/src/janus.js'),
    import('webrtc-adapter')
  ]);
  await new Promise<void>((resolve) => lib.init({
    // The .d.ts types these as a const enum it does not export.
    debug: ['error', 'warn'] as unknown as JanusJS.InitOptions['debug'],
    dependencies: lib.useDefaultDependencies({adapter}),
    callback: () => resolve()
  }));
  Janus = lib;
}

/** Bring the phone up (fetch a session, connect, register). Resolves true once registered. */
function connect(): Promise<boolean> {
  if(state() === 'registered' && session && session.expires_at * 1000 - Date.now() > EXPIRY_MARGIN_MS) {
    return Promise.resolve(true);
  }
  if(connecting) return connecting;
  if(state() === 'registered') teardown(); // credentials about to expire: start over

  destroyed = false;
  setError(undefined);
  set('connecting');

  connecting = (async() => {
    const result = await rootScope.managers.appCrmManager.getPbxSession();
    if(!result?.session) {
      setError({kind: 'unavailable', reason: result?.reason});
      setState(result ? 'off' : 'error');
      if(!result) void mountWidget();
      return false;
    }
    session = result.session;

    try {
      await loadJanus();
    } catch(err) {
      fail('gateway', String(err));
      return false;
    }

    const registered = new Promise<boolean>((resolve) => resolveRegistered = resolve);
    const timeout = window.setTimeout(() => {
      if(state() === 'connecting') fail('gateway', 'timeout');
    }, CONNECT_TIMEOUT_MS);

    const gen = generation;
    const current = () => gen === generation;
    janus = new Janus({
      server: session.janus_url,
      token: session.janus_token,
      iceServers: session.ice_servers,
      success: () => current() && attachSip(gen),
      error: (err: any) => current() && fail('gateway', String(err)),
      destroyed: () => {
        if(current() && !destroyed) fail('gateway', 'session destroyed');
      }
    });

    const ok = await registered;
    clearTimeout(timeout);
    return ok;
  })().finally(() => connecting = undefined);

  return connecting;
}

function attachSip(gen: number) {
  const current = () => gen === generation;
  janus.attach({
    plugin: 'janus.plugin.sip',
    opaqueId: 'tweb-' + session.sip.username,
    success: (handle) => {
      if(!current()) return;
      sip = handle;
      sip.send({
        message: {
          request: 'register',
          username: session.sip.uri,
          authuser: session.sip.username,
          secret: session.sip.secret,
          display_name: session.sip.display_name,
          proxy: session.sip.proxy,
          register: true,
          refresh: false
        }
      });
    },
    error: (err) => current() && fail('gateway', String(err)),
    onmessage: (msg, jsep) => current() && onMessage(msg, jsep),
    onremotetrack: (track, mid, on) => current() && onRemoteTrack(track, mid, on),
    oncleanup: () => current() && detachAudio()
  });
}

function onMessage(msg: JanusJS.Message, jsep?: JanusJS.JSEP) {
  if(msg.error) {
    fail('gateway', String(msg.error));
    return;
  }

  const result = (msg.result || {}) as {event?: string, code?: number, reason?: string, username?: string, displayname?: string};
  switch(result.event) {
    case 'registered':
      set('registered');
      resolveRegistered?.(true);
      resolveRegistered = undefined;
      break;
    case 'registration_failed':
      fail('register', `${result.code || ''} ${result.reason || ''}`.trim());
      break;
    case 'unregistered':
      if(!destroyed) fail('register', 'unregistered by the PBX');
      break;
    case 'incomingcall': {
      pendingOffer = jsep;
      const number = (result.username || '').replace(/^sip:/, '').split('@')[0].replace(/^"|"$/g, '');
      setCall({number, name: result.displayname || undefined, direction: 'inbound'});
      set('incoming');
      break;
    }
    case 'accepted':
      if(jsep) sip.handleRemoteJsep({jsep});
      setCall((current) => current && {...current, startedAt: Date.now()});
      set('in_call');
      break;
    case 'progress':
      if(jsep) sip.handleRemoteJsep({jsep});
      break;
    case 'hangup':
      endCall();
      break;
    default:
      break;
  }
}

function onRemoteTrack(track: MediaStreamTrack, _mid: string, on: boolean) {
  if(track.kind !== 'audio') return;
  if(!on) {
    detachAudio();
    return;
  }
  if(!audio) {
    audio = document.createElement('audio');
    audio.autoplay = true;
    audio.setAttribute('playsinline', '');
    audio.style.display = 'none';
    document.body.append(audio);
  }
  Janus.attachMediaStream(audio, new MediaStream([track]));
}

function detachAudio() {
  if(audio) audio.srcObject = null;
}

function endCall() {
  pendingOffer = undefined;
  setMuted(false);
  detachAudio();
  setCall(undefined);
  if(sip && state() !== 'error') set('registered');
}

function teardown() {
  destroyed = true;
  generation++;
  clearTimeout(idleTimer);
  try {
    sip?.send({message: {request: 'unregister'}});
  } catch{}
  try {
    janus?.destroy({unload: true});
  } catch{}
  janus = undefined;
  sip = undefined;
  session = undefined;
  pendingOffer = undefined;
  detachAudio();
  setCall(undefined);
  setMuted(false);
}

/** Let go of the registration (idle, sign-out, page close). */
export function shutdown() {
  teardown();
  setState('off');
}

/**
 * Call a number (any shape the CRM accepts; it should already be the dialable
 * form, 0912…). Brings the phone up first when it is off. Resolves false when
 * the call could not be placed; the reason is in `error()`.
 */
export async function dial(number: string, name?: string): Promise<boolean> {
  const target = ('' + number).replace(/[^\d*#+]/g, '');
  if(!target) return false;

  if(LIVE.includes(state())) {
    setError({kind: 'busy'});
    void mountWidget();
    return false;
  }

  setCall({number: target, name, direction: 'outbound'});
  void mountWidget();

  if(!(await connect()) || !sip) {
    setCall(undefined);
    return false;
  }

  setError(undefined);
  set('calling');
  const domain = session.sip.uri.split('@')[1];
  sip.createOffer({
    tracks: [{type: 'audio', capture: true, recv: true}],
    success: (jsep) => sip.send({message: {request: 'call', uri: `sip:${target}@${domain}`}, jsep}),
    error: (err: any) => {
      setError({kind: 'media', message: err?.message || String(err)});
      endCall();
    }
  });
  return true;
}

export function answer() {
  if(state() !== 'incoming' || !pendingOffer) return;
  const jsep = pendingOffer;
  sip.createAnswer({
    jsep,
    tracks: [{type: 'audio', capture: true, recv: true}],
    success: (reply) => sip.send({message: {request: 'accept'}, jsep: reply}),
    error: (err: any) => {
      setError({kind: 'media', message: err?.message || String(err)});
      sip.send({message: {request: 'decline', code: 488}});
      endCall();
    }
  });
}

export function hangup() {
  if(!sip) return;
  if(state() === 'incoming') {
    sip.send({message: {request: 'decline', code: 486}});
  } else if(state() === 'calling' || state() === 'in_call') {
    sip.send({message: {request: 'hangup'}});
  } else {
    return;
  }
  // Janus answers with a hangup event; end locally too in case it never comes.
  window.setTimeout(() => {
    if(LIVE.includes(state())) endCall();
  }, 3000);
}

export function toggleMute() {
  if(!sip || state() !== 'in_call') return;
  const next = !muted();
  next ? sip.muteAudio() : sip.unmuteAudio();
  setMuted(next);
}

export function sendDtmf(tone: string) {
  if(state() !== 'in_call' || !sip) return;
  sip.dtmf({dtmf: {tones: tone, duration: 100, gap: 50}});
}

export function dismissError() {
  setError(undefined);
  if(state() === 'error') setState('off');
}

const phoneApi = {
  state,
  call,
  muted,
  error,
  answer: () => answer(),
  hangup: () => hangup(),
  toggleMute: () => toggleMute(),
  sendDtmf: (tone: string) => sendDtmf(tone),
  dismissError: () => dismissError()
};

export const useCrmPhoneState = () => state;
export const useCrmPhoneCall = () => call;
export const useCrmPhoneMuted = () => muted;
export const useCrmPhoneError = () => error;

// A registration must not outlive the page or the CRM sign-in.
if(typeof window !== 'undefined') {
  hotListen(import.meta.hot, window, 'pagehide', () => {
    if(state() !== 'off') teardown();
  });
}
hotListen(import.meta.hot, rootScope, 'crm_auth_required', () => {
  if(state() !== 'off') shutdown();
});
