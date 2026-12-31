import type { KiroraInAppBackend } from './backend';
import {
  colorSchemeToNative,
  inAppActionFromNative,
  inAppEventFromNative,
  inboxMessagesFromNative,
  inboxStateFromNative,
  inboxThemeToNative,
  languageToNative,
  type NativeInboxTheme
} from './inApp';
import { isPlainObject } from './json';
import type { NativeBackend } from './NativeBackend';
import type {
  KiroraColorScheme,
  KiroraInAppEvent,
  KiroraInboxButtonType,
  KiroraInboxMessage,
  KiroraInboxState,
  KiroraInboxTheme,
  KiroraOptions
} from './types';

/** The native module's methods for in-app messages and the inbox. */
export interface NativeInAppModule {
  pauseInApp(): void;
  resumeInApp(): void;
  showMessage(campaignId: string): Promise<void>;
  openInbox(): void;
  closeInbox(): void;
  setColorScheme(scheme: KiroraColorScheme): void;
  setLanguage(language: string | null): void;
  setInboxTheme(theme: NativeInboxTheme | null): void;
  getInboxMessages(): Promise<unknown>;
  fetchNextInboxPage(): Promise<void>;
  markInboxMessageRead(messageId: string, read: boolean): Promise<void>;
  markAllInboxMessagesRead(): Promise<void>;
  deleteInboxMessage(messageId: string): Promise<void>;
  openInboxMessage(messageId: string, button: string | null): void;
  /** Starts (or stops) `KiroraInAppEvent` / `KiroraInboxChange` events; the inbox as it is now follows at once. */
  setInAppEvents(inApp: boolean, inbox: boolean): void;
}

/** The options `configure` takes for them. */
export interface NativeInAppOptions {
  inApp: boolean;
  inAppStartPaused: boolean;
  allowCustomHtml: boolean;
  hasInAppActionHandler: boolean;
  colorScheme: KiroraColorScheme | null;
  language: string | null;
  inboxTheme: NativeInboxTheme | null;
}

/** What `NativeInApp` uses of the `NativeBackend` it belongs to. */
type NativeHost = Pick<
  NativeBackend,
  'native' | 'emitter' | 'subscriptions' | 'destroyed' | 'call' | 'quietly' | 'fire' | 'safely' | 'callback' | 'deliver' | 'subscribe' | 'error'
>;

const IN_APP_EVENT = 'KiroraInAppEvent';
const INBOX_EVENT = 'KiroraInboxChange';
const IN_APP_ACTION_EVENT = 'KiroraInAppAction';

/** In-app messages and the inbox, for `NativeBackend`: its calls go through the same queue as the rest. */
export class NativeInApp implements KiroraInAppBackend {
  readonly nativeOptions: NativeInAppOptions;
  private readonly inAppListeners = new Set<(event: KiroraInAppEvent) => void>();
  private readonly inboxListeners = new Set<(inbox: KiroraInboxState) => void>();
  /** The inbox as last heard, for a listener added after the first; unknown while none listens. */
  private inbox?: KiroraInboxState;
  private readonly warn = (message: string) => this.host.error(message);

  constructor(private readonly host: NativeHost, options: KiroraOptions) {
    const handleInAppAction = host.callback('handleInAppAction', options.handleInAppAction);
    if (handleInAppAction) {
      host.subscriptions.push(
        host.emitter.addListener(IN_APP_ACTION_EVENT, (action: unknown) =>
          host.safely('handleInAppAction', () => handleInAppAction(inAppActionFromNative(action))))
      );
    }
    // The native module sends these only once `setInAppEvents` turned them on.
    host.subscriptions.push(
      host.emitter.addListener(IN_APP_EVENT, (event: unknown) => {
        if (this.isReadable('An in-app event', event)) host.deliver(this.inAppListeners, inAppEventFromNative(event), 'an in-app listener');
      }),
      host.emitter.addListener(INBOX_EVENT, (event: unknown) => {
        // One sent just before the last listener left: nothing would keep it up to date.
        if (this.inboxListeners.size === 0 || !this.isReadable('An inbox change', event)) return;
        this.inbox = inboxStateFromNative(event, this.warn);
        host.deliver(this.inboxListeners, this.inbox, 'an inbox listener');
      })
    );
    const inApp = typeof options.inApp === 'object' && options.inApp ? options.inApp : undefined;
    this.nativeOptions = {
      inApp: options.inApp !== false,
      inAppStartPaused: inApp?.startPaused === true,
      allowCustomHtml: options.allowCustomHtml === true,
      hasInAppActionHandler: !!handleInAppAction,
      colorScheme: options.colorScheme == null ? null : colorSchemeToNative(options.colorScheme, this.warn),
      language: languageToNative(options.language, this.warn),
      inboxTheme: inboxThemeToNative(options.inboxTheme, this.warn)
    };
  }

