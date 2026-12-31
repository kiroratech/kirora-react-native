import { EMPTY_STATE, type KiroraBackend, type KiroraState } from './backend';
import { KiroraApiError, KiroraError, UserTokenError } from './errors';
import { isPlainObject, isThenable, jsonSnapshot, NotJsonError } from './json';
import { writeError } from './log';
import { NativeInApp, type NativeInAppModule, type NativeInAppOptions } from './NativeInApp';
import type {
  AuthenticationFailureReason,
  BeforeSendEvent,
  KiroraOptions,
  NotificationData,
  PushPermission,
  PushStatus
} from './types';
import { SDK_VERSION } from './version';

/** The methods of the `KiroraSdk` native module: `android/src/main/java/io/kirora/reactnative`, `ios/`. */
export interface NativeKiroraModule extends NativeInAppModule {
  /** Answers whether tracking is allowed now: a remembered choice, or the default. */
  configure(options: NativeOptions): Promise<{ trackingConsent?: boolean } | null | void>;
  identify(token: string | null): Promise<void>;
  logout(): Promise<void>;
  /**
   * `propertiesJson`: the event as the app recorded it, only for in-app messages to match on the
   * device. `storedPropertiesJson`: the event as `beforeSend` left it, to store and send. When it is
   * null, nothing is stored.
   */
  track(name: string, propertiesJson: string, storedPropertiesJson: string | null): void;
  trackScreenView(name: string, storedPropertiesJson: string | null): void;
  setTrackingConsent(granted: boolean): void;
  /** Resolves once Kirora recorded it; rejects like `identify`. */
  setPushConsent(granted: boolean): Promise<void>;
  requestPushPermission(): Promise<PushPermission>;
  flush(): Promise<void>;
  /** Null when there is no client, or its state can't be read. */
  getState(): Promise<KiroraState | null>;
  onNewPushToken(token: string): void;
  onPushRegistered(installationId: string): void;
  getPushStatus(): Promise<PushStatus>;
  setPushEnabled(enabled: boolean): Promise<void>;
  destroy(): void;
  /** Answers a `KiroraTokenRequest` event: a token, or an error message when `fetchUserToken` failed. */
  resolveToken(requestId: string, token: string | null, error: string | null): void;
  /**
   * Answers a `KiroraForegroundNotification` event (show the push, or hold it back) or a
   * `KiroraDeepLink` event (whether the app opened the link itself).
   */
  resolveAnswer(requestId: string, answer: boolean): void;
  /** Starts (or stops) `KiroraNotificationClicked` / `KiroraNotificationReceived` events; taps that arrived earlier follow at once. */
  setNotificationEvents(clicked: boolean, received: boolean): void;
  addListener(eventName: string): void;
  removeListeners(count: number): void;
}

export interface NativeOptions extends NativeInAppOptions {
  clientKey: string;
  apiUrl: string;
  push: boolean;
  pushAppId: string | null;
  requireTrackingConsent: boolean;
  trackSessions: boolean;
  trackAppLifecycle: boolean;
  logLevel: string;
  hasTokenProvider: boolean;
  hasAuthenticationFailedHandler: boolean;
  smallIcon: string | null;
  accentColor: string | null;
  defaultChannelId: string | null;
  defaultChannelName: string | null;
  hasForegroundHandler: boolean;
  hasDeepLinkHandler: boolean;
  linkSchemes: string[];
  /** This package's version, sent as `Kirora-SDK: kirora-react-native/<version>`. */
  sdkVersion: string;
}

export interface NativeEventEmitterLike {
  addListener(eventName: string, listener: (event: any) => void): { remove(): void };
}

const TOKEN_REQUEST_EVENT = 'KiroraTokenRequest';
const FOREGROUND_EVENT = 'KiroraForegroundNotification';
const CLICKED_EVENT = 'KiroraNotificationClicked';
const RECEIVED_EVENT = 'KiroraNotificationReceived';
const DEEP_LINK_EVENT = 'KiroraDeepLink';
const AUTHENTICATION_FAILED_EVENT = 'KiroraAuthenticationFailed';

/** What a screen view is called as an event. */
const SCREEN_VIEWED = 'Screen Viewed';

