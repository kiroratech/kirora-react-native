# Changelog

## 0.2.0

- In-app messages, on by default when your workspace has them on: banners, modals, full-screen
  messages, inline messages and tooltips. New options: `inApp`, `linkSchemes`, `allowCustomHtml`
  and `handleInAppAction`. New methods: `pauseInApp`, `resumeInApp`, `showMessage` and
  `onInAppEvent`.
- The inbox: Kirora's button, panel and list, or a list of your own. New option: `inboxTheme`. New
  methods: `openInbox`, `closeInbox`, `setInboxTheme`, `onInboxChange`, `getInboxMessages`,
  `fetchNextInboxPage`, `markInboxMessageRead`, `markAllInboxMessagesRead`, `deleteInboxMessage`
  and `openInboxMessage`.
- Light and dark mode for in-app messages and the inbox. New option: `colorScheme`. New method:
  `setColorScheme`.
- The inbox's own words in your app's language. New option: `language`. New method: `setLanguage`.
- Components: `KiroraPlacement`, `KiroraElement`, `KiroraInboxButton` and `KiroraInbox`.
- `handleDeepLink` is also asked about links in in-app and inbox messages.
- Fixed: `identify()`, `logout()`, `setPushConsent()` and `track()` calls made one after the other could
  run out of order, so an event or a push choice could be recorded for the wrong user, or a user could
  stay signed in after `logout()`.
- Fixed: `setPushEnabled(false)` called during a slow sign-in was lost if the app closed before the
  sign-in finished, so the device could keep getting pushes. The choice is now saved at once, and of
  several quick calls the last one wins.
- Fixed: on iOS, an event lost all its properties when one of them held half an emoji, as cutting a
  string can leave.
- Fixed: the same function added twice as a notification listener counted once, so removing one
  removed both.
- A push icon or accent colour that Android can't use, and a callback that isn't a function, are now
  logged instead of ignored without a word.
- Android needs Android Gradle Plugin 8.6 or later. The native Android SDK is now 0.2.0, which adds
  Jetpack Compose to your app.

## 0.1.0

First release: events, screens, sessions, identity, consent and push over Kirora's native
Android SDK (`io.kirora:android-sdk` 0.1.0, Maven Central) and iOS SDK (0.1.0, bundled in this
package).

