// The SDK test harness: one button per SDK call and a log of what came back. `e2e/android.mjs`
// taps these buttons by accessibilityLabel, waits for each `[e2e] <button>: ok|error` log line,
// and checks what reached `e2e/fake-kirora.mjs`: keep the labels and the log format.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Kirora, SDK_VERSION, type KiroraOptions } from '@kirora/react-native';
import { API_URL, CLIENT_KEY, TOKENS } from './src/config';
import InAppScreen, { Buttons, type Action } from './src/InAppScreen';

type Log = (line: string) => void;

/** The token `fetchUserToken` answers with; the harness changes it to simulate the app's session. */
let sessionToken: string | null = TOKENS.userA;

function makeOptions(log: Log, extra: Partial<KiroraOptions> = {}): KiroraOptions {
  return {
    clientKey: CLIENT_KEY,
    apiUrl: API_URL,
    logLevel: 'debug',
    trackAppLifecycle: true,
    push: {
      defaultChannelId: 'e2e_default',
      defaultChannelName: 'E2E notifications',
      onForegroundNotification: (data) => {
        log(`foreground: ${JSON.stringify(data)}`);
        return data.e2e_hide !== 'true';
      }
    },
    fetchUserToken: async () => {
      log(`fetchUserToken -> ${sessionToken ?? 'null'}`);
      return sessionToken;
    },
    onAuthenticationFailed: (reason) => log(`authFailed: ${reason}`),
    beforeSend: (event) => {
      if (event.name === 'E2E Dropped') return null;
      // Copy, then delete: Babel's object rest (`{ email, ...rest }`) turns a `__proto__` key
      // into a prototype, and the SDK drops an answer that isn't a plain object.
      const properties = { ...event.properties };
      delete properties.email;
      return { ...event, properties };
    },
    handleDeepLink: (url) => {
      log(`deepLink: ${url}`);
      return url.startsWith('kiroraexample://');
    },
    linkSchemes: ['kiroraexample'],
    handleInAppAction: (action) => log(`inAppAction: ${JSON.stringify(action)}`),
    ...extra
  };
}

function describeError(e: unknown): string {
  if (e instanceof Error) return `${e.name}: ${e.message}`;
  return String(e);
}

