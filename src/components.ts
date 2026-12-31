import { createElement, type ReactElement, type ReactNode, useEffect, useState } from 'react';
import type { ViewProps } from 'react-native';
import { logError } from './log';

declare const require: (id: string) => any;

export interface KiroraPlacementProps extends Omit<ViewProps, 'children'> {
  /** As named in Kirora: 1 to 64 letters, digits, hyphens and underscores. */
  placementId: string;
}

export type KiroraInboxButtonProps = Omit<ViewProps, 'children'>;

export type KiroraInboxProps = Omit<ViewProps, 'children'>;

export interface KiroraElementProps extends ViewProps {
  /** As named in Kirora: 1 to 64 letters, digits, hyphens and underscores. */
  elementId: string;
  children?: ReactNode;
}

type NativeViewName = 'KiroraPlacement' | 'KiroraInboxButton' | 'KiroraInbox' | 'KiroraElementMarker';

const nativeViews = new Map<NativeViewName, any>();

/**
 * The SDK's native view, or null where the native module isn't linked (Expo Go) and on other
 * platforms, where React Native would show an error in its place. Null too in an app built with a
 * version that lacks the view, which got this JavaScript over the air. Made once: React Native
 * refuses the same name twice.
 */
function getNativeView(name: NativeViewName): any {
  if (nativeViews.has(name)) return nativeViews.get(name);
  const { NativeModules, Platform, requireNativeComponent, UIManager } = require('react-native');
  if ((Platform.OS !== 'android' && Platform.OS !== 'ios') || !NativeModules?.KiroraSdk) return null;
  if (!UIManager.hasViewManagerConfig(name)) {
    logError(`This build of the app has no ${name} view: rebuild it with the installed @kirora/react-native`);
    nativeViews.set(name, null);
    return null;
  }
  const view = requireNativeComponent(name);
  nativeViews.set(name, view);
  return view;
}

/** Whether Kirora takes `id`. One it doesn't is logged, and never reaches the native SDK. */
function useIsValidId(prop: string, id: unknown): boolean {
  const isValid = typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id);
  useEffect(() => {
    if (!isValid) logError(`${prop} must be 1 to 64 letters, digits, hyphens or underscores: ${JSON.stringify(id)}`);
  }, [prop, id, isValid]);
  return isValid;
}

/**
 * Where an inline in-app message goes in your screen. It is as tall as its message, and takes no
 * room while there is none, whatever its style.
 *
 * ```tsx
 * <KiroraPlacement placementId="home_top" style={{ marginVertical: 12 }} />
 * ```
 */
export function KiroraPlacement(props: KiroraPlacementProps): ReactElement | null {
  const isValid = useIsValidId('placementId', props.placementId);
  const NativeView = getNativeView('KiroraPlacement');
  // A new view for each ID: the height of one's message is never left to another.
  return NativeView && isValid ? createElement(SizedPlacement, { ...props, NativeView, key: props.placementId }) : null;
}

/**
 * Over the app's style: exactly this tall. `flex: 1` would win over `height` alone, and is left in
 * because in a row it gives the width.
 */
const exactHeight = (height: number) => ({ height, minHeight: height, maxHeight: height, aspectRatio: undefined });

/** Over the app's style while there is no message: each of these would leave a gap. */
const NO_ROOM = {
  ...exactHeight(0), marginTop: 0, marginBottom: 0, paddingTop: 0, paddingBottom: 0, borderTopWidth: 0, borderBottomWidth: 0
};

function SizedPlacement({ NativeView, placementId, style, ...props }: KiroraPlacementProps & { NativeView: any }): ReactElement {
  const [height, setHeight] = useState(0);
  return createElement(NativeView, {
    ...props,
    placementId,
    // It needs its width even with no height: the message is measured at it.
    style: [{ alignSelf: 'stretch' }, style, height > 0 ? exactHeight(height) : NO_ROOM],
    onKiroraHeightChange: (event: { nativeEvent: { height: number } }) => setHeight(event.nativeEvent.height)
  });
}

/**
 * Kirora's inbox button, with the workspace's icon and the unread count. It opens Kirora's inbox
 * panel. Keep it at least 48 by 48.
 */
export function KiroraInboxButton({ style, ...props }: KiroraInboxButtonProps): ReactElement | null {
  const NativeView = getNativeView('KiroraInboxButton');
  return NativeView && createElement(NativeView, { ...props, style: [{ width: 48, height: 48 }, style] });
}

/**
 * The user's inbox, in a screen or tab of your own. It fills its parent unless you give it a size,
 * and scrolls by itself: don't put it in a `ScrollView`. Empty while nobody is signed in.
 */
export function KiroraInbox({ style, ...props }: KiroraInboxProps): ReactElement | null {
  const NativeView = getNativeView('KiroraInbox');
  if (!NativeView) return null;
  const { StyleSheet } = require('react-native');
  // `flex: 1` would win over a height.
  const hasHeight = StyleSheet.flatten(style)?.height != null;
  return createElement(NativeView, { ...props, style: hasHeight ? style : [{ flex: 1 }, style] });
}

/**
 * Marks its children as the element a tooltip points at. It is a `View`, so it takes a `View`'s
 * props, and always draws its children.
 *
 * ```tsx
 * <KiroraElement elementId="checkout_button">
 *   <Button title="Check out" onPress={checkOut} />
 * </KiroraElement>
 * ```
 */
export function KiroraElement({ elementId, children, ...props }: KiroraElementProps): ReactElement {
  const { View } = require('react-native');
  const isValid = useIsValidId('elementId', elementId);
  const Marker = getNativeView('KiroraElementMarker');
  // An empty native view over the children, which touches pass through.
  const marker = Marker && isValid
    ? createElement(Marker, { elementId, pointerEvents: 'none', style: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } })
    : null;
  return createElement(View, { collapsable: false, ...props }, children, marker);
}
