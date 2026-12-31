// In-app messages and the inbox inside React Native's own layouts. `e2e/android.mjs` drives it as
// it does `App.tsx`: keep the labels, the IDs and the log format.
import React, { useRef, useState } from 'react';
import { FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { KiroraElement, KiroraInbox, KiroraInboxButton, KiroraPlacement } from '@kirora/react-native';

export type Action = [label: string, run: () => unknown];

export function Buttons({ actions }: { actions: Action[] }) {
  return (
    <View style={styles.buttons}>
      {actions.map(([id, run]) => (
        <Pressable key={id} testID={id} accessibilityLabel={id} onPress={() => void run()} style={styles.button}>
          <Text style={styles.buttonText}>{id}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/** What a tooltip points at, named by its element ID. */
function Target({ id }: { id: string }) {
  return (
    <KiroraElement elementId={id} style={styles.target}>
      <Text>{id}</Text>
    </KiroraElement>
  );
}

/** Rows that React Native takes away while they're out of view, and makes again. */
function Feed({ log }: { log: (line: string) => void }) {
  const list = useRef<FlatList>(null);
  const scrollTo = (id: string, index: number): Action => [
    id,
    () => { list.current?.scrollToIndex({ index, animated: false }); log(`${id}: ok`); }
  ];
  return (
    <View style={styles.scroll}>
      <Buttons actions={[scrollTo('feedDown', 60), scrollTo('feedUp', 0)]} />
      <FlatList
        ref={list}
        data={Array.from({ length: 80 }, (_, i) => i)}
        keyExtractor={String}
        windowSize={3}
        getItemLayout={(_, index) => ({ length: 200, offset: 200 * index, index })}
        renderItem={({ item }) => (
          <View style={styles.row}>
            {item === 0 ? <KiroraPlacement placementId="feed_top" /> : item === 61 ? <Target id="feed_row" /> : <Text>row {item}</Text>}
          </View>
        )}
      />
    </View>
  );
}

export default function InAppScreen({ log, actions }: { log: (line: string) => void; actions: Action[] }) {
  const [showSpacer, setShowSpacer] = useState(true);
  const [showLateTarget, setShowLateTarget] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [showInbox, setShowInbox] = useState(false);
  const [showFeed, setShowFeed] = useState(false);
  const toggle = (id: string, change: () => void): Action => [id, () => { change(); log(`${id}: ok`); }];

  return (
    <View style={styles.root}>
      <Buttons
        actions={[
          ...actions,
          toggle('bringIn', () => setShowSpacer(false)),
          toggle('mountLate', () => setShowLateTarget(true)),
          toggle('openModal', () => setModalOpen(true)),
          toggle('inboxList', () => setShowInbox((on) => !on)),
          toggle('feed', () => setShowFeed(true))
        ]}
      />
      <KiroraInboxButton testID="inboxButton" />
      {showInbox ? (
        <KiroraInbox />
      ) : showFeed ? (
        <Feed log={log} />
      ) : (
        <ScrollView style={styles.scroll}>
          <KiroraPlacement placementId="home_top" />
          <Text style={styles.after}>below the placement</Text>
          {/* Taken away to bring `moved` on screen by layout alone, with no scrolling. */}
          {showSpacer && <View style={styles.tall} />}
          <Target id="moved" />
          <View style={styles.tall} />
          <Target id="far_down" />
          <View style={styles.tall} />
        </ScrollView>
      )}
      {showLateTarget && <Target id="late" />}
      <Target id="fixed" />
      <Modal visible={modalOpen} onRequestClose={() => setModalOpen(false)}>
        <View style={styles.modal}>
          <Buttons actions={[toggle('closeModal', () => setModalOpen(false))]} />
          <KiroraPlacement placementId="in_modal" />
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  button: { backgroundColor: '#1f4bd8', paddingHorizontal: 8, paddingVertical: 6, borderRadius: 4 },
  buttonText: { color: '#fff', fontSize: 11 },
  scroll: { flex: 1, backgroundColor: '#f4f4f4' },
  after: { padding: 12, backgroundColor: '#dff5df' },
  tall: { height: 1500 },
  row: { height: 200, justifyContent: 'center' },
  target: { alignSelf: 'center', padding: 14, margin: 8, backgroundColor: '#ffd9a0' },
  modal: { flex: 1, padding: 40, gap: 20 }
});
