import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  Share,
  StatusBar,
  StyleSheet,
  Switch,
  Text,
  View,
  useColorScheme,
} from 'react-native';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import {
  Kirora,
  KiroraElement,
  KiroraInboxButton,
  KiroraPlacement,
  SDK_VERSION,
  type KiroraState,
  type PushStatus,
} from '@kirora/react-native';
import { CONFIG } from './src/config';

// One client for the whole app, created at startup, outside any component.
const kirora = new Kirora({
  clientKey: CONFIG.clientKey,
  apiUrl: CONFIG.apiUrl,
  trackAppLifecycle: true,
  logLevel: 'debug',
  push: CONFIG.pushEnabled
    ? { pushAppId: CONFIG.pushAppId || undefined }
    : false,
  // Called when the SDK needs a (fresh) user token. Your backend signs it.
  fetchUserToken: async () => CONFIG.userToken || null,
  // Called when a message's button runs an action of this app's own.
  handleInAppAction: ({ action, value }) =>
    console.log(`In-app action: ${action} ${value ?? ''}`),
});

const LIGHT = {
  bg: '#F2F2F7',
  card: '#FFFFFF',
  text: '#111111',
  muted: '#6B6B73',
  tint: '#3550D6',
  line: '#E3E3E8',
};
const DARK = {
  bg: '#000000',
  card: '#1C1C1E',
  text: '#FFFFFF',
  muted: '#98989F',
  tint: '#8AA2FF',
  line: '#38383A',
};
type Colors = typeof LIGHT;

function Root() {
  const colors = useColorScheme() === 'dark' ? DARK : LIGHT;
  const styles = useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();

  const [state, setState] = useState<KiroraState | null>(null);
  const [pushStatus, setPushStatus] = useState<PushStatus | null>(null);
  const [message, setMessage] = useState('Ready.');
  const [lastPush, setLastPush] = useState<{
    event: 'Received' | 'Tapped';
    data: Record<string, string>;
  } | null>(null);

  const [unread, setUnread] = useState(0);
  const [paused, setPaused] = useState(false);
  const [lastInApp, setLastInApp] = useState('none');

  const refresh = useCallback(async () => {
    setState(await kirora.getState());
    setPushStatus(await kirora.getPushStatus());
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 2000);
    const offReceived = kirora.onNotificationReceived(data =>
      setLastPush({ event: 'Received', data }),
    );
    const offClicked = kirora.onNotificationClicked(data =>
      setLastPush({ event: 'Tapped', data }),
    );
    const offInbox = kirora.onInboxChange(inbox =>
      setUnread(inbox.unreadCount),
    );
    const offInApp = kirora.onInAppEvent(event => setLastInApp(event.type));
    return () => {
      clearInterval(timer);
      offInbox();
      offInApp();
      offReceived();
      offClicked();
    };
  }, [refresh]);

  const run = async (label: string, work: () => unknown) => {
    try {
      const result = await work();
      setMessage(`${label}: ${typeof result === 'string' ? result : 'ok'}`);
    } catch (e) {
      setMessage(`${label}: ${e instanceof Error ? e.message : String(e)}`);
    }
    refresh();
  };

  const signedIn = !!state?.isIdentified;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView
        contentContainerStyle={{
          paddingTop: insets.top + 16,
          paddingBottom: 16,
          paddingHorizontal: 16,
          gap: 24,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <View style={{ gap: 4, flex: 1 }}>
            <Text style={styles.title}>Kirora</Text>
            <Text style={styles.muted}>
              React Native SDK {SDK_VERSION} ·{' '}
              {CONFIG.apiUrl.replace(/^https?:\/\//, '')}
            </Text>
          </View>
          <KiroraInboxButton />
        </View>

        {/* An inline message sent to `home_top` shows here. With none, it takes no room. */}
        <KiroraPlacement placementId="home_top" />

        {!CONFIG.clientKey ? (
          <Section title="Setup needed" colors={colors}>
            <Text style={styles.note}>
              No client key. Fill in src/config.local.json and rebuild. See the
              README.
            </Text>
          </Section>
        ) : null}

        <Section title="Account" colors={colors}>
          <Row
            label="Status"
            value={signedIn ? 'Signed in' : 'Signed out'}
            colors={colors}
          />
          {signedIn ? (
            <Action
              label="Sign out"
              destructive
              onPress={() => run('Sign out', () => kirora.logout())}
              colors={colors}
            />
          ) : (
            <Action
              label="Sign in"
              onPress={() =>
                run('Sign in', async () => {
                  if (!CONFIG.userToken) {
                    return 'no user token in src/config.local.json';
                  }
                  await kirora.identify(CONFIG.userToken);
                })
              }
              colors={colors}
            />
          )}
        </Section>

        <Section title="Events" colors={colors}>
          {/* A tooltip sent to `track_event` points here. */}
          <KiroraElement elementId="track_event">
            <Action
              label="Track event"
              onPress={() =>
                run('Track event', () =>
                  kirora.track('Button Tapped', { screen: 'Home' }),
                )
              }
              colors={colors}
            />
          </KiroraElement>
          <Action
            label="Track screen view"
            onPress={() =>
              run('Screen view', () => kirora.trackScreenView('Home'))
            }
            colors={colors}
          />
          <Action
            label="Send queued events now"
            onPress={() => run('Flush', () => kirora.flush())}
            colors={colors}
          />
          <Row
            label="Queued"
            value={String(state?.queuedEventCount ?? 0)}
            colors={colors}
          />
          {!signedIn ? (
            <Text style={styles.note}>
              Events wait on this device until you sign in.
            </Text>
          ) : null}
        </Section>

        <Section title="In-app messages" colors={colors}>
          <View style={styles.row}>
            <Text style={styles.label}>Pause messages</Text>
            <Switch
              value={paused}
              onValueChange={on => {
                setPaused(on);
                run('Pause messages', () =>
                  on ? kirora.pauseInApp() : kirora.resumeInApp(),
                );
              }}
            />
          </View>
          <Row label="Last message event" value={lastInApp} colors={colors} />
          <Row
            label="Unread in the inbox"
            value={String(unread)}
            colors={colors}
          />
          <Action
            label="Open the inbox"
            onPress={() => run('Open the inbox', () => kirora.openInbox())}
            colors={colors}
          />
        </Section>

        <Section title="Consent" colors={colors}>
          <View style={styles.row}>
            <Text style={styles.label}>Track behaviour</Text>
            <Switch
              value={!!state?.trackingConsent}
              onValueChange={on =>
                run('Tracking consent', () => kirora.setTrackingConsent(on))
              }
            />
          </View>
        </Section>

        <Section title="Push" colors={colors}>
          <Row label="Status" value={pushStatus ?? '…'} colors={colors} />
          <Row
            label="Token"
            value={state?.pushToken ?? '—'}
            colors={colors}
            shareable={!!state?.pushToken}
          />
          <Action
            label="Ask for permission"
            onPress={() =>
              run('Permission', () => kirora.requestPushPermission())
            }
            colors={colors}
          />
          <View style={styles.row}>
            <Text style={styles.label}>Marketing messages</Text>
            <Switch
              value={!!state?.pushConsent}
              disabled={!signedIn}
              onValueChange={on =>
                run('Marketing consent', () => kirora.setPushConsent(on))
              }
            />
          </View>
          {lastPush ? (
            <View style={styles.block}>
              <Text style={styles.label}>
                Last notification ({lastPush.event.toLowerCase()})
              </Text>
              <Text style={styles.json} selectable>
                {JSON.stringify(lastPush.data, null, 2)}
              </Text>
            </View>
          ) : null}
          {!CONFIG.pushEnabled ? (
            <Text style={styles.note}>
              Push is off in this build. See README.
            </Text>
          ) : null}
        </Section>

        <Section title="Device" colors={colors}>
          <Row
            label="Device ID"
            value={state?.deviceId ?? '—'}
            colors={colors}
            shareable={!!state?.deviceId}
          />
          <Row
            label="Session ID"
            value={state?.sessionId ?? '—'}
            colors={colors}
            shareable={!!state?.sessionId}
          />
        </Section>
      </ScrollView>
      {/* The outcome of the last action stays on screen, wherever the list is scrolled to. */}
      <View style={[styles.statusBar, { paddingBottom: insets.bottom + 12 }]}>
        <Text style={styles.muted} accessibilityLiveRegion="polite">
          {message}
        </Text>
      </View>
    </View>
  );
}

function Section({
  title,
  children,
  colors,
}: {
  title: string;
  children: React.ReactNode;
  colors: Colors;
}) {
  const styles = createStyles(colors);
  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <View style={styles.card}>{children}</View>
    </View>
  );
}

/** A labelled value. A shareable one opens the share sheet (which can copy it) when tapped. */
function Row({
  label,
  value,
  colors,
  shareable,
}: {
  label: string;
  value: string;
  colors: Colors;
  shareable?: boolean;
}) {
  const styles = createStyles(colors);
  return (
    <Pressable
      disabled={!shareable}
      onPress={() => Share.share({ message: value })}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.5 }]}
    >
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value} numberOfLines={1} ellipsizeMode="middle">
        {value}
      </Text>
    </Pressable>
  );
}