/** A question from the native SDK: `expiresAt` is when it stops waiting and acts on its own. */
interface NativeAsk {
  requestId: string;
  expiresAt?: number;
}

/** An app event as the app recorded it, with a JSON copy of its properties. */
type AppEvent = Omit<BeforeSendEvent, 'context'>;

/**
 * The calls into one native module, in the order they were made, shared by every client: they
 * drive one native SDK. A call goes at once while nothing waits. An app event waiting for setup's
 * consent answer (see `sendEvent`) holds the calls made after it, a newer client's `configure`
 * included, so it reaches the client and user that were current when it was tracked.
 */
class NativeQueue {
  /** Refusals of tracking, on any client: a waiting event is stored only if none came since. */
  refusals = 0;
  private waiting = 0;
  /** Settles once the last queued call has been sent (not answered). */
  private tail: Promise<void> = Promise.resolve();

  /** Nothing waits: a call made now goes at once. */
  get idle(): boolean {
    return this.waiting === 0;
  }

  /**
   * `send` now when nothing waits and there is no `ready`; otherwise after what waits, then `ready`.
   * A `send` that throws (a native method missing from an older binary, an argument the bridge
   * refuses) rejects the answer rather than throwing at the caller.
   */
  run<T>(send: () => T | Promise<T>, ready?: Promise<unknown>): Promise<T> {
    if (this.idle && !ready) return new Promise<T>((resolve) => resolve(send()));
    this.waiting++;
    const previous = this.tail;
    let result!: Promise<T>;
    this.tail = new Promise<void>((sent) => {
      result = previous
        .then(() => Promise.resolve(ready).catch(() => undefined))
        .then(() => {
          this.waiting--;
          sent();
          return send();
        });
    });
    return result;
  }

  /** Runs `callback` now. The calls made in it wait until the call being sent has gone. */
  holdCallsDuring<T>(callback: () => T): T {
    this.waiting++;
    try {
      return callback();
    } finally {
      this.waiting--;
    }
  }
}

const queues = new WeakMap<NativeKiroraModule, NativeQueue>();

/**
 * Hands every call to the native Kirora Android or iOS SDK. `fetchUserToken`, `handleDeepLink`,
 * `handleInAppAction` and `onForegroundNotification` stay in JavaScript: the native SDK asks with
 * an event, and the answer goes back with `resolveToken` or `resolveAnswer`. `beforeSend` runs here
 * too, and decides what is stored: in-app messages match the event as the app recorded it.
 * Notification opens are reported by the native SDK on its own.
 *
 * Every call goes to the native module at once, not after `configure` settles (unless an event
 * waits, see `NativeQueue`): the module runs calls in order, after the `configure` this client
 * sent, so a call reaches the client that was current when it was made, even if a newer one
 * replaces it right after (a withdrawn consent).
 */
export class NativeBackend implements KiroraBackend {
  readonly inApp: NativeInApp;
  private readonly configured: Promise<void>;
  private readonly queue: NativeQueue;
  readonly subscriptions: Array<{ remove(): void }> = [];
  private readonly clickListeners = new Set<(data: NotificationData) => void>();
  private readonly receivedListeners = new Set<(data: NotificationData) => void>();
  destroyed = false;
  private inBeforeSend = false;
  /** Why the native setup failed, for `identify` to reject with. */
  private setupError?: KiroraError;
  private readonly beforeSend: KiroraOptions['beforeSend'];
  /**
   * Whether tracking is allowed: the app's latest choice, else the native SDK's answer at setup
   * (undefined until it answers, or when setup failed). `beforeSend` never sees an event
   * tracking doesn't allow.
   */
  private freshConsent?: boolean;
  private storedConsent?: boolean;
  private readonly logErrors: boolean;

