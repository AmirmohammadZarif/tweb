import {createResource, createSignal, For, Show} from 'solid-js';
import PopupElement, {createPopup, usePopupContext} from '@components/popups/indexTsx';
import {I18nTsx} from '@helpers/solid/i18n';
import {i18n, LangPackKey} from '@lib/langPack';
import rootScope from '@lib/rootScope';
import {toastNew} from '@components/toast';
import classNames from '@helpers/string/classNames';
import useIsCrmSuperAdmin from '@stores/crmRole';
import {CrmCustomerPhone} from '@lib/crm/types';
import {extractPhoneNumbers, PhoneCandidate, toDialableNumber} from '@lib/crm/phoneNumbers';
import {dial} from '@lib/crm/pbxPhone';

import profileStyles from './crmProfileForm.module.scss';
import styles from './crmCall.module.scss';

// "Call customer" from tweb, over the agent's browser phone (lib/crm/pbxPhone).
//
// The customer's number on file is called as is. When the CRM has none (a
// ghost created from a Telegram message, or a number the PBX cannot dial),
// the agent can type one, pick one found in the text they selected, and
// either save it as the customer's contact number and call, or just call.
// Any other number can always be dialled from the second field; that one is
// never saved.

type Props = {
  peerId: PeerId,
  /** Numbers found in the text the agent picked (a selection or a message). */
  candidates?: PhoneCandidate[]
};

type Suggestion = PhoneCandidate & {source: 'message' | 'telegram'};

const SOURCE_LABEL: Record<Suggestion['source'], LangPackKey> = {
  message: 'Crm.Call.Found.Message',
  telegram: 'Crm.Call.Found.Telegram'
};

async function loadSuggestions(peerId: PeerId, candidates: PhoneCandidate[]): Promise<Suggestion[]> {
  const list: Suggestion[] = candidates.map((c) => ({...c, source: 'message'}));
  // The Telegram account's own number, when the customer shares it. Phone
  // numbers are a super-admin extra in this client, so only they see it.
  if(useIsCrmSuperAdmin()()) {
    const user = await rootScope.managers.appUsersManager.getUser(peerId.toUserId());
    const fromTelegram = user?.phone && extractPhoneNumbers('+' + user.phone)[0];
    if(fromTelegram && !list.some((c) => c.dialable === fromTelegram.dialable)) {
      list.push({...fromTelegram, source: 'telegram'});
    }
  }
  return list;
}

/** Number chips, grouped under where each number was found. */
function SuggestionGroups(props: {list: Suggestion[], selected?: string, onPick: (candidate: Suggestion) => void}) {
  const sources = () => (Object.keys(SOURCE_LABEL) as Suggestion['source'][])
  .filter((source) => props.list.some((c) => c.source === source));
  return (
    <For each={sources()}>{(source) => (
      <>
        <p class={styles.hint}>{i18n(SOURCE_LABEL[source])}</p>
        <div class={styles.chips}>
          <For each={props.list.filter((c) => c.source === source)}>{(candidate) => (
            <button
              type="button"
              class={classNames(styles.chip, props.selected === candidate.dialable && styles.selected)}
              onClick={() => props.onPick(candidate)}
            >
              {candidate.raw}
            </button>
          )}</For>
        </div>
      </>
    )}</For>
  );
}

