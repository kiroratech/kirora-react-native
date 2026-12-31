export type LogLevel = 'none' | 'error' | 'debug';

/** Why `onAuthenticationFailed` was called. Same values on every Kirora SDK. */
export type AuthenticationFailureReason = 'fetch_failed' | 'refused';

/** The answers of `requestPushPermission()`. Same values on every Kirora SDK. */
export type PushPermission = 'granted' | 'denied' | 'unanswered' | 'unsupported';

/**
 * The answers of `getPushStatus()`. The platform's permission comes first; with it granted,
 * `enabled` when this device is registered for the signed-in user, `disabled` otherwise.
 * `denied` means blocked in system settings: the permission, or on Android Kirora's
 * notification channel turned off (the permission then still reads `granted`).
 */
export type PushStatus = 'enabled' | 'disabled' | 'denied' | 'unanswered' | 'unsupported';

/** A Kirora push as the app sees it: the sender's own data, plus Kirora's keys. */
export type NotificationData = Record<string, string>;

export interface KiroraPushOptions {
  /** Passed to Kirora as is when the workspace has several push apps for the platform. */
  pushAppId?: string;
  /** Android: name of the small monochrome drawable for notifications (`ic_notification`). Falls back to the manifest meta-data, then the launcher icon. */
  smallIcon?: string;
  /** Android: accent colour of notifications (`#RRGGBB`). */
  accentColor?: string;
  /** Android: id and name of the default channel the SDK creates at start (`kirora_default`, `Notifications`). */
  defaultChannelId?: string;
  defaultChannelName?: string;
  /**
   * Decides whether a Kirora push is shown while the app is open. It is shown by default; return
   * `false` to hold one back. Must answer within about 1.5 s, or the push is shown.
   */
  onForegroundNotification?: (data: NotificationData) => boolean | Promise<boolean>;
}

/** An event as `beforeSend` sees it: a detached copy, so changing it changes nothing else. */
export interface BeforeSendEvent {
  name: string;
  properties: Record<string, unknown>;
  /** Empty: the native SDK adds the context after redaction. */
  context: Record<string, unknown>;
}

/** In-app messages in this app. */
export interface KiroraInAppOptions {
  /** Shows no message until `resumeInApp()`, so nothing covers a splash screen. Default `false`. */
  startPaused?: boolean;
}

/**
 * What happened to an in-app message. `shown`: in view for a second, or used sooner. `clicked`:
 * the user used a part of it that does something. `dismissed`: the user closed it, or it closed
 * by itself. `failed`: it couldn't be shown, or closed because it failed.
 */
export type KiroraInAppEventType = 'shown' | 'clicked' | 'dismissed' | 'failed';

/** What `onInAppEvent` hears. Never the message's content or the user's answers. */
export interface KiroraInAppEvent {
  type: KiroraInAppEventType;
  messageId: string;
  dispatchId: string;
  /** The part of the message used, for `clicked`. */
  componentId?: string;
  /** Why, for `failed`. */
  reason?: 'invalid' | 'htmlFailed' | 'unsupported';
  /** Keys and words set on the message for the app's own code, when it has any. */
  extras?: Record<string, string>;
}

/** An app action a message ran, for `handleInAppAction`. */
export interface KiroraInAppAction {
  /** The name agreed with whoever writes the messages, such as `openChat`. */
  action: string;
  /** The detail sent with it, if any. It can be the user's answer, such as the plan they chose. */
  value?: string;
  messageId: string;
  dispatchId: string;
}

/** Which of an inbox message's buttons: the first is `primary`, the second `secondary`. */
export type KiroraInboxButtonType = 'primary' | 'secondary';

/**
 * An inbox message, for an app that draws its own list. Show the whole title and body, and offer
 * Delete only where `deletable` is true.
 */
export interface KiroraInboxMessage {
  messageId: string;
  dispatchId: string;
  title: string;
  body?: string;
  /** A small square image beside the title. */
  iconUrl?: string;
  /** A wide picture under the words. */
  imageUrl?: string;
  /** Where the message goes. Open it with `openInboxMessage()`, which also reports it. */
  actionUrl?: string;
  /** One or two, when it has any. */
  buttons?: Array<{ title: string; url: string }>;
  /** An ISO 8601 date and time. */
  sentAt: string;
  read: boolean;
  deletable: boolean;
}

/** The inbox, as `onInboxChange` hears it. */
export interface KiroraInboxState {
  /** Every unread message, including older ones not loaded yet. */
  unreadCount: number;
  /** Newest first. */
  messages: KiroraInboxMessage[];
  /** Older messages exist than these: `fetchNextInboxPage()` loads them. */
  hasMore: boolean;
}

/** Light, dark, or as the device is set. */
export type KiroraColorScheme = 'system' | 'light' | 'dark';

/**
 * How Kirora's inbox button, panel and list look. What's set here wins over the workspace's theme;
 * what's left out keeps it. It never changes in-app messages. An invalid value is logged and left
 * out, and the rest still apply.
 */
