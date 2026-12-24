import { createElement, type ReactElement } from 'react';
import type { KiroraElementProps, KiroraInboxButtonProps, KiroraInboxProps, KiroraPlacementProps } from './components';

declare const require: (id: string) => any;

// The components of the Jest mock (jest.ts).

export const KiroraPlacement = (_props: KiroraPlacementProps): ReactElement | null => null;
export const KiroraInboxButton = (_props: KiroraInboxButtonProps): ReactElement | null => null;
export const KiroraInbox = (_props: KiroraInboxProps): ReactElement | null => null;
/** A plain `View`, as in the app, so tests can find it by its `testID`. */
export const KiroraElement = ({ elementId: _elementId, ...props }: KiroraElementProps): ReactElement =>
  createElement(require('react-native').View, props);
