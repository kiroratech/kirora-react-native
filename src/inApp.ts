import { isPlainObject } from './json';
import type {
  KiroraColorScheme,
  KiroraInAppAction,
  KiroraInAppEvent,
  KiroraInAppEventType,
  KiroraInboxMessage,
  KiroraInboxState,
  KiroraInboxTheme
} from './types';

/** An inbox theme as it crosses to the native SDK: every colour for both modes, nulls for what's left out or invalid. */
export interface NativeInboxTheme {
  colors: Record<string, { light: string; dark: string }>;
  fontFamily: string | null;
  baseFontSize: number | null;
  borderRadius: number | null;
  shadow: string | null;
  mode: KiroraColorScheme | null;
}

const SHADOWS = ['none', 'small', 'large'];
const COLOR_SCHEMES = ['system', 'light', 'dark'];
const COLOR_SCHEMES_TEXT = "'system', 'light' or 'dark'";

const isOneOf = (names: string[]) => (value: string) => names.includes(value);

/** `scheme`, or null when it's invalid, which is `warn`ed about. */
export function colorSchemeToNative(scheme: KiroraColorScheme, warn: (message: string) => void): KiroraColorScheme | null {
  if (isOneOf(COLOR_SCHEMES)(scheme)) return scheme;
  warn(`colorScheme ignored: it must be ${COLOR_SCHEMES_TEXT}`);
  return null;
}

/** `language`, or null when there is none. One that isn't a string is `warn`ed about and counts as none; the native SDK does the same for an invalid tag. */
export function languageToNative(language: string | null | undefined, warn: (message: string) => void): string | null {
  if (typeof language === 'string') return language;
  if (language != null) warn("language ignored: it must be a language tag, such as 'fr' or 'pt-BR'");
  return null;
}

/**
 * `theme` for the bridge, which needs exact types: a value of the wrong type is left out and
 * `warn`ed about, and the rest still apply. The native SDK checks the colours, names and ranges.
 */
export function inboxThemeToNative(theme: KiroraInboxTheme | null | undefined, warn: (message: string) => void): NativeInboxTheme | null {
  if (theme == null) return null;
  if (!isPlainObject(theme)) {
    warn('inboxTheme ignored: it must be an object');
    return null;
  }
  const { colors, fontFamily, baseFontSize, borderRadius, shadow, mode } = theme as KiroraInboxTheme;
  const validOrNull = <T>(name: string, value: T | undefined | null, valid: (value: T) => boolean, expected: string): T | null => {
    if (value == null) return null;
    if (valid(value)) return value;
    warn(`inboxTheme.${name} ignored: it must be ${expected}`);
    return null;
  };
  const isWholeNumber = (value: number) => Number.isInteger(value);
  const nativeColors: NativeInboxTheme['colors'] = {};
  const givenColors = validOrNull('colors', colors, isPlainObject, 'an object') ?? {};
  for (const [name, color] of Object.entries(givenColors)) {
    const lightAndDark = typeof color === 'string' ? { light: color, dark: color } : color;
    if (isPlainObject(lightAndDark) && typeof lightAndDark.light === 'string' && typeof lightAndDark.dark === 'string') {
      nativeColors[name] = { light: lightAndDark.light, dark: lightAndDark.dark };
    } else {
      warn(`inboxTheme.colors.${name} ignored: it must be a hex colour, or { light, dark }`);
    }
  }
  return {
    colors: nativeColors,
    fontFamily: validOrNull('fontFamily', fontFamily, (value) => typeof value === 'string', "a font's name"),
    baseFontSize: validOrNull('baseFontSize', baseFontSize, isWholeNumber, 'a whole number'),
    borderRadius: validOrNull('borderRadius', borderRadius, isWholeNumber, 'a whole number'),
    shadow: validOrNull<string>('shadow', shadow, isOneOf(SHADOWS), "'none', 'small' or 'large'"),
    // Null isn't `system`: the inbox then follows `colorScheme`.
    mode: validOrNull('mode', mode, isOneOf(COLOR_SCHEMES), COLOR_SCHEMES_TEXT)
  };
}

// What the native modules send. The two platforms leave a missing value out or send null; here it is left out.

const stringOrUndefined = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

/** `fields` without the ones that have no value. */
const withoutUndefined = <T extends object>(fields: T): T => {
  const out: Partial<T> = {};
  for (const key of Object.keys(fields) as Array<keyof T>) if (fields[key] !== undefined) out[key] = fields[key];
  return out as T;
};

export function inAppEventFromNative(event: any): KiroraInAppEvent {
  const extras = isPlainObject(event.extras) && Object.keys(event.extras).length > 0 ? { ...event.extras } : undefined;
  return withoutUndefined({
    type: event.type as KiroraInAppEventType,
    messageId: event.messageId,
    dispatchId: event.dispatchId,
    componentId: stringOrUndefined(event.componentId),
    reason: stringOrUndefined(event.reason) as KiroraInAppEvent['reason'],
    extras: extras as Record<string, string> | undefined
  });
}

export function inAppActionFromNative(action: any): KiroraInAppAction {
  return withoutUndefined({
    action: action.action,
    value: stringOrUndefined(action.value),
    messageId: action.messageId,
    dispatchId: action.dispatchId
  });
}

function inboxMessageFromNative(message: any, sentAt: Date): KiroraInboxMessage {
  const buttons = Array.isArray(message.buttons) && message.buttons.length > 0
    ? message.buttons.map((button: any) => ({ title: button.title, url: button.url }))
    : undefined;
  return withoutUndefined({
    messageId: message.messageId,
    dispatchId: message.dispatchId,
    title: message.title,
    body: stringOrUndefined(message.body),
    iconUrl: stringOrUndefined(message.iconUrl),
    imageUrl: stringOrUndefined(message.imageUrl),
    actionUrl: stringOrUndefined(message.actionUrl),
    buttons,
    sentAt: sentAt.toISOString(),
    read: message.read === true,
    deletable: message.deletable === true
  });
}

/** One that can't be read is left out and `warn`ed about, without its text; the rest still arrive. */
export function inboxMessagesFromNative(messages: unknown, warn: (message: string) => void): KiroraInboxMessage[] {
  if (!Array.isArray(messages)) {
    warn('Inbox messages ignored: the native SDK must send a list');
    return [];
  }
  return messages.flatMap((message) => {
    // Milliseconds across the bridge, so both platforms give the same text.
    const sentAt = isPlainObject(message) ? new Date(message.sentAt as number) : undefined;
    if (sentAt && !Number.isNaN(sentAt.getTime())) return [inboxMessageFromNative(message, sentAt)];
    warn(`An inbox message was left out: ${sentAt ? 'its date is not valid' : 'it must be an object'}`);
    return [];
  });
}

export function inboxStateFromNative(state: any, warn: (message: string) => void): KiroraInboxState {
  return {
    unreadCount: typeof state.unreadCount === 'number' ? state.unreadCount : 0,
    messages: inboxMessagesFromNative(state.messages, warn),
    hasMore: state.hasMore === true
  };
}
