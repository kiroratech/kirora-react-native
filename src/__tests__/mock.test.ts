import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import * as mock from '../jest';
import * as real from '../index';

jest.mock('react-native', () => ({ View: 'View' }));

test('the Jest mock has every method and export of the real SDK', () => {
  const k = new mock.Kirora({ clientKey: 'kirora_pk_t' });
  const methods = Object.getOwnPropertyNames(real.Kirora.prototype).filter((m) => m !== 'constructor');
  for (const m of methods) expect(typeof (k as any)[m]).toBe('function');
  expect(Object.keys(mock).sort()).toEqual(Object.keys(real).sort());
});

test('its methods answer as a working SDK would and record their calls', async () => {
  const k = new mock.Kirora({ clientKey: 'kirora_pk_t' });
  k.track('Order Completed', { id: 1 });
  expect(k.track).toHaveBeenCalledWith('Order Completed', { id: 1 });
  await expect(k.identify()).resolves.toBeUndefined();
  expect((await k.getState()).isInitialized).toBe(true);
});

test('its KiroraElement is a View with the same props and children', () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  jest.spyOn(console, 'error').mockImplementation(() => undefined); // react-test-renderer says it's deprecated
  let out!: ReactTestRenderer;
  act(() => {
    out = create(createElement(mock.KiroraElement, { elementId: 'checkout', testID: 'wrap' }, createElement('Child')));
  });
  expect(out.toJSON()).toMatchObject({ type: 'View', props: { testID: 'wrap' }, children: [{ type: 'Child' }] });
  jest.restoreAllMocks();
});