export default function App() {
  const [lines, setLines] = useState<string[]>([]);
  const [inApp, setInApp] = useState(false);
  const [available, setAvailable] = useState<boolean | null>(null);
  const client = useRef<Kirora | null>(null);
  const unsubscribe = useRef<Array<() => void>>([]);

  const log = useCallback<Log>((line) => {
    console.log(`[e2e] ${line}`);
    setLines((prev) => [...prev, line]);
  }, []);

  const start = useCallback(
    (extra: Partial<KiroraOptions> = {}, label = 'start') => {
      unsubscribe.current.forEach((u) => u());
      const kirora = new Kirora(makeOptions(log, extra));
      client.current = kirora;
      unsubscribe.current = [
        kirora.onNotificationClicked((d) => log(`clicked: ${JSON.stringify(d)}`)),
        kirora.onNotificationReceived((d) => log(`received: ${JSON.stringify(d)}`)),
        kirora.onInAppEvent((e) => log(`inApp: ${e.type} ${e.messageId}`)),
        kirora.onInboxChange((i) => log(`inbox: unread=${i.unreadCount} messages=${i.messages.length}`))
      ];
      setAvailable(kirora.isAvailable);
      log(`${label}: ok available=${kirora.isAvailable}`);
      return kirora;
    },
    [log]
  );

  useEffect(() => {
    log(`sdk ${SDK_VERSION}, api ${API_URL}`);
  }, [log]);

  /** Runs an SDK call and logs `name: ok [result]` or `name: error ...`, for the flows to wait on. */
  const run = useCallback(
    (name: string, call: (kirora: Kirora) => unknown) => async () => {
      const kirora = client.current;
      if (!kirora) return log(`${name}: error no client`);
      try {
        const result = await call(kirora);
        log(`${name}: ok${result === undefined ? '' : ` ${JSON.stringify(result)}`}`);
      } catch (e) {
        log(`${name}: error ${describeError(e)}`);
      }
    },
    [log]
  );

  const actions: Action[] = [
    ['start', () => start()],
    ['startConsent', () => start({ requireTrackingConsent: true }, 'startConsent')],
    ['identifyA', run('identifyA', (kirora) => kirora.identify(TOKENS.userA))],
    ['identifyB', run('identifyB', (kirora) => kirora.identify(TOKENS.userB))],
    ['identifyFetch', run('identifyFetch', (kirora) => kirora.identify())],
    ['identifyRefused', run('identifyRefused', (kirora) => kirora.identify(TOKENS.refused))],
    ['sessionRefused', () => { sessionToken = TOKENS.refused; log('sessionRefused: ok'); }],
    ['sessionNone', () => { sessionToken = null; log('sessionNone: ok'); }],
    ['sessionA', () => { sessionToken = TOKENS.userA; log('sessionA: ok'); }],
    ['logout', run('logout', (kirora) => kirora.logout())],
    ['track', run('track', (kirora) => kirora.track('E2E Tapped', { n: 1, ok: true, nested: { list: [1, 'two', null] }, email: 'x@example.com' }))],
    ['trackProto', run('trackProto', (kirora) => kirora.track('E2E Proto', JSON.parse('{"__proto__":{"tier":"gold"},"order_id":"ORD-1042"}')))],
    ['trackDropped', run('trackDropped', (kirora) => kirora.track('E2E Dropped', { secret: true }))],
    ['trackScreen', run('trackScreen', (kirora) => kirora.trackScreenView('E2E Screen'))],
    ['consentOn', run('consentOn', (kirora) => kirora.setTrackingConsent(true))],
    ['consentOff', run('consentOff', (kirora) => kirora.setTrackingConsent(false))],
    ['pushConsentOn', run('pushConsentOn', (kirora) => kirora.setPushConsent(true))],
    ['pushConsentOff', run('pushConsentOff', (kirora) => kirora.setPushConsent(false))],
    ['requestPermission', run('requestPermission', (kirora) => kirora.requestPushPermission())],
    ['pushStatus', run('pushStatus', (kirora) => kirora.getPushStatus())],
    ['pushEnabledOn', run('pushEnabledOn', (kirora) => kirora.setPushEnabled(true))],
    ['pushEnabledOff', run('pushEnabledOff', (kirora) => kirora.setPushEnabled(false))],
    ['flush', run('flush', (kirora) => kirora.flush())],
    ['state', run('state', (kirora) => kirora.getState())],
    ['destroy', run('destroy', (kirora) => { kirora.destroy(); client.current = null; })],
    // A refusal followed at once by a replacement client must still reach native.
    ['replaceAfterRefusal', run('replaceAfterRefusal', (kirora) => { kirora.setTrackingConsent(false); start({}, 'replaced'); })],
    ['inAppScreen', () => { setInApp(true); log('inAppScreen: ok'); }],
    ['clearLog', () => setLines([])]
  ];

  const inAppActions: Action[] = [
    ['back', () => { setInApp(false); log('back: ok'); }],
    ['pauseInApp', run('pauseInApp', (kirora) => kirora.pauseInApp())],
    ['resumeInApp', run('resumeInApp', (kirora) => kirora.resumeInApp())],
    ['showMessage', run('showMessage', (kirora) => kirora.showMessage('campaign-1'))],
    ['openInbox', run('openInbox', (kirora) => kirora.openInbox())],
    ['closeInbox', run('closeInbox', (kirora) => kirora.closeInbox())],
    ['inboxMessages', run('inboxMessages', (kirora) => kirora.getInboxMessages())],
    ['inboxRead', run('inboxRead', async (kirora) => kirora.markInboxMessageRead((await kirora.getInboxMessages())[0].messageId, true))],
    ['inboxDelete', run('inboxDelete', async (kirora) => kirora.deleteInboxMessage((await kirora.getInboxMessages())[0].messageId))],
    ['inboxDark', run('inboxDark', (kirora) => kirora.setInboxTheme({ mode: 'dark', colors: { accent: '#ff5500' }, baseFontSize: 18 }))]
  ];

  if (inApp) {
    return (
      <SafeAreaProvider>
        <SafeAreaView style={styles.root}>
          <InAppScreen log={log} actions={inAppActions} />
        </SafeAreaView>
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.root}>
        <Text testID="available" style={styles.header}>
          available: {available === null ? 'not started' : String(available)}
        </Text>
        <Buttons actions={actions} />
        <Text testID="lastLine" style={styles.last} numberOfLines={3}>
          {lines[lines.length - 1] ?? ''}
        </Text>
        <ScrollView style={styles.log} testID="log">
          {lines.map((line, i) => (
            <Text key={i} style={styles.line}>{line}</Text>
          ))}
        </ScrollView>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fff', padding: 8 },
  header: { fontWeight: '600', marginBottom: 6, color: '#111' },
  last: { marginVertical: 6, fontWeight: '600', color: '#111' },
  log: { flex: 1, borderTopWidth: 1, borderColor: '#ddd' },
  line: { fontSize: 11, fontFamily: 'monospace', color: '#333' }
});