export interface KiroraInboxTheme {
  /**
   * By the theme's names, such as `background`, `text`, `accent`, `buttonText` or `error`: a hex
   * colour (`#rgb`, `#rrggbb` or `#rrggbbaa`) for both modes, or one for each.
   */
  colors?: Record<string, string | { light: string; dark: string }>;
  /** A font built into the native app: its name on iOS, its resource name in `res/font` on Android. */
  fontFamily?: string;
  /** 12 to 20. */
  baseFontSize?: number;
  /** 0 to 64. */
  borderRadius?: number;
  shadow?: 'none' | 'small' | 'large';
  /** For an inbox drawn differently from in-app messages. Left out, it follows `colorScheme`. */
  mode?: KiroraColorScheme;
}

export interface KiroraOptions {
  /** The workspace's public key (`kirora_pk_…`), safe to ship. */
  clientKey: string;
  /**
   * Asks your server for a signed user token; called by `identify()` without a token and when
   * Kirora refuses an expired one. One that hasn't answered after 30 seconds counts as failed.
   */
  fetchUserToken?: () => Promise<string | null | undefined>;
  /**
   * Called when the user's token fails outside a method call (a send in the background):
   * `fetch_failed` when `fetchUserToken` threw, gave no token or didn't answer in time, `refused`
   * when Kirora refused a fresh one. Once per failure, not per retry: again only after a request
   * with the user's token succeeded or `identify()` was called. Never for a failure `identify()`
   * or `setPushConsent()` rejects with, nor while signing out. Ask the user to sign in again, or
   * call `identify()` once your session is fixed.
   */
  onAuthenticationFailed?: (reason: AuthenticationFailureReason) => void;
  /** `true`, or options: register this device for push. */
  push?: boolean | KiroraPushOptions;
  /**
   * Collect no behavioural events, visit state or app-open times until `setTrackingConsent(true)`.
   * Default `false`.
   */
  requireTrackingConsent?: boolean;
  /** `Session Started` when a visit begins, `context.sessionId` on every event. Default `true`. */
  trackSessions?: boolean;
  /** `Application Installed`, `Opened`, `Updated` and `Backgrounded`. Default `false`. */
  trackAppLifecycle?: boolean;
  /** Default `error`. */
  logLevel?: LogLevel;
  /** Default `https://api.kirora.io`. */
  apiUrl?: string;
  /**
   * Redacts or drops an event the app tracks (`track`, `trackScreenView`) before it is stored or
   * sent, with a copy of its name and properties (`context` is empty). Return the event
   * with fields changed or removed, or `null` to drop it. It must answer at once: an error, a
   * promise or values JSON can't hold drop the event. The native SDK's automatic events
   * (`Session Started`, lifecycle events) carry no app values and don't pass through it.
   * Never called while tracking consent is refused: those events are never stored.
   * Until the native SDK has answered whether a remembered choice allows tracking (just after
   * start), the app's events wait for that answer before it runs.
   * An in-app message that waits for an event sees it as your app tracked it, on the device, even if
   * you change or drop it here.
   */
  beforeSend?: (event: BeforeSendEvent) => BeforeSendEvent | null;
  /**
   * In-app messages and the inbox: on by default, following the workspace's setting. `false` turns
   * them off in this app.
   */
  inApp?: boolean | KiroraInAppOptions;
  /**
   * Schemes the links in in-app messages and the inbox may open besides `https`, such as `myapp`
   * or `mailto`. `http`, `javascript`, `data`, `file`, `blob`, `content` and `intent` are refused
   * even when listed.
   */
  linkSchemes?: string[];
  /** Lets in-app messages with custom HTML show in this app, in a sandbox. Default `false`. */
  allowCustomHtml?: boolean;
  /**
   * Called when a message runs one of your app's own actions, such as opening your chat. Without
   * it such an action fails.
   */
  handleInAppAction?: (action: KiroraInAppAction) => void;
  /**
   * How in-app messages and the inbox are drawn, for an app with its own dark mode switch. Change it
   * later with `setColorScheme()`. Default `system`.
   */
  colorScheme?: KiroraColorScheme;
  /**
   * The language your app is shown in, as a tag such as `fr` or `pt-BR`, for the inbox's own words,
   * such as "Mark all as read". Set it if your app translates in JavaScript. Default: the languages
   * your native app declares. Change it later with `setLanguage()`.
   */
  language?: string;
  /** Restyles Kirora's inbox button, panel and list. Change it later with `setInboxTheme()`. */
  inboxTheme?: KiroraInboxTheme;
  /**
   * Called with a push's link when it is tapped, and with a link in an in-app or inbox message;
   * return (or resolve to) `true` when the app opened it itself. Otherwise the native SDK opens it.
   * Asked across the bridge: answer within 1.5 s, or the native SDK opens the link itself.
   *
   * A link can carry the user's answer, such as `?plan=pro_monthly`. Look up the plan's price
   * yourself: anyone can change a link on the device.
   */
  handleDeepLink?: (url: string) => boolean | Promise<boolean>;
}