  constructor(
    options: KiroraOptions & { clientKey: string },
    readonly native: NativeKiroraModule,
    readonly emitter: NativeEventEmitterLike
  ) {
    this.logErrors = options.logLevel !== 'none';
    this.beforeSend = this.callback('beforeSend', options.beforeSend);
    const queue = queues.get(native) ?? new NativeQueue();
    queues.set(native, queue);
    this.queue = queue;
    const fetchUserToken = this.callback('fetchUserToken', options.fetchUserToken);
    if (fetchUserToken) {
      // An empty answer fails the request on the native side.
      this.subscriptions.push(emitter.addListener(TOKEN_REQUEST_EVENT, (event: NativeAsk) => {
        const answer = (token: string | null, error: string | null) =>
          this.safely('Answering the token request', () => this.native.resolveToken(event.requestId, token, error), 'failed');
        Promise.resolve()
          .then(fetchUserToken)
          .then(
            (token) => {
              // Only a non-empty string crosses: the bridge refuses other types, and the native
              // side fails the request on null. Another type says so, rather than "no token".
              if (token != null && typeof token !== 'string') {
                const problem = 'fetchUserToken must answer a string';
                this.error(`${problem}, not ${Array.isArray(token) ? 'an array' : typeof token}`);
                answer(null, problem);
              } else {
                answer(token || null, null);
              }
            },
            (e) => answer(null, e instanceof Error ? e.message : String(e))
          );
      }));
    }
    const push = options.push;
    const pushOptions = typeof push === 'object' ? push : undefined;
    // Renamed before launch, with no alias (sdk-interface.md, 20 Nov): say so rather than
    // quietly fall back to the default channel.
    if (pushOptions) {
      if ('channelId' in pushOptions) this.error('push.channelId is ignored: it is now push.defaultChannelId');
      if ('channelName' in pushOptions) this.error('push.channelName is ignored: it is now push.defaultChannelName');
    }
    const foreground = this.callback('push.onForegroundNotification', pushOptions?.onForegroundNotification);
    if (foreground) {
      this.answerAsk(FOREGROUND_EVENT, 'onForegroundNotification', true,
        async (event: NativeAsk & { data: NotificationData }) => (await foreground(event.data)) !== false);
    }
    const handleDeepLink = this.callback('handleDeepLink', options.handleDeepLink);
    if (handleDeepLink) {
      this.answerAsk(DEEP_LINK_EVENT, 'handleDeepLink', false,
        async (event: NativeAsk & { url: string }) => (await handleDeepLink(event.url)) === true);
    }
    const onAuthenticationFailed = this.callback('onAuthenticationFailed', options.onAuthenticationFailed);
    if (onAuthenticationFailed) {
      this.subscriptions.push(
        emitter.addListener(AUTHENTICATION_FAILED_EVENT, (event: { reason: AuthenticationFailureReason }) =>
          this.safely('onAuthenticationFailed', () => onAuthenticationFailed(event.reason)))
      );
    }
    this.inApp = new NativeInApp(this, options);
    // The bridge takes strings only.
    const schemes = Array.isArray(options.linkSchemes) ? options.linkSchemes.filter((s) => typeof s === 'string') : [];
    if (options.linkSchemes && schemes.length !== options.linkSchemes.length) {
      this.error("linkSchemes takes a list of schemes, such as ['myapp']: the rest is ignored");
    }
    // The native module sends these only once `setNotificationEvents` turned them on.
    this.subscriptions.push(
      emitter.addListener(CLICKED_EVENT, (data: NotificationData) => this.deliver(this.clickListeners, data)),
      emitter.addListener(RECEIVED_EVENT, (data: NotificationData) => this.deliver(this.receivedListeners, data))
    );
    this.configured = queue
      .run(() => {
        const answer = native.configure({
          clientKey: options.clientKey,
          apiUrl: options.apiUrl ?? 'https://api.kirora.io',
          push: !!push,
          pushAppId: pushOptions?.pushAppId ?? null,
          requireTrackingConsent: options.requireTrackingConsent ?? false,
          trackSessions: options.trackSessions ?? true,
          trackAppLifecycle: options.trackAppLifecycle ?? false,
          logLevel: options.logLevel ?? 'error',
          hasTokenProvider: !!fetchUserToken,
          hasAuthenticationFailedHandler: !!onAuthenticationFailed,
          smallIcon: pushOptions?.smallIcon ?? null,
          accentColor: pushOptions?.accentColor ?? null,
          defaultChannelId: pushOptions?.defaultChannelId ?? null,
          defaultChannelName: pushOptions?.defaultChannelName ?? null,
          hasForegroundHandler: !!foreground,
          hasDeepLinkHandler: !!handleDeepLink,
          linkSchemes: schemes,
          ...this.inApp.nativeOptions,
          sdkVersion: SDK_VERSION
        });
        // Made while an earlier client's calls waited: only that client heard it.
        if (this.freshConsent !== undefined) this.sendTrackingConsent(this.freshConsent);
        return answer;
      })
      .then((answer) => {
        // Never assumed when missing: a refusal may be remembered on the device.
        const consent = answer?.trackingConsent;
        if (typeof consent === 'boolean') {
          this.storedConsent = consent;
        } else if (this.beforeSend) {
          this.error("Setup didn't say whether tracking is allowed: app events skip beforeSend and aren't stored until setTrackingConsent()");
        }
      })
      .catch((e) => {
        this.setupError = errorFromNative(e);
        this.error('native setup failed', this.setupError);
      });
  }

