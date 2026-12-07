import {createEffect, createSignal, For, on, onCleanup, Show} from 'solid-js';
import classNames from '@helpers/string/classNames';
import {i18n, LangPackKey} from '@lib/langPack';
import rootScope from '@lib/rootScope';
import {CrmCallLog, CrmCallLogEntry} from '@lib/crm/types';

// The chat customer's PBX calls, in the profile's shared-media "Calls" tab.
// Same shape as @components/crmContractsPanel: the panel fetches for itself,
// reopening the tab is the refresh. The CRM decides which calls an agent may
// see (their own extension's, or all of them with view_all_ticket).
//
// Recordings come through the CRM as bytes (the PBX credentials never reach
// the browser) and play from an object URL, one at a time.

const STATUS_LABEL: Record<NonNullable<CrmCallLogEntry['status']>, LangPackKey> = {
  ringing: 'Crm.Calls.Status.Ringing',
  in_progress: 'Crm.Calls.Status.InProgress',
  completed: 'Crm.Calls.Status.Completed',
  missed: 'Crm.Calls.Status.Missed',
  no_answer: 'Crm.Calls.Status.NoAnswer',
  busy: 'Crm.Calls.Status.Busy',
  failed: 'Crm.Calls.Status.Failed'
};

const EMPTY: CrmCallLog = {enabled: false, calls: []};

function formatWhen(iso: string | null) {
  if(!iso) return '';
  const date = new Date(iso);
  if(isNaN(date.getTime())) return '';
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function formatTalk(seconds: number | null) {
  if(seconds === null || seconds === undefined) return '';
  return Math.floor(seconds / 60) + ':' + ('' + (seconds % 60)).padStart(2, '0');
}

export default function CrmCallsPanel(props: {
  peerId: PeerId,
  class?: string,
  onCountChange?: (count: number) => void
}) {
  const [log, setLog] = createSignal<CrmCallLog>(EMPTY);
  const [loading, setLoading] = createSignal(false);
  // The call whose recording is loading or playing, and its audio.
  const [playing, setPlaying] = createSignal<{id: number, url?: string, failed?: boolean}>();

  let generation = 0;
  let audioUrl: string;
  const releaseAudio = () => {
    if(audioUrl) URL.revokeObjectURL(audioUrl);
    audioUrl = undefined;
  };
  onCleanup(releaseAudio);

  createEffect(on(() => props.peerId, (peerId) => {
    const current = ++generation;
    setLog(EMPTY);
    releaseAudio();
    setPlaying(undefined);

    if(!peerId?.isUser()) {
      props.onCountChange?.(0);
      return;
    }

    setLoading(true);
    rootScope.managers.appCrmManager.getCallLog('' + peerId.toUserId())
    .then((result) => {
      if(generation !== current) return;
      setLog(result);
      props.onCountChange?.(result.calls.length);
    })
    .finally(() => {
      if(generation === current) setLoading(false);
    });
  }));

  const play = async(call: CrmCallLogEntry) => {
    if(playing()?.id === call.id) return;
    releaseAudio();
    setPlaying({id: call.id});

    const current = generation;
    const bytes = await rootScope.managers.appCrmManager.getCallRecording('' + props.peerId.toUserId(), call.id);
    if(generation !== current || playing()?.id !== call.id) return;

    if(!bytes) {
      setPlaying({id: call.id, failed: true});
      return;
    }

    audioUrl = URL.createObjectURL(new Blob([bytes]));
    setPlaying({id: call.id, url: audioUrl});
  };

  const empty = () => {
    if(loading()) return i18n('Crm.Calls.Loading');
    return i18n('Crm.Calls.None');
  };

  return (
    <div class={classNames('crm-calls', props.class)}>
      <Show
        when={log().calls.length}
        fallback={<div class="crm-calls-empty">{empty()}</div>}
      >
        <div class="crm-calls-list">
          <For each={log().calls}>{(call) => (
            <div class={classNames('crm-calls-item', call.status && 'crm-calls-item--' + call.status)}>
              <div class="crm-calls-item-head">
                <span class="crm-calls-direction">
                  {i18n(call.direction === 'inbound' ? 'Crm.Calls.Inbound' : 'Crm.Calls.Outbound')}
                </span>
                <Show when={call.status}>
                  <span class={classNames('crm-calls-badge', 'crm-calls-badge--' + call.status)}>
                    {i18n(STATUS_LABEL[call.status])}
                  </span>
                </Show>
              </div>

              <div class="crm-calls-item-meta">
                <span dir="ltr">{formatWhen(call.started_at)}</span>
                <Show when={call.billsec !== null}>
                  <span dir="ltr">{formatTalk(call.billsec)}</span>
                </Show>
                <Show when={call.number}>
                  <span dir="ltr">{call.number}</span>
                </Show>
              </div>

              <Show when={call.agent}>
                <div class="crm-calls-item-agent">{call.agent}</div>
              </Show>

              <Show when={call.has_recording}>
                <Show
                  when={playing()?.id === call.id}
                  fallback={
                    <button class="crm-calls-play" onClick={() => play(call)}>
                      {i18n('Crm.Calls.PlayRecording')}
                    </button>
                  }
                >
                  <Show
                    when={playing()?.url}
                    fallback={
                      <div class="crm-calls-recording-state">
                        {i18n(playing()?.failed ? 'Crm.Calls.RecordingFailed' : 'Crm.Calls.RecordingLoading')}
                      </div>
                    }
                  >
                    <audio class="crm-calls-audio" controls autoplay src={playing().url} />
                  </Show>
                </Show>
              </Show>
            </div>
          )}</For>
        </div>
      </Show>
    </div>
  );
}