function CallBody(props: Props & {phone: CrmCustomerPhone | undefined, loading: boolean, chatId: string, refetch: () => void}) {
  const popup = usePopupContext();
  const [suggestions] = createResource(() => loadSuggestions(props.peerId, props.candidates || []));
  const [typed, setTyped] = createSignal<string>();
  const [other, setOther] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal('');

  const contact = () => typed() ?? suggestions()?.[0]?.raw ?? '';
  const contactDialable = () => toDialableNumber(contact());
  const name = () => props.phone?.name;

  const call = async(number: string) => {
    popup.hide();
    if(!(await dial(number, name()))) return;
  };

  const saveAndCall = async() => {
    const number = contactDialable();
    if(!number) return;
    setBusy(true);
    setError('');
    const result = await rootScope.managers.appCrmManager.assignCustomerPhone(props.chatId, contact());
    setBusy(false);
    if('phone' in result) {
      toastNew({langPackKey: 'Crm.Call.Saved'});
      void call(result.phone.dialable || number);
      return;
    }
    if(result.error === 'already_set') {
      props.refetch();
    }
    setError(result.message || i18n(result.error === 'taken' ? 'Crm.Call.Error.Taken' : 'Crm.Call.Error.SaveFailed').textContent);
  };

  const canSave = () => props.phone?.has_customer && !props.phone?.has_valid_number;

  return (
    <>
      <div class={styles.section}>
        <h4 class={styles.heading}>{i18n('Crm.Call.CustomerNumber')}</h4>
        <Show when={!props.loading} fallback={<p class={styles.notice}>{i18n('Crm.Call.Loading')}</p>}>
          <Show
            when={props.phone?.has_valid_number}
            fallback={
              <>
                <p class={styles.notice}>
                  {i18n(props.phone ? (props.phone.has_customer ? 'Crm.Call.NoNumber' : 'Crm.Call.NoCustomer') : 'Crm.Call.CheckFailed')}
                </p>
                <SuggestionGroups
                  list={suggestions() || []}
                  selected={contactDialable()}
                  onPick={(candidate) => setTyped(candidate.raw)}
                />
                <input
                  class={styles.input}
                  type="tel"
                  inputMode="tel"
                  placeholder="0912 345 6789"
                  value={contact()}
                  onInput={(e) => setTyped(e.currentTarget.value)}
                />
                <Show when={contact() && !contactDialable()}>
                  <p class={styles.error}>{i18n('Crm.Call.Error.Invalid')}</p>
                </Show>
                <Show when={error()}>
                  <p class={styles.error}>{error()}</p>
                </Show>
                <div class={styles.row}>
                  <Show when={canSave()}>
                    <button
                      type="button"
                      class={classNames(styles.btn, styles.primary)}
                      disabled={busy() || !contactDialable()}
                      onClick={saveAndCall}
                    >
                      {i18n('Crm.Call.SaveAndCall')}
                    </button>
                  </Show>
                  <button
                    type="button"
                    class={classNames(styles.btn, !canSave() && styles.primary)}
                    disabled={busy() || !contactDialable()}
                    onClick={() => call(contactDialable())}
                  >
                    {i18n('Crm.Call.CallOnly')}
                  </button>
                </div>
                <p class={styles.hint}>{i18n('Crm.Call.SelectionHint')}</p>
              </>
            }
          >
            <div class={styles.current}>
              <span class={styles.number}>{props.phone.dialable}</span>
              <button
                type="button"
                class={classNames(styles.btn, styles.primary)}
                style={{flex: '0 0 auto'}}
                onClick={() => call(props.phone.dialable)}
              >
                {i18n('Crm.Call.Call')}
              </button>
            </div>
            <SuggestionGroups
              list={(suggestions() || []).filter((c) => c.dialable !== props.phone.dialable)}
              onPick={(candidate) => call(candidate.dialable)}
            />
          </Show>
        </Show>
      </div>

      <div class={styles.divider} />

      <div class={styles.section}>
        <h4 class={styles.heading}>{i18n('Crm.Call.OtherNumber')}</h4>
        <div class={styles.row}>
          <input
            class={styles.input}
            type="tel"
            inputMode="tel"
            placeholder="0912 345 6789"
            value={other()}
            onInput={(e) => setOther(e.currentTarget.value)}
            onKeyDown={(e) => {
              if(e.key === 'Enter' && toDialableNumber(other())) void call(toDialableNumber(other()));
            }}
          />
          <button
            type="button"
            class={classNames(styles.btn, styles.primary)}
            style={{flex: '0 0 auto'}}
            disabled={!toDialableNumber(other()) && !/^\d{2,7}$/.test(other().trim())}
            onClick={() => call(toDialableNumber(other()) || other().trim())}
          >
            {i18n('Crm.Call.Call')}
          </button>
        </div>
        <p class={styles.hint}>{i18n('Crm.Call.OtherNumberHint')}</p>
      </div>
    </>
  );
}

export default function showCrmCallPopup(props: Props) {
  const chatId = '' + props.peerId.toUserId();

  createPopup(() => {
    const [phone, {refetch}] = createResource(() => rootScope.managers.appCrmManager.getCustomerPhone(chatId));

    return (
      <PopupElement class={profileStyles.popup} containerClass={profileStyles.container} show>
        <PopupElement.Header>
          <PopupElement.CloseButton />
          <PopupElement.Title><I18nTsx key="Crm.Call.Title" /></PopupElement.Title>
        </PopupElement.Header>

        <PopupElement.Body class={profileStyles.body}>
          <CallBody
            {...props}
            chatId={chatId}
            phone={phone()}
            loading={phone.loading}
            refetch={refetch}
          />
        </PopupElement.Body>
      </PopupElement>
    );
  });
}