  /**
   * Answers the native SDK's `event` with `handler`'s result: `fallback` when it throws or
   * rejects. Not asked once the native SDK stopped waiting: it has acted by then (opened the
   * link, shown the push), and the app's callback would act a second time.
   */
  private answerAsk<E extends NativeAsk>(
    event: string,
    name: string,
    fallback: boolean,
    handler: (event: E) => boolean | Promise<boolean>
  ): void {
    this.subscriptions.push(
      this.emitter.addListener(event, (ask: E) => {
        const expired = () => typeof ask.expiresAt === 'number' && Date.now() > ask.expiresAt;
        if (expired()) {
          this.error(`${name} not asked: JavaScript got the request after the native SDK stopped waiting`);
          return;
        }
        Promise.resolve()
          .then(() => handler(ask))
          .then(
            (answer) => {
              if (expired()) {
                this.error(`${name} answered after the native SDK stopped waiting (about 1.5 s): it acted on its own`);
              }
              this.safely(`Answering ${name}`, () => this.native.resolveAnswer(ask.requestId, answer), 'failed');
            },
            (e) => {
              this.error(`${name} threw`, e);
              this.safely(`Answering ${name}`, () => this.native.resolveAnswer(ask.requestId, fallback), 'failed');
            }
          );
      })
    );
  }

  /**
   * Sends a call through the queue (at once, see the class), then answers what the native SDK
   * did, mapped to the SDK's errors; a failed setup rejects with why. `whenDestroyed` once this
   * client is destroyed, whatever it was given. `invalid` rejects without sending: an argument
   * of the wrong type, which the bridge refuses (a crash on Android's old architecture).
   */
  async call<T>(send: () => Promise<T>, whenDestroyed: T, invalid?: string): Promise<T> {
    if (this.destroyed) return whenDestroyed;
    if (invalid) throw new KiroraError(invalid);
    const pending = this.queue.run(send);
    // Marked handled at once: a send that failed while setup is still running would otherwise
    // be an unhandled rejection until the await below. Its error is still read there.
    pending.catch(() => undefined);
    await this.configured;
    if (this.setupError) throw this.setupError;
    try {
      return await pending;
    } catch (e) {
      throw errorFromNative(e);
    }
  }

  /**
   * Sends a call that answers nothing (`track`, an answer to the native SDK) through the queue, after
   * `ready` if given. What the native module throws is logged: it never reaches the app, as an
   * exception or an unhandled rejection.
   */
  fire(what: string, send: () => unknown, ready?: Promise<unknown>): void {
    // Nothing to wait for: send at once, without a promise (the common case, `track`).
    if (!ready && this.queue.idle) {
      this.safely(what, send, 'failed');
      return;
    }
    this.queue.run(send, ready).then(undefined, (e) => this.error(`${what} failed`, e));
  }

  /** `call`, logging and answering `fallback` instead of rejecting. */
  quietly<T>(what: string, send: () => Promise<T>, fallback: T, invalid?: string): Promise<T> {
    return this.call(send, fallback, invalid).catch((e) => {
      this.error(`${what} failed`, e);
      return fallback;
    });
  }

  /** Rejects with what the native SDK threw: `UserTokenError`, `KiroraApiError` or `KiroraError`. */
  identify(token?: string): Promise<void> {
    return this.call(() => this.native.identify(token || null), undefined,
      token != null && typeof token !== 'string' ? 'identify() takes a token string, or nothing to use fetchUserToken' : undefined);
  }