  pauseInApp(): void {
    this.fire('pauseInApp', () => this.host.native.pauseInApp());
  }

  resumeInApp(): void {
    this.fire('resumeInApp', () => this.host.native.resumeInApp());
  }

  /** Rejects with Kirora's refusal, or a network problem. */
  showMessage(campaignId: string): Promise<void> {
    return this.host.call(() => this.host.native.showMessage(campaignId), undefined, missingIdError('showMessage', 'campaign', campaignId));
  }

  openInbox(): void {
    this.fire('openInbox', () => this.host.native.openInbox());
  }

  closeInbox(): void {
    this.fire('closeInbox', () => this.host.native.closeInbox());
  }

  /** An invalid scheme changes nothing. */
  setColorScheme(scheme: KiroraColorScheme): void {
    if (this.host.destroyed) return;
    const nativeScheme = colorSchemeToNative(scheme, this.warn);
    if (nativeScheme) this.fire('setColorScheme', () => this.host.native.setColorScheme(nativeScheme));
  }

  setLanguage(language?: string | null): void {
    if (this.host.destroyed) return;
    const nativeLanguage = languageToNative(language, this.warn);
    this.fire('setLanguage', () => this.host.native.setLanguage(nativeLanguage));
  }

  setInboxTheme(theme?: KiroraInboxTheme | null): void {
    if (this.host.destroyed) return;
    const nativeTheme = inboxThemeToNative(theme, this.warn);
    this.fire('setInboxTheme', () => this.host.native.setInboxTheme(nativeTheme));
  }

  /** Never rejects. */
  getInboxMessages(): Promise<KiroraInboxMessage[]> {
    return this.host.quietly('getInboxMessages', async () => inboxMessagesFromNative(await this.host.native.getInboxMessages(), this.warn), []);
  }

  fetchNextInboxPage(): Promise<void> {
    return this.host.call(() => this.host.native.fetchNextInboxPage(), undefined);
  }

  markInboxMessageRead(messageId: string, read: boolean): Promise<void> {
    return this.host.call(() => this.host.native.markInboxMessageRead(messageId, read), undefined,
      missingIdError('markInboxMessageRead', 'message', messageId)
        ?? (typeof read !== 'boolean' ? 'markInboxMessageRead() takes true or false: the message is unchanged' : undefined));
  }

  markAllInboxMessagesRead(): Promise<void> {
    return this.host.call(() => this.host.native.markAllInboxMessagesRead(), undefined);
  }

  deleteInboxMessage(messageId: string): Promise<void> {
    return this.host.call(() => this.host.native.deleteInboxMessage(messageId), undefined,
      missingIdError('deleteInboxMessage', 'message', messageId));
  }

  openInboxMessage(messageId: string, button?: KiroraInboxButtonType): void {
    if (this.host.destroyed) return;
    const invalid = missingIdError('openInboxMessage', 'message', messageId)
      ?? (button != null && button !== 'primary' && button !== 'secondary' ? "openInboxMessage() takes 'primary' or 'secondary' as the button" : undefined);
    if (invalid) {
      this.host.error(invalid);
      return;
    }
    this.fire('openInboxMessage', () => this.host.native.openInboxMessage(messageId, button ?? null));
  }

  onInAppEvent(listener: (event: KiroraInAppEvent) => void): () => void {
    return this.host.subscribe(this.inAppListeners, listener, () => this.syncEvents());
  }

  onInboxChange(listener: (inbox: KiroraInboxState) => void): () => void {
    // A list of its own each time: an app may sort or cut the one it gets.
    const hear = (inbox: KiroraInboxState) => listener({ ...inbox, messages: [...inbox.messages] });
    // The native SDK answers the first listener at once; it has nothing new to say to the next.
    const known = this.host.destroyed ? undefined : this.inbox;
    const off = this.host.subscribe(this.inboxListeners, hear, () => {
      this.inbox = undefined;
      this.syncEvents();
    });
    if (known) this.host.safely('an inbox listener', () => hear(known));
    return off;
  }

  private syncEvents(): void {
    const inApp = this.inAppListeners.size > 0;
    const inbox = this.inboxListeners.size > 0;
    this.fire('Turning in-app events on or off', () => this.host.native.setInAppEvents(inApp, inbox));
  }

  /** Never after destroy: the native module may serve a newer client by then. */
  private fire(what: string, send: () => unknown): void {
    if (!this.host.destroyed) this.host.fire(what, send);
  }

  /** Whether an event from the native SDK is an object; one that isn't is dropped and logged. */
  private isReadable(what: string, event: unknown): boolean {
    if (isPlainObject(event)) return true;
    this.host.error(`${what} was dropped: the native SDK must send an object`);
    return false;
  }
}

/** Why `id` can't be sent, or undefined when it can. */
const missingIdError = (method: string, what: string, id: unknown): string | undefined =>
  typeof id === 'string' && id !== '' ? undefined : `${method}() needs the ${what}'s ID`;
