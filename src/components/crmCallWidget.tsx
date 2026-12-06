import {createEffect, createMemo, createSignal, For, onCleanup, Show} from 'solid-js';
import {render} from 'solid-js/web';
import classNames from '@helpers/string/classNames';
import {i18n, LangPackKey} from '@lib/langPack';
import Icon from '@components/icon';
import type {CrmPhoneApi} from '@lib/crm/pbxPhone';

import styles from './crmCallWidget.module.scss';

// The browser phone's floating card (see lib/crm/pbxPhone): shown while a
// call rings, is placed or is live, and for an error the agent should read.
// It mounts itself once on the first call and then follows the phone state.

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];

const STATE_KEY: {[state: string]: LangPackKey} = {
  connecting: 'Crm.Call.State.Connecting',
  registered: 'Crm.Call.State.Ended',
  incoming: 'Crm.Call.State.Incoming',
  calling: 'Crm.Call.State.Calling',
  in_call: 'Crm.Call.State.InCall',
  error: 'Crm.Call.State.Error',
  off: 'Crm.Call.State.Ended'
};

function formatClock(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const mm = Math.floor(seconds / 60);
  const ss = seconds % 60;
  return `${mm}:${ss < 10 ? '0' : ''}${ss}`;
}

function CrmCallWidget(props: {phone: CrmPhoneApi}) {
  const {state, call, muted, error, answer, hangup, toggleMute, sendDtmf, dismissError} = props.phone;
  const [now, setNow] = createSignal(Date.now());
  const [keypad, setKeypad] = createSignal(false);
  // Kept on screen for a moment after a call ends, then hidden.
  const [lastCall, setLastCall] = createSignal(call());
  const [visible, setVisible] = createSignal(false);

  const timer = window.setInterval(() => setNow(Date.now()), 1000);
  onCleanup(() => clearInterval(timer));

  let hideTimer: number;
  createEffect(() => {
    const current = call();
    const s = state();
    const live = s === 'incoming' || s === 'calling' || s === 'in_call' || s === 'connecting';
    clearTimeout(hideTimer);
    if(current) setLastCall(current);
    if(live || error()) {
      setVisible(true);
    } else if(visible()) {
      hideTimer = window.setTimeout(() => {
        setVisible(false);
        setKeypad(false);
      }, 4000);
    }
  });

  const errorText = createMemo(() => {
    const e = error();
    if(!e) return '';
    if(e.kind === 'busy') return i18n('Crm.Call.Error.Busy').textContent;
    if(e.kind === 'unavailable') return i18n('Crm.Call.Error.Unavailable').textContent;
    if(e.kind === 'media') return i18n('Crm.Call.Error.Microphone').textContent;
    const base = i18n(e.kind === 'register' ? 'Crm.Call.Error.Register' : 'Crm.Call.Error.Gateway').textContent;
    return e.message ? `${base} (${e.message})` : base;
  });

  const dotClass = () => {
    const s = state();
    if(s === 'error') return styles.error;
    if(s === 'in_call') return styles.live;
    if(s === 'incoming' || s === 'calling' || s === 'connecting') return styles.ringing;
    return '';
  };

  const close = () => {
    if(state() === 'incoming' || state() === 'calling' || state() === 'in_call') return;
    dismissError();
    setVisible(false);
  };

  return (
    <Show when={visible()}>
      <div class={styles.widget} role="dialog" aria-live="polite">
        <div class={styles.head}>
          <span class={classNames(styles.dot, dotClass())} />
          <div class={styles.title}>
            <div class={styles.name}>
              {lastCall()?.name || <span class={styles.number}>{lastCall()?.number || ''}</span>}
            </div>
            <div class={styles.sub}>
              {i18n(STATE_KEY[state()] || 'Crm.Call.State.Ended')}
              <Show when={lastCall()?.name && lastCall()?.number}>
                {' · '}<span class={styles.number}>{lastCall().number}</span>
              </Show>
            </div>
          </div>
          <Show when={state() === 'in_call' && call()?.startedAt}>
            <span class={styles.clock}>{formatClock(now() - call().startedAt)}</span>
          </Show>
          <Show when={state() !== 'incoming' && state() !== 'calling' && state() !== 'in_call'}>
            <button type="button" class={styles.close} onClick={close} aria-label="Close">×</button>
          </Show>
        </div>

        <Show when={errorText()}>
          <div class={styles.error}>{errorText()}</div>
        </Show>

        <Show when={state() === 'incoming'}>
          <div class={styles.actions}>
            <button type="button" class={classNames(styles.btn, styles.answer)} onClick={answer}>
              {Icon('phone')}{i18n('Crm.Call.Answer')}
            </button>
            <button type="button" class={classNames(styles.btn, styles.hangup)} onClick={hangup}>
              {Icon('endcall_filled')}{i18n('Crm.Call.Decline')}
            </button>
          </div>
        </Show>

        <Show when={state() === 'calling' || state() === 'in_call'}>
          <div class={styles.actions}>
            <Show when={state() === 'in_call'}>
              <button
                type="button"
                class={classNames(styles.btn, styles.icon, muted() && styles.active)}
                onClick={toggleMute}
                aria-label={i18n(muted() ? 'Crm.Call.Unmute' : 'Crm.Call.Mute').textContent}
              >
                {Icon(muted() ? 'microphone_crossed' : 'microphone_filled')}
              </button>
              <button
                type="button"
                class={classNames(styles.btn, styles.icon, keypad() && styles.active)}
                onClick={() => setKeypad(!keypad())}
              >
                #
              </button>
            </Show>
            <button type="button" class={classNames(styles.btn, styles.hangup)} onClick={hangup}>
              {Icon('endcall_filled')}{i18n('Crm.Call.Hangup')}
            </button>
          </div>
          <Show when={keypad() && state() === 'in_call'}>
            <div class={styles.keys}>
              <For each={KEYS}>{(key) => (
                <button type="button" onClick={() => sendDtmf(key)}>{key}</button>
              )}</For>
            </div>
          </Show>
        </Show>
      </div>
    </Show>
  );
}

let mounted = false;

export function mountCrmCallWidget(phone: CrmPhoneApi) {
  if(mounted) return;
  mounted = true;
  const container = document.createElement('div');
  container.classList.add('crm-call-widget');
  document.body.append(container);
  render(() => <CrmCallWidget phone={phone} />, container);
}