function Action({
  label,
  onPress,
  colors,
  destructive,
}: {
  label: string;
  onPress: () => void;
  colors: Colors;
  destructive?: boolean;
}) {
  const styles = createStyles(colors);
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.5 }]}
      accessibilityRole="button"
    >
      <Text
        style={[
          styles.label,
          { color: destructive ? '#D93636' : colors.tint, fontWeight: '600' },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const createStyles = (colors: Colors) =>
  StyleSheet.create({
    title: { fontSize: 32, fontWeight: '700', color: colors.text },
    muted: { fontSize: 13, color: colors.muted },
    note: { fontSize: 13, color: colors.muted, padding: 14 },
    statusBar: {
      backgroundColor: colors.card,
      paddingTop: 12,
      paddingHorizontal: 20,
    },
    block: { padding: 14, gap: 8 },
    json: {
      fontSize: 12,
      color: colors.muted,
      fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }),
    },
    sectionTitle: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.muted,
      textTransform: 'uppercase',
      marginLeft: 4,
    },
    card: {
      backgroundColor: colors.card,
      borderRadius: 12,
      overflow: 'hidden',
    },
    row: {
      minHeight: 48,
      paddingHorizontal: 14,
      paddingVertical: 10,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 16,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.line,
    },
    label: { fontSize: 16, color: colors.text },
    value: { fontSize: 16, color: colors.muted, flexShrink: 1 },
  });

export default function App() {
  const dark = useColorScheme() === 'dark';
  return (
    <SafeAreaProvider>
      <StatusBar barStyle={dark ? 'light-content' : 'dark-content'} />
      <Root />
    </SafeAreaProvider>
  );
}
