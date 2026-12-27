import * as React from 'react';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

const rn = {
  Platform: { OS: 'ios' },
  NativeModules: {} as Record<string, unknown>,
  UIManager: { hasViewManagerConfig: (_name: string) => true },
  StyleSheet: { flatten: (style: unknown) => Object.assign({}, ...[style].flat(5).filter(Boolean)) },
  requireNativeComponent: jest.fn((name: string) => name),
  View: 'View'
};
jest.mock('react-native', () => rn);

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let kirora: typeof import('../components');
let Kirora: typeof import('../Kirora').Kirora;
beforeEach(() => {
  rn.Platform.OS = 'ios';
  rn.NativeModules = { KiroraSdk: {} };
  rn.UIManager.hasViewManagerConfig = () => true;
  rn.requireNativeComponent.mockClear();
  jest.isolateModules(() => {
    // The components keep their native views: a fresh copy for each test, with the test's own React.
    jest.doMock('react', () => React);
    kirora = require('../components');
    Kirora = require('../Kirora').Kirora;
  });
});
afterEach(() => jest.restoreAllMocks());

const render = (element: ReturnType<typeof createElement>): ReactTestRenderer => {
  let out!: ReactTestRenderer;
  act(() => {
    out = create(element);
  });
  return out;
};
const styleOf = (node: any) => rn.StyleSheet.flatten(node.props.style);

test('a placement takes no room until its message says how tall it is, and none once it leaves', () => {
  const out = render(createElement(kirora.KiroraPlacement, { placementId: 'home_top', style: { marginVertical: 12 } }));
  const view = () => out.root.findByType('KiroraPlacement' as any);
  const tell = (height: number) => act(() => view().props.onKiroraHeightChange({ nativeEvent: { height } }));
  expect(styleOf(view())).toMatchObject({ height: 0, marginTop: 0, marginBottom: 0, alignSelf: 'stretch' });
  // An empty bordered box would show otherwise.
  expect(styleOf(view())).toMatchObject({ minHeight: 0, paddingTop: 0, paddingBottom: 0, borderTopWidth: 0, borderBottomWidth: 0 });
  tell(107);
  expect(styleOf(view())).toEqual({ height: 107, minHeight: 107, maxHeight: 107, marginVertical: 12, alignSelf: 'stretch' });
  tell(0);
  expect(styleOf(view())).toMatchObject({ height: 0, marginTop: 0 });
});

test('a placement is as tall as its message with a style that would stretch it', () => {
  const style = { flex: 1, minHeight: 200, aspectRatio: 2 };
  const out = render(createElement(kirora.KiroraPlacement, { placementId: 'home_top', style }));
  const view = () => out.root.findByType('KiroraPlacement' as any);
  // React Native keeps to minHeight and maxHeight whatever `flex` says. `flex` stays, for the width in a row.
  expect(styleOf(view())).toMatchObject({ flex: 1, height: 0, minHeight: 0, maxHeight: 0, aspectRatio: undefined });
  act(() => view().props.onKiroraHeightChange({ nativeEvent: { height: 107 } }));
  expect(styleOf(view())).toMatchObject({ flex: 1, height: 107, minHeight: 107, maxHeight: 107, aspectRatio: undefined });
});

test("a placement whose ID changes doesn't keep the last message's height", () => {
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const at = (placementId: string) => createElement(kirora.KiroraPlacement, { placementId });
  const out = render(at('home_top'));
  const view = () => out.root.findByType('KiroraPlacement' as any);
  for (const next of [['home_end'], ['', 'home_top']]) {
    act(() => view().props.onKiroraHeightChange({ nativeEvent: { height: 107 } }));
    for (const id of next) act(() => out.update(at(id)));
    expect(styleOf(view()).height).toBe(0);
  }
});

test('an ID Kirora refuses never reaches the native SDK, and is logged once', () => {
  const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const out = render(createElement(kirora.KiroraPlacement, { placementId: 'home top' }));
  act(() => out.update(createElement(kirora.KiroraPlacement, { placementId: 'home top' })));
  expect(out.toJSON()).toBeNull();
  expect(log.mock.calls.filter(([message]) => String(message).startsWith('[Kirora]'))).toHaveLength(1);
  act(() => out.update(createElement(kirora.KiroraPlacement, { placementId: 'home_top' })));
  expect(out.root.findAllByType('KiroraPlacement' as any)).toHaveLength(1);
});