  /** Never rejects. */
  logout(): Promise<void> {
    return this.quietly('logout', () => this.native.logout(), undefined);
  }

  track(name: string, properties?: Record<string, unknown>): void {
    if (this.destroyed) return;
    const event = this.snapshot(name, properties ?? {});
    if (event) this.sendEvent(event, (propertiesJson, storedPropertiesJson) => this.native.track(name, propertiesJson, storedPropertiesJson));
  }

  trackScreenView(name: string): void {
    if (this.destroyed) return;
    if (typeof name !== 'string' || name === '') {
      this.error('Screen view not tracked: it needs a name');
      return;
    }
    const event = this.snapshot(SCREEN_VIEWED, { name });
    if (event) this.sendEvent(event, (_, storedPropertiesJson) => this.native.trackScreenView(name, storedPropertiesJson));
  }

  /**
   * Works out what may be stored of `event`, then calls `send` with both versions of its properties
   * (see `NativeKiroraModule.track`). A screen view needs only the stored one: in-app messages match its name.
   */
  private sendEvent(event: AppEvent, send: (propertiesJson: string, storedPropertiesJson: string | null) => unknown): void {
    // Before beforeSend runs, which may change the properties it is given.
    const propertiesJson = JSON.stringify(event.properties);
    // Without beforeSend no app code sees the event here, so only a refusal matters: the native SDK
    // applies a remembered choice itself.
    const canStoreAtCall = this.freshConsent ?? (this.beforeSend ? this.storedConsent : true);
    // beforeSend sees the event only once tracking is known to be allowed: at once, or, while
    // setup hasn't said (a remembered choice), once it has; never if tracking was refused since.
    // Calls made after it wait in the queue, so they keep their order. One from a client that is
    // destroyed meanwhile still goes: the native SDK keeps waiting events for the next client.
    const refusals = this.queue.refusals;
    this.fire(`Tracking ${event.name}`, () => {
      const canStore = canStoreAtCall ?? this.storedConsent;
      let storedPropertiesJson: string | null = null;
      if (this.setupError) this.error(`${event.name} not tracked: native setup failed`);
      else if (canStore === undefined) this.error(`${event.name} not tracked: unknown whether tracking is allowed`);
      else if (canStore && this.queue.refusals === refusals) {
        const { beforeSend } = this;
        // beforeSend may sign out or make a new client: this event still belongs to the current one.
        storedPropertiesJson = beforeSend
          ? this.queue.holdCallsDuring(() => this.propertiesJsonAfterBeforeSend(beforeSend, event))
          : propertiesJson;
        // It may refuse tracking too.
        if (this.queue.refusals !== refusals) storedPropertiesJson = null;
      }
      return send(propertiesJson, storedPropertiesJson);
    }, canStoreAtCall === undefined ? this.configured : undefined);
  }

  /** Never queued: a refusal takes effect at once, and keeps the events still waiting from being stored. */
  setTrackingConsent(granted: boolean): void {
    if (this.destroyed) return;
    // Never guessed: iOS's old bridge reads a missing boolean as `false`, a silent refusal.
    if (typeof granted !== 'boolean') {
      this.error('setTrackingConsent() takes true or false: the choice is unchanged');
      return;
    }
    // After a refusal, app events are sent with nothing to store, even if the native SDK failed to
    // take it. A grant counts only once it did (both bridges answer at once: nothing comes back later).
    const accepted = this.sendTrackingConsent(granted);
    if (!accepted && granted) return;
    this.freshConsent = granted;
    if (!granted) this.queue.refusals++;
  }

  /** Whether the native SDK took it. */
  private sendTrackingConsent(granted: boolean): boolean {
    return this.safely('setTrackingConsent', () => this.native.setTrackingConsent(granted), 'failed');
  }

  /** Resolves once Kirora recorded the choice; rejects, as `identify` does, when it didn't. */
  setPushConsent(granted: boolean): Promise<void> {
    return this.call(() => this.native.setPushConsent(granted), undefined,
      typeof granted !== 'boolean' ? 'setPushConsent() takes true or false: nothing was recorded' : undefined);
  }

