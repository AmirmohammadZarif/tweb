import {createSignal, Show} from 'solid-js';
import PopupElement, {createPopup} from '@components/popups/indexTsx';
import I18n, {i18n} from '@lib/langPack';
import type {CrmTicketCloseOptions} from '@lib/crm/types';
import profileStyles from '@components/popups/crmProfileForm.module.scss';
import styles from '@components/popups/crmSecretRequest.module.scss';

export default function showCloseTicketPopup(props: {
  close: (options: CrmTicketCloseOptions) => Promise<boolean>
}) {
  createPopup(() => {
    const [mode, setMode] = createSignal<CrmTicketCloseOptions['close_message_mode']>('standard');
    const [message, setMessage] = createSignal('');
    const [busy, setBusy] = createSignal(false);
    const submit = async() => {
      if(busy() || (mode() === 'custom' && !message().trim())) return false;
      setBusy(true);
      try {
        return await props.close({
          close_message_mode: mode(),
          ...(mode() === 'custom' ? {close_message: message().trim()} : {})
        });
      } finally {
        setBusy(false);
      }
    };

    return (
      <PopupElement class={profileStyles.popup} containerClass={profileStyles.container} show>
        <PopupElement.Header>
          <PopupElement.CloseButton />
          <PopupElement.Title title="Crm.Ticket.CloseTitle" />
        </PopupElement.Header>
        <PopupElement.Body class={profileStyles.body}>
          <p class={profileStyles.intro}>{i18n('Crm.Ticket.CloseHelp')}</p>
          <label class={styles.field}>
            <span class={styles.label}>{i18n('Crm.Ticket.CloseMode')}</span>
            <select class={styles.input} value={mode()} disabled={busy()}
              onChange={(e) => setMode(e.currentTarget.value as CrmTicketCloseOptions['close_message_mode'])}>
              <option value="standard">{i18n('Crm.Ticket.CloseStandard')}</option>
              <option value="silent">{i18n('Crm.Ticket.CloseSilent')}</option>
              <option value="custom">{i18n('Crm.Ticket.CloseCustom')}</option>
            </select>
          </label>
          <Show when={mode() === 'custom'}>
            <label class={styles.field}>
              <span class={styles.label}>{i18n('Crm.Ticket.CloseMessage')}</span>
              <textarea class={styles.input} rows={8} maxLength={4000} dir="auto" required
                disabled={busy()} value={message()} onInput={(e) => setMessage(e.currentTarget.value)} />
            </label>
            <button type="button" class={styles.link} disabled={busy()}
              onClick={() => setMessage(I18n.format('Crm.Ticket.CloseNoResponseMessage', true))}>
              {i18n('Crm.Ticket.CloseNoResponsePreset')}
            </button>
          </Show>
        </PopupElement.Body>
        <PopupElement.Buttons>
          <PopupElement.FooterButton langKey="Cancel" color="secondary" cancel disabled={busy()} />
          <PopupElement.FooterButton langKey="Crm.Ticket.Close" color="primary"
            disabled={busy() || (mode() === 'custom' && !message().trim())} callback={submit} />
        </PopupElement.Buttons>
      </PopupElement>
    );
  });
}
