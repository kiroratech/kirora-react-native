// In-app messages for `fake-kirora.mjs` to send, in Kirora's message format.

const color = (light, dark) => ({ light, dark });
const theme = {
  colors: {
    background: color('#FFFFFF', '#1C1C1E'),
    text: color('#111111', '#F2F2F2'),
    accent: color('#2950D9', '#7C9BFF'),
    buttonText: color('#FFFFFF', '#0B0B0B')
  }
};

const message = (messageId, display, steps) => ({
  format: '1.0',
  messageId,
  dispatchId: `dispatch-${messageId}`,
  revision: 1,
  priority: 1,
  expiresAt: '2099-01-01T00:00:00Z',
  language: 'en',
  direction: 'ltr',
  display,
  ...(steps && { theme, steps })
});

/** One step: `text`, and a button named `label` that runs `actions`. */
export const step = (id, text, label, actions, extra = {}) => ({
  id,
  ...extra,
  root: {
    type: 'column',
    gap: 8,
    padding: 16,
    children: [{ type: 'text', id: `${id}-text`, text }, { type: 'button', id: `${id}-button`, text: label, actions }]
  }
});

export const dismiss = [{ type: 'dismiss' }];
export const goTo = (stepId) => [{ type: 'goToStep', stepId }];

export const tooltip = (id, elementId, steps = [step('one', `Tip for ${elementId}`, 'Got it', dismiss)]) =>
  message(id, { mode: 'tooltip', elementId, position: 'auto' }, steps);
export const inline = (id, placementId, steps) => message(id, { mode: 'inline', placementId }, steps);
export const modal = (id, steps) => message(id, { mode: 'modal', position: 'center' }, steps);

export const inboxEntry = (id, title) => ({
  delivery: message(id, {
    mode: 'inbox',
    title,
    body: 'The whole text of the message.',
    actionUrl: 'kiroraexample://inbox',
    sentAt: '2026-12-01T09:30:00Z'
  }),
  read: false,
  deletable: true
});