  /** Never rejects: `unsupported` when the native SDK can't answer (a failed setup, say). */
  requestPushPermission(): Promise<PushPermission> {
    return this.quietly<PushPermission>('requestPushPermission', () => this.native.requestPushPermission(), 'unsupported');
  }

  /** Never rejects: `unsupported` when the native SDK can't answer (a failed setup, say). */
  getPushStatus(): Promise<PushStatus> {
    return this.quietly<PushStatus>('getPushStatus', () => this.native.getPushStatus(), 'unsupported');
  }

  /** Never rejects. */
  setPushEnabled(enabled: boolean): Promise<void> {
    return this.quietly('setPushEnabled', () => this.native.setPushEnabled(enabled), undefined,
      typeof enabled !== 'boolean' ? 'setPushEnabled() takes true or false: push is unchanged' : undefined);
  }

  /** Never rejects. */
  flush(): Promise<void> {
    return this.quietly('flush', () => this.native.flush(), undefined);
  }

  /** Never rejects: the empty state when it can't be read. */
  async getState(): Promise<KiroraState> {
    try {
      return { ...EMPTY_STATE, ...(await this.call(() => this.native.getState(), null)) };
    } catch (e) {
      this.error("Couldn't read the state", e);
      return { ...EMPTY_STATE };
    }
  }