test("with logLevel 'none' the components log nothing", () => {
  const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const refuse = () => {
    render(createElement(kirora.KiroraPlacement, { placementId: 'home top' }));
    render(createElement(kirora.KiroraInbox, {}));
    return log.mock.calls.filter(([message]) => String(message).startsWith('[Kirora]')).length;
  };
  rn.UIManager.hasViewManagerConfig = () => false;
  new Kirora({ clientKey: 'kirora_pk_p', logLevel: 'none' }, { native: null });
  expect(refuse()).toBe(0);
  new Kirora({ clientKey: 'kirora_pk_p', logLevel: 'error' }, { native: null });
  log.mockClear();
  expect(refuse()).toBe(1);
});

test('an element draws its children, with a marker over them that touches pass through', () => {
  const out = render(createElement(kirora.KiroraElement, { elementId: 'checkout', testID: 'wrap' }, createElement('Child')));
  const tree = out.toJSON() as any;
  expect(tree.props).toMatchObject({ testID: 'wrap', collapsable: false });
  expect(tree.children.map((c: any) => c.type)).toEqual(['Child', 'KiroraElementMarker']);
  expect(tree.children[1].props).toMatchObject({ elementId: 'checkout', pointerEvents: 'none' });
});

test('an element with an ID Kirora refuses still draws its children', () => {
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const tree = render(createElement(kirora.KiroraElement, { elementId: '' }, createElement('Child'))).toJSON() as any;
  expect(tree.children.map((c: any) => c.type)).toEqual(['Child']);
});

test('the inbox button is 48 by 48 and the inbox fills its parent, unless styled', () => {
  const button = render(createElement(kirora.KiroraInboxButton, {})).root.findByType('KiroraInboxButton' as any);
  expect(styleOf(button)).toEqual({ width: 48, height: 48 });
  const inbox = render(createElement(kirora.KiroraInbox, { style: { height: 300 } })).root.findByType('KiroraInbox' as any);
  // With `flex: 1` as well, React Native ignores the height.
  expect(styleOf(inbox)).toEqual({ height: 300 });
  const filling = render(createElement(kirora.KiroraInbox, {})).root.findByType('KiroraInbox' as any);
  expect(styleOf(filling)).toEqual({ flex: 1 });
});

test('in an app built without the views, only the children of an element draw, and it is logged once', () => {
  const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  rn.UIManager.hasViewManagerConfig = () => false;
  const element = createElement(kirora.KiroraElement, { elementId: 'a' }, createElement('Child'));
  expect((render(element).toJSON() as any).children.map((c: any) => c.type)).toEqual(['Child']);
  render(element);
  expect(render(createElement(kirora.KiroraInbox, {})).toJSON()).toBeNull();
  expect(log.mock.calls.filter(([message]) => String(message).includes('KiroraElementMarker'))).toHaveLength(1);
  expect(rn.requireNativeComponent).not.toHaveBeenCalled();
});

test('two of the same component register the native view once', () => {
  render(createElement(kirora.KiroraInboxButton, {}));
  render(createElement(kirora.KiroraInboxButton, {}));
  expect(rn.requireNativeComponent).toHaveBeenCalledTimes(1);
});

test.each(['unlinked', 'web'])('with no native SDK (%s) only the children of an element draw', (where) => {
  if (where === 'web') rn.Platform.OS = 'web';
  else rn.NativeModules = {};
  expect(render(createElement(kirora.KiroraPlacement, { placementId: 'home_top' })).toJSON()).toBeNull();
  expect(render(createElement(kirora.KiroraInboxButton, {})).toJSON()).toBeNull();
  expect(render(createElement(kirora.KiroraInbox, {})).toJSON()).toBeNull();
  const tree = render(createElement(kirora.KiroraElement, { elementId: 'a' }, createElement('Child'))).toJSON() as any;
  expect(tree.children.map((c: any) => c.type)).toEqual(['Child']);
  expect(rn.requireNativeComponent).not.toHaveBeenCalled();
});
