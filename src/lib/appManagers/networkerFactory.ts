/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import MTPNetworker from '@lib/mtproto/networker';
import App from '@config/app';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import {AppManager} from '@appManagers/manager';
import AccountController from '@lib/accounts/accountController';
import {getPermAuthKeyFields} from '@lib/accounts/constants';
import bytesToHex from '@helpers/bytes/bytesToHex';
import {getEnvironment} from '@environment/utils';
import sessionStorage from '@lib/sessionStorage';

export class NetworkerFactory extends AppManager {
  private networkers: MTPNetworker[] = [];
  public language = navigator.language || App.langPackCode;
  // CRM: operator label folded into initConnection's app_version so this
  // session is attributable to a specific agent across all of the user's devices.
  public agentName: string;
  private customDeviceModel = '';
  public updatesProcessor: (obj: any) => void = null;
  public akStopped = false;

  constructor() {
    super();
    this.name = 'NET-FACTORY';

    // Restore the persisted agent label so reconnections keep tagging the
    // session even before the login card has a chance to set it.
    sessionStorage.get('agent_name').then((agentName) => {
      if(agentName && !this.agentName) {
        this.agentName = agentName;
      }
    }).catch(() => {});
  }

  // Fold the operator's agent label (when set) into the app version string so
  // it shows in the Active Sessions title (app_name + app_version) on every
  // device. The server re-records these initConnection params on each
  // connection init, so this also updates already-logged-in sessions once
  // `connectionInited` is reset (see setAgentName).
  private getAppVersion() {
    const base = App.version + (App.isMainDomain ? ' ' + App.suffix : '');
    return this.agentName ? `${base} · ${this.agentName}` : base;
  }

  protected after() {
    this.rootScope.addEventListener('settings_updated', ({key, settings}) => {
      if(key === 'settings.customDeviceModel') {
        this.setDeviceModel(settings.customDeviceModel);
      }
    });

    return this.appStateManager.getState().then((state) => {
      this.setDeviceModel(state.settings?.customDeviceModel);
    });
  }

  public removeNetworker(networker: MTPNetworker) {
    indexOfAndSplice(this.networkers, networker);
  }

  public setUpdatesProcessor(callback: (obj: any) => void) {
    this.updatesProcessor = callback;
  }

  private getCommonOptions() {
    return {
      timeManager: this.timeManager,
      getInitConnectionParams: () => ({
        id: App.id,
        deviceModel: this.customDeviceModel || getEnvironment().USER_AGENT || 'Unknown UserAgent',
        systemVersion: navigator.platform || 'Unknown Platform',
        version: this.getAppVersion(),
        systemLangCode: navigator.language || 'en',
        langPack: App.langPack,
        langCode: this.language
      }),
      getBaseDcId: () => this.apiManager.getBaseDcId(),
      createLogger: this.createLogger.bind(this)
    };
  }

  public getNetworker(options: Omit<
    ConstructorParameters<typeof MTPNetworker>[0],
    'networkerFactory' | 'timeManager' | 'getBaseDcId' | 'updatesProcessor' | 'getInitConnectionParams'
  >) {
    const networker = new MTPNetworker({
      ...options,
      ...this.getCommonOptions(),
      isForcedStopped: () => this.akStopped,
      updatesProcessor: (obj) => this.updatesProcessor?.(obj),
      onConnectionStatus: (status) => {
        this.rootScope.dispatchEvent('connection_status_change', status);
      },
      onServerSalt: (serverSalt) => {
        // * the salt of the key it talks over, into a slot that keeps that key still: the slots may have moved since
        // * (another worker's sign-out), and another account's would be in this one's
        const {ak, ss} = getPermAuthKeyFields(options.dcId);
        const permAuthKeyHex = bytesToHex(options.permAuthKey.key);
        AccountController.update(this.getAccountNumber(), (data) => {
          return data[ak] === permAuthKeyHex ? {[ss]: bytesToHex(serverSalt)} : undefined;
        });
      }
    });
    this.networkers.push(networker);
    return networker;
  }

  // Keep one-off auth networkers outside the pool so they cannot publish connection status, process updates or persist salts.
  public getHelperNetworker(options: Pick<
    ConstructorParameters<typeof MTPNetworker>[0],
    'dcId' | 'permAuthKey' | 'authKey' | 'serverSalt' | 'onAuthKeyNotFound'
  >) {
    return new MTPNetworker({
      ...options,
      ...this.getCommonOptions(),
      isFileDownload: false,
      isFileUpload: false
    });
  }

  public startAll() {
    if(this.akStopped) {
      const stoppedNetworkers = this.networkers.filter((networker) => networker.isStopped());

      this.akStopped = false;
      this.updatesProcessor && this.updatesProcessor({_: 'new_session_created'});

      for(const networker of stoppedNetworkers) {
        networker.sendPingDelayDisconnect();
        networker.scheduleRequest();
      }
    }
  }

  public stopAll() {
    this.akStopped = true;
  }

  public setLanguage(langCode: string) {
    if(this.language === langCode) {
      return;
    }

    this.language = langCode;
    this.resetConnectionInited();
  }

  /** Only initConnection carries the device's name in Active Sessions, so re-init the client networkers to push it */
  public setDeviceModel(deviceModel: string) {
    deviceModel ||= '';
    if(this.customDeviceModel === deviceModel) {
      return;
    }

    this.customDeviceModel = deviceModel;
    this.resetConnectionInited();
  }

  private resetConnectionInited() {
    for(const networker of this.networkers) {
      if(!networker.isFileNetworker) {
        networker.connectionInited = false;
      }
    }
  }

  // Set the operator/agent label that gets folded into app_version. Resetting
  // connectionInited (like setLanguage) forces the next request to re-run
  // initConnection so the new label reaches the server for this session.
  public setAgentName(agentName: string) {
    agentName = agentName?.trim() || undefined;
    if(this.agentName === agentName) {
      return;
    }

    this.agentName = agentName;
    this.resetConnectionInited();
  }

  public unsetConnectionInited() {
    for(const networker of this.networkers) {
      networker.connectionInited = false;
    }
  }

  public forceReconnectTimeout() {
    for(const networker of this.networkers) {
      networker.forceReconnectTimeout();
    }
  }

  public forceReconnect() {
    for(const networker of this.networkers) {
      if(!networker.isFileNetworker) {
        networker.forceReconnect();
        break;
      }
    }
  }
}