  /**
   * Stops this client's listeners; the native SDK keeps what waits. `stopNative` when it is the
   * current client: a replaced one leaves the module to the client that set it up again. Queued
   * like any call, so events still waiting reach the native SDK first.
   */
  destroy(stopNative: boolean): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.subscriptions.forEach((s) => s.remove());
    if (stopNative) {
      // Two calls, so a failure turning events off can't leave the native client running.
      this.fire('Turning notification events off', () => this.native.setNotificationEvents(false, false));
      this.fire('Stopping the native SDK', () => this.native.destroy());
    }
  }

  /**
   * The event's properties copied as JSON now, as `track` was called. Undefined when it is
   * dropped. Only the failure's kind is logged, never the event. Getters of the app's objects
   * run only inside guards: one that throws drops the event.
   */
  private snapshot(name: string, properties: unknown): AppEvent | undefined {
    if (this.inBeforeSend) {
      this.error('Not tracked: called from beforeSend');
      return undefined;
    }
    if (typeof name !== 'string' || name === '' || !isPlainObject(properties)) {
      this.error('Not tracked: needs a name, and properties as an object');
      return undefined;
    }
    let snapshot: Record<string, unknown>;
    try {
      snapshot = jsonSnapshot(properties) as Record<string, unknown>;
    } catch (e) {
      this.error(`${name} not tracked: its properties hold ${e instanceof NotJsonError ? e.message : 'something JSON has no form for'}`);
      return undefined;
    }
    return { name, properties: snapshot };
  }

  /** Null when `beforeSend` drops the event or answers wrongly. */
  private propertiesJsonAfterBeforeSend(beforeSend: NonNullable<KiroraOptions['beforeSend']>, { name, properties }: AppEvent): string | null {
    let answer: unknown;
    this.inBeforeSend = true;
    try {
      answer = beforeSend({ name, properties, context: {} });
    } catch {
      this.error(`${name} not tracked: beforeSend threw`);
      return null;
    } finally {
      this.inBeforeSend = false;
    }
    if (answer === null) return null;
    try {
      if (isThenable(answer)) {
        Promise.resolve(answer).catch(() => undefined);
        this.error(`${name} not tracked: beforeSend must answer at once, not later`);
        return null;
      }
      const keptProperties = isPlainObject(answer) ? (answer as Partial<BeforeSendEvent>).properties ?? {} : undefined;
      if (!isPlainObject(keptProperties)) {
        this.error(`${name} not tracked: beforeSend must answer an event or null`);
        return null;
      }
      return JSON.stringify(jsonSnapshot(keptProperties));
    } catch (e) {
      // Only the failure's kind, never the event: a getter's own error could hold app values.
      this.error(e instanceof NotJsonError
        ? `${name} not tracked: beforeSend's answer holds ${e.message}${e.message.startsWith('an object') ? ' (copy and delete rather than `{ key, ...rest }`, which can turn a `__proto__` key into a prototype)' : ''}`
        : `${name} not tracked: reading beforeSend's answer threw`);
      return null;
    }
  }

  /**
   * Hands `data` to the app's listeners; one that throws doesn't stop the others. One added
   * meanwhile isn't called, nor one removed.
   */
  deliver<T>(listeners: Set<(data: T) => void>, data: T, what = 'a notification listener'): void {
    for (const listener of [...listeners]) {
      if (listeners.has(listener)) this.safely(what, () => listener(data));
    }
  }

  /**
   * Runs the app's callback or a native call (`failed`); an error it throws is logged, never
   * thrown on. False when it threw.
   */
  safely(what: string, callback: () => unknown, verb: 'threw' | 'failed' = 'threw'): boolean {
    try {
      const result = callback();
      // A promise (a TurboModule, a mock) that rejects later is logged too, never left unhandled.
      if (isThenable(result)) result.then(undefined, (e) => this.error(`${what} ${verb}`, e));
      return true;
    } catch (e) {
      this.error(`${what} ${verb}`, e);
      return false;
    }
  }

  /** The app's callback `name`, if it gave one; anything but a function is logged and ignored. */
  callback<T>(name: string, value: T | null | undefined): T | undefined {
    if (typeof value === 'function') return value;
    if (value != null) this.error(`${name} is ignored: it must be a function`);
    return undefined;
  }

  error(message: string, cause?: unknown): void {
    if (this.logErrors) writeError(message, cause);
  }

  onNewPushToken(token: string): void {
    if (typeof token !== 'string' || token === '') {
      this.error('onNewPushToken needs the token');
      return;
    }
    if (!this.destroyed) this.fire('onNewPushToken', () => this.native.onNewPushToken(token));
  }

  onPushRegistered(installationId: string): void {
    if (typeof installationId !== 'string' || installationId === '') {
      this.error('onPushRegistered needs the installation ID');
      return;
    }
    if (!this.destroyed) this.fire('onPushRegistered', () => this.native.onPushRegistered(installationId));
  }

  onNotificationClicked(listener: (data: NotificationData) => void): () => void {
    return this.subscribe(this.clickListeners, listener, () => this.syncNotificationEvents());
  }

  onNotificationReceived(listener: (data: NotificationData) => void): () => void {
    return this.subscribe(this.receivedListeners, listener, () => this.syncNotificationEvents());
  }

  /**
   * Adds `listener` as an entry of its own, so one added twice is called twice and removed one at a
   * time. `sync` tells the native SDK when the first is added and the last removed.
   */
  subscribe<T>(listeners: Set<(data: T) => void>, listener: (data: T) => void, sync: () => void): () => void {
    if (this.destroyed) return () => undefined;
    const entry = (data: T) => listener(data);
    listeners.add(entry);
    if (listeners.size === 1) sync();
    return () => {
      if (listeners.delete(entry) && listeners.size === 0) sync();
    };
  }

  /** Never after destroy: the native module may serve a newer client by then. */
  private syncNotificationEvents(): void {
    if (this.destroyed) return;
    const clicked = this.clickListeners.size > 0;
    const received = this.receivedListeners.size > 0;
    this.fire('Turning notification events on or off', () => this.native.setNotificationEvents(clicked, received));
  }
}

/**
 * A native module's rejection as one of the SDK's errors. The modules reject with a code
 * (`USER_TOKEN_ERROR`, `KIRORA_API_ERROR` with `status`, `code` and `retryAfterMs` in `userInfo`,
 * anything else for a setup or network problem) and the native SDK's message.
 */
export function errorFromNative(e: unknown): KiroraError {
  const native = (e ?? {}) as { code?: unknown; message?: unknown; userInfo?: Record<string, unknown> | null };
  const message = (typeof native.message === 'string' ? native.message : String(e)).replace(/^Kirora: /, '');
  const info = native.userInfo ?? {};
  switch (native.code) {
    case 'USER_TOKEN_ERROR':
      return new UserTokenError(message, e);
    case 'KIRORA_API_ERROR':
      return new KiroraApiError(
        typeof info.status === 'number' ? info.status : 0,
        typeof info.code === 'string' ? info.code : undefined,
        message,
        typeof info.retryAfterMs === 'number' ? info.retryAfterMs : undefined
      );
    default:
      return new KiroraError(message, e);
  }
}
