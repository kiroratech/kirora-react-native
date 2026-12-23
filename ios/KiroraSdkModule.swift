import Foundation
import React

/// Hands the JavaScript `Kirora` class to the native Kirora iOS SDK, with the same methods and
/// events as the Android module, so `NativeBackend` drives both. The SDK does the work; this
/// only forwards calls and carries the app's answers back:
///
/// - `fetchUserToken`: the SDK asks with a `KiroraTokenRequest` event; the answer comes back
///   through `resolveToken`. Late or stale answers are discarded by the SDK.
/// - `handleDeepLink` and `onForegroundNotification`: asked with an event and answered through
///   `resolveAnswer`. With no answer in 1.5 s the SDK acts as if there
///   were no callback. In-app and inbox links ask `handleDeepLink` too.
/// - `handleInAppAction`: told with `KiroraInAppAction`, and answers nothing.
/// - Taps: the SDK reports them itself, then hands them to the tap listener, which sends
///   `KiroraNotificationClicked` while JavaScript listens. Taps from before that are held by
///   the SDK (the latest ten) and delivered when it does.
///
/// `beforeSend` runs in JavaScript before `track` is called; the APNs token and the push
/// callbacks reach the SDK by themselves (see `KiroraSdkLaunch`).
@objc(KiroraSdk)
final class KiroraSdkModule: RCTEventEmitter, @unchecked Sendable {
    static let tokenRequestEvent = "KiroraTokenRequest"
    static let foregroundEvent = "KiroraForegroundNotification"
    static let deepLinkEvent = "KiroraDeepLink"
    static let clickedEvent = "KiroraNotificationClicked"
    static let receivedEvent = "KiroraNotificationReceived"
    static let authenticationFailedEvent = "KiroraAuthenticationFailed"
    static let inAppEvent = "KiroraInAppEvent"
    static let inboxEvent = "KiroraInboxChange"
    static let inAppActionEvent = "KiroraInAppAction"
    /// The SDK stops waiting after this too; answers after it are dropped.
    static let callbackTimeout: TimeInterval = 1.5

    private let lock = NSLock()
    private var kirora: Kirora?
    private var listening = false
    private var clicksOn = false
    /// At the app's `logLevel`, for this module's own logs.
    private var log = Log(level: .error)
    /// The current client's listeners, while JavaScript listens.
    private var inAppListener: KiroraListenerRegistration?
    private var inboxListener: KiroraListenerRegistration?
    /// Set once the bridge tears the module down: a setup still finishing then installs nothing.
    private var invalidated = false
    /// The latest `setPushEnabled`: the next one waits for it.
    private var pushChange: Task<Void, Never>?
    /// Asks waiting for JavaScript's answer: whether a link was opened, or a push is shown.
    private var pending: [String: (answer: CheckedContinuation<Bool, Never>, fallback: Bool)] = [:]

    /// One for the module's life, so a token request survives a new `configure`.
    private lazy var tokenRequests = KiroraWrapper.TokenRequests { [weak self] requestId in
        self?.requestToken(requestId)
    }

    // `override`: RCTEventEmitter already answers this (React Native 0.88 requires the keyword).
    @objc override static func requiresMainQueueSetup() -> Bool { false }

    override func supportedEvents() -> [String]! {
        [Self.tokenRequestEvent, Self.foregroundEvent, Self.deepLinkEvent, Self.clickedEvent, Self.receivedEvent,
         Self.authenticationFailedEvent, Self.inAppEvent, Self.inboxEvent, Self.inAppActionEvent]
    }

    override func startObserving() { locked { listening = true } }
    override func stopObserving() { locked { listening = false } }

    override func invalidate() {
        locked {
            invalidated = true
            // Not "set up with no handler": the next JavaScript context may set one, so taps are
            // held and a tap's link waits for it again (10 s at most) instead of opening at once.
            KiroraWrapper.wrapperDetached()
            clicksOn = false
        }
        stopInAppEvents()
        takeKirora()?.destroy()
        locked { () -> [(answer: CheckedContinuation<Bool, Never>, fallback: Bool)] in
            defer { pending = [:] }
            return Array(pending.values)
        }.forEach { $0.answer.resume(returning: $0.fallback) }
        super.invalidate()
    }

    // MARK: - Setup

    @objc(configure:resolver:rejecter:)
    func configure(_ options: NSDictionary, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        let string = { (key: String) in options[key] as? String }
        let flag = { (key: String) in (options[key] as? Bool) ?? false }

        let logLevel = LogLevel(rawValue: string("logLevel") ?? "error") ?? .error
        locked { log = Log(level: logLevel) }
        if let version = string("sdkVersion") {
            KiroraWrapper.setSDK(name: "kirora-react-native", version: version)
        }
        let requests = tokenRequests
        let push: KiroraPushOptions? = flag("push") ? KiroraPushOptions(pushAppId: string("pushAppId")) : nil
        // Optional, as the SDK's option is: nil or empty counts as a failed fetch.
        var fetchUserToken: (@Sendable () async throws -> String?)?
        if flag("hasTokenProvider") {
            fetchUserToken = { try await requests.fetchUserToken() }
        }
        var onAuthenticationFailed: (@MainActor @Sendable (AuthenticationFailureReason) -> Void)?
        if flag("hasAuthenticationFailedHandler") {
            onAuthenticationFailed = { [weak self] reason in self?.sendAuthenticationFailed(reason) }
        }
        // Only when the app has one: without it, the SDK says such an action failed.
        var handleInAppAction: (@MainActor @Sendable (KiroraInAppAction) -> Void)?
        if flag("hasInAppActionHandler") {
            handleInAppAction = { [weak self] action in self?.sendInAppAction(action) }
        }
        let kiroraOptions = KiroraOptions(
            clientKey: string("clientKey") ?? "",
            fetchUserToken: fetchUserToken,
            onAuthenticationFailed: onAuthenticationFailed,
            push: push,
            requireTrackingConsent: flag("requireTrackingConsent"),
            trackSessions: (options["trackSessions"] as? Bool) ?? true,
            trackAppLifecycle: flag("trackAppLifecycle"),
            logLevel: logLevel,
            apiUrl: string("apiUrl") ?? "https://api.kirora.io",
            inApp: KiroraInAppOptions(enabled: (options["inApp"] as? Bool) ?? true, startPaused: flag("inAppStartPaused")),
            linkSchemes: (options["linkSchemes"] as? [String]) ?? [],
            allowCustomHtml: flag("allowCustomHtml"),
            handleInAppAction: handleInAppAction,
            inboxTheme: (options["inboxTheme"] as? [String: Any]).map(Self.inboxTheme)
        )
        // Process-wide in the SDK, like taps: they reach it through iOS, not a client.
        var deepLink: (@Sendable (URL) async -> Bool)?
        if flag("hasDeepLinkHandler") {
            deepLink = { [weak self] url in
                await self?.ask(Self.deepLinkEvent, ["url": url.absoluteString], fallback: false) ?? false
            }
        }
        var foreground: (@Sendable ([String: Any]) async -> Bool)?
        if flag("hasForegroundHandler") {
            foreground = { [weak self] data in
                await self?.ask(Self.foregroundEvent, ["data": Self.notificationData(data)], fallback: true) ?? true
            }
        }
        guard setWrapperHandlers(deepLink, foreground) else {
            return reject("KIRORA_ERROR", "Kirora was stopped", nil)
        }

        // A new client starts with no notification events: its JavaScript turns on what it
        // listens for, so taps are held by the SDK until then, not sent to nobody.
        setNotificationEvents(false, received: false)
        stopInAppEvents()
        let previous = locked { kirora }
        previous?.destroy()
        let created = Kirora(options: kiroraOptions)
        let installed = locked { () -> Bool in
            guard !invalidated else { return false }
            kirora = created
            return true
        }
        guard installed else {
            created.destroy()
            return reject("KIRORA_ERROR", "Kirora was stopped", nil)
        }
        // Whether tracking is allowed now, so JavaScript's beforeSend never sees an event it isn't allowed to.
        resolve(["trackingConsent": created.trackingConsent])
    }

    // MARK: - Methods

    @objc(identify:resolver:rejecter:)
    func identify(_ token: String?, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        guard let kirora = currentOrReject(reject) else { return }
        // Called here, not in the task: it takes its place before the next call arrives, so an
        // event tracked next never joins the wrong user. The same goes for `logout` and
        // `setPushConsent`.
        let signIn = kirora.startIdentify(token.flatMap { $0.isEmpty ? nil : $0 })
        settle(reject) {
            try await signIn.value
            resolve(nil)
        }
    }

    @objc(logout:rejecter:)
    func logout(_ resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        guard let kirora = currentOrReject(reject) else { return }
        let signOut = kirora.startLogout()
        settle(reject) {
            await signOut.value
            resolve(nil)
        }
    }

    @objc(track:propertiesJson:)
    func track(_ name: String, propertiesJson: String) {
        guard let kirora = current() else { return }
        // A JSON object from JavaScript, already through beforeSend there.
        let properties = propertiesJson.data(using: .utf8)
            .flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
        if properties == nil {
            locked { log }.error("\(name) is tracked without its properties: they can't be read")
        }
        kirora.track(name, properties: properties ?? [:])
    }

    @objc(trackScreenView:)
    func trackScreenView(_ name: String) {
        current()?.trackScreenView(name)
    }

    @objc(setTrackingConsent:)
    func setTrackingConsent(_ granted: Bool) {
        current()?.setTrackingConsent(granted)
    }

    @objc(setPushConsent:resolver:rejecter:)
    func setPushConsent(_ granted: Bool, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        guard let kirora = currentOrReject(reject) else { return }
        let choice = kirora.startSetPushConsent(granted)
        settle(reject) {
            try await choice.value
            resolve(nil)
        }
    }

    @objc(requestPushPermission:rejecter:)
    func requestPushPermission(_ resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        withKirora(reject) { kirora in resolve(await kirora.requestPushPermission().rawValue) }
    }

    @objc(getPushStatus:rejecter:)
    func getPushStatus(_ resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        withKirora(reject) { kirora in resolve(await kirora.getPushStatus().rawValue) }
    }

    @objc(setPushEnabled:resolver:rejecter:)
    func setPushEnabled(_ enabled: Bool, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        guard let kirora = currentOrReject(reject) else { return }
        // Queued here, not in a task: the app's last choice is the one that stays.
        let change = locked { () -> Task<Void, Never> in
            let previous = pushChange
            let next = Task {
                await previous?.value
                await kirora.setPushEnabled(enabled)
            }
            pushChange = next
            return next
        }
        settle(reject) {
            await change.value
            resolve(nil)
        }
    }

    @objc(flush:rejecter:)
    func flush(_ resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        withKirora(reject) { kirora in
            await kirora.flush()
            resolve(nil)
        }
    }

    /// The SDK's snapshot, read on the device: no prompt, no network call.
    @objc(getState:rejecter:)
    func getState(_ resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        // Null (the empty state, in JavaScript) before set-up or after destroy: never a rejection.
        guard let state = current()?.getState() else {
            resolve(nil)
            return
        }
        resolve([
            "isInitialized": state.isInitialized,
            "isIdentified": state.isIdentified,
            "deviceId": state.deviceId ?? NSNull(),
            "sessionId": state.sessionId ?? NSNull(),
            "pushToken": state.pushToken ?? NSNull(),
            "trackingConsent": state.trackingConsent,
            "pushConsent": state.pushConsent,
            "queuedEventCount": state.queuedEventCount,
        ] as [String: Any])
    }

    @objc func destroy() {
        stopInAppEvents()
        takeKirora()?.destroy()
        setNotificationEvents(false, received: false)
        // Nothing to ask any more: pushes show and links open at once, as without callbacks.
        // After invalidate, the handlers are the next context's (or "detached"): left alone.
        setWrapperHandlers(nil, nil)
    }

    /// Sets the SDK's process-wide handlers, unless the module was invalidated: then they belong
    /// to the next JavaScript context. False when not set.
    @discardableResult
    private func setWrapperHandlers(
        _ deepLink: (@Sendable (URL) async -> Bool)?,
        _ foreground: (@Sendable ([String: Any]) async -> Bool)?
    ) -> Bool {
        locked {
            guard !invalidated else { return false }
            KiroraWrapper.setDeepLinkHandler(deepLink)
            KiroraWrapper.setForegroundPresentationHandler(foreground)
            return true
        }
    }

    /// The SDK reads the APNs token itself.
    @objc(onNewPushToken:)
    func onNewPushToken(_ token: String) {}

    /// Firebase installation IDs are Android only.
    @objc(onPushRegistered:)
    func onPushRegistered(_ installationId: String) {}

    // MARK: - Answers from JavaScript

    @objc(resolveToken:token:error:)
    func resolveToken(_ requestId: String, token: String?, error: String?) {
        if let token, !token.isEmpty, error == nil {
            tokenRequests.answer(requestId, token: token)
        } else {
            tokenRequests.fail(requestId, message: error ?? "fetchUserToken returned no token")
        }
    }

    /// Answers an `ask`: whether a link was opened, or a push is shown.
    @objc(resolveAnswer:answer:)
    func resolveAnswer(_ requestId: String, answer value: Bool) {
        answer(requestId, value)
    }

    /// Starts or stops `KiroraNotificationClicked`. Attaching delivers the taps the SDK held,
    /// the one that launched the app among them. iOS has no received event: a push the app
    /// shows in the foreground is asked about through `onForegroundNotification` instead.
    @objc(setNotificationEvents:received:)
    func setNotificationEvents(_ clicked: Bool, received: Bool) {
        // Process-wide, like the handlers: after invalidate the listener is the next context's
        // (or none, so taps are held), and a call still in flight must not take it back.
        // Turned on only with a client, as on Android. Set outside the lock: attaching delivers
        // held taps at once, on this thread, to `sendTap`, which takes the lock.
        let changed = locked { () -> Bool in
            guard !invalidated, clicksOn != clicked, !clicked || kirora != nil else { return false }
            clicksOn = clicked
            return true
        }
        guard changed else { return }
        var listener: (@Sendable (KiroraPushTap) -> Void)?
        if clicked {
            listener = { [weak self] tap in self?.sendTap(tap) }
        }
        KiroraWrapper.setTapListener(listener)
    }

    // MARK: - In-app messages and the inbox

    @objc func pauseInApp() { current()?.pauseInApp() }

    @objc func resumeInApp() { current()?.resumeInApp() }

    @objc(showMessage:resolver:rejecter:)
    func showMessage(_ campaignId: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        withKirora(reject) { kirora in
            try await kirora.showMessage(campaignId)
            resolve(nil)
        }
    }

    @objc func openInbox() { current()?.openInbox() }

    @objc func closeInbox() { current()?.closeInbox() }

    /// Nil goes back to the workspace's look.
    @objc(setInboxTheme:)
    func setInboxTheme(_ theme: NSDictionary?) {
        current()?.setInboxTheme((theme as? [String: Any]).map(Self.inboxTheme))
    }

    @objc(getInboxMessages:rejecter:)
    func getInboxMessages(_ resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        withKirora(reject) { kirora in resolve(kirora.getInboxMessages().map(Self.inboxMessageBody)) }
    }

    @objc(fetchNextInboxPage:rejecter:)
    func fetchNextInboxPage(_ resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        withKirora(reject) { kirora in
            try await kirora.fetchNextInboxPage()
            resolve(nil)
        }
    }

    @objc(markInboxMessageRead:read:resolver:rejecter:)
    func markInboxMessageRead(_ messageId: String, read: Bool, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        withKirora(reject) { kirora in
            try await kirora.markInboxMessageRead(messageId, read: read)
            resolve(nil)
        }
    }

    @objc(markAllInboxMessagesRead:rejecter:)
    func markAllInboxMessagesRead(_ resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        withKirora(reject) { kirora in
            try await kirora.markAllInboxMessagesRead()
            resolve(nil)
        }
    }

    @objc(deleteInboxMessage:resolver:rejecter:)
    func deleteInboxMessage(_ messageId: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        withKirora(reject) { kirora in
            try await kirora.deleteInboxMessage(messageId)
            resolve(nil)
        }
    }

    /// `button`: `primary`, `secondary`, or nil for the message's own link.
    @objc(openInboxMessage:button:)
    func openInboxMessage(_ messageId: String, button: String?) {
        current()?.openInboxMessage(messageId, button: button.flatMap(KiroraInboxButtonType.init(rawValue:)))
    }

    /// Starts or stops the `KiroraInAppEvent` / `KiroraInboxChange` events. Attaching delivers
    /// the inbox as it is now. Listeners are added and removed outside the lock: the SDK may
    /// call one at once.
    @objc(setInAppEvents:inbox:)
    func setInAppEvents(_ inApp: Bool, inbox: Bool) {
        let (kirora, hasInAppListener, hasInboxListener) = locked { (invalidated ? nil : self.kirora, inAppListener != nil, inboxListener != nil) }
        guard let kirora else { return }
        if inApp != hasInAppListener {
            replaceListener(\.inAppListener, with: inApp ? kirora.addInAppListener { [weak self] event in self?.send(Self.inAppEvent, Self.inAppEventBody(event)) } : nil)
        }
        if inbox != hasInboxListener {
            replaceListener(\.inboxListener, with: inbox ? kirora.addInboxListener { [weak self] change in self?.send(Self.inboxEvent, Self.inboxBody(change)) } : nil)
        }
    }

    private func stopInAppEvents() {
        replaceListener(\.inAppListener, with: nil)
        replaceListener(\.inboxListener, with: nil)
    }

    /// Keeps `registration` in place of the one before, which stops; or stops it too, once the
    /// module was invalidated.
    private func replaceListener(_ listener: ReferenceWritableKeyPath<KiroraSdkModule, KiroraListenerRegistration?>, with registration: KiroraListenerRegistration?) {
        let stopping = locked { () -> KiroraListenerRegistration? in
            guard !invalidated || registration == nil else { return registration }
            defer { self[keyPath: listener] = registration }
            return self[keyPath: listener]
        }
        stopping?.remove()
    }

    private func sendInAppAction(_ action: KiroraInAppAction) {
        send(Self.inAppActionEvent, [
            "action": action.action,
            "value": action.value ?? NSNull(),
            "messageId": action.messageId,
            "dispatchId": action.dispatchId,
        ])
    }

    /// False, sending nothing, when nothing listens or the module was invalidated.
    @discardableResult
    private func send(_ event: String, _ body: [String: Any]) -> Bool {
        guard locked({ listening && !invalidated }) else { return false }
        sendEvent(withName: event, body: body)
        return true
    }

    static func inAppEventBody(_ event: KiroraInAppEvent) -> [String: Any] {
        [
            "type": event.kind.rawValue,
            "messageId": event.messageId,
            "dispatchId": event.dispatchId,
            "componentId": event.componentId ?? NSNull(),
            "reason": event.reason ?? NSNull(),
            "extras": event.extras,
        ]
    }

    static func inboxBody(_ change: KiroraInboxState) -> [String: Any] {
        ["unreadCount": change.unreadCount, "messages": change.messages.map(inboxMessageBody), "hasMore": change.hasMore]
    }

    static func inboxMessageBody(_ message: KiroraInboxMessage) -> [String: Any] {
        [
            "messageId": message.messageId,
            "dispatchId": message.dispatchId,
            "title": message.title,
            "body": message.body ?? NSNull(),
            "iconUrl": message.iconUrl ?? NSNull(),
            "imageUrl": message.imageUrl ?? NSNull(),
            "actionUrl": message.actionUrl ?? NSNull(),
            "buttons": (message.buttons ?? []).map { ["title": $0.title, "url": $0.url] },
            // JavaScript writes the date, the same way for both platforms.
            "sentAt": (message.sentAt.timeIntervalSince1970 * 1000).rounded(),
            "read": message.read,
            "deletable": message.deletable,
        ]
    }

    /// From `inboxThemeToNative` (inApp.ts), which has checked the types; the SDK checks the values.
    static func inboxTheme(_ theme: [String: Any]) -> KiroraInboxTheme {
        let colors = (theme["colors"] as? [String: [String: String]]) ?? [:]
        return KiroraInboxTheme(
            colors: colors.compactMapValues { color in
                guard let light = color["light"], let dark = color["dark"] else { return nil }
                return KiroraInboxTheme.Color(light: light, dark: dark)
            },
            fontFamily: theme["fontFamily"] as? String,
            baseFontSize: (theme["baseFontSize"] as? NSNumber)?.intValue,
            borderRadius: (theme["borderRadius"] as? NSNumber)?.intValue,
            shadow: (theme["shadow"] as? String).flatMap(KiroraInboxTheme.Shadow.init(rawValue:)),
            mode: (theme["mode"] as? String).flatMap(KiroraInboxTheme.Mode.init(rawValue:)) ?? .system
        )
    }

    // MARK: - Internals

    private func sendAuthenticationFailed(_ reason: AuthenticationFailureReason) {
        send(Self.authenticationFailedEvent, ["reason": reason.rawValue])
    }

    private func sendTap(_ tap: KiroraPushTap) {
        send(Self.clickedEvent, Self.notificationData(tap.data))
    }

    private func requestToken(_ requestId: String) {
        if !send(Self.tokenRequestEvent, ["requestId": requestId]) {
            tokenRequests.fail(requestId, message: "No fetchUserToken is listening")
        }
    }

    /// Sends `event` and waits for JavaScript's answer: `fallback` without one in 1.5 s, or
    /// when nothing listens.
    private func ask(_ event: String, _ body: [String: Any], fallback: Bool) async -> Bool {
        let requestId = UUID().uuidString
        return await withCheckedContinuation { continuation in
            locked { pending[requestId] = (continuation, fallback) }
            var payload = body
            payload["requestId"] = requestId
            // When this ask stops waiting: JavaScript doesn't run the app's callback after it,
            // since the fallback has acted by then (a link already opened, say).
            payload["expiresAt"] = (Date().timeIntervalSince1970 + Self.callbackTimeout) * 1000
            guard send(event, payload) else { return answer(requestId, fallback) }
            DispatchQueue.global().asyncAfter(deadline: .now() + Self.callbackTimeout) { [weak self] in
                self?.answer(requestId, fallback)
            }
        }
    }

    private func answer(_ requestId: String, _ value: Bool) {
        locked { pending.removeValue(forKey: requestId) }?.answer.resume(returning: value)
    }

    private func current() -> Kirora? { locked { kirora } }

    /// Rejects with the codes `errorFromNative` (NativeBackend.ts) maps to the SDK's errors:
    /// `USER_TOKEN_ERROR`, `KIRORA_API_ERROR` with `status`, `code` and `retryAfterMs` in
    /// `userInfo`, and `KIRORA_ERROR` for a setup or network problem.
    static func reject(_ reject: RCTPromiseRejectBlock, _ error: Error) {
        switch error {
        case let error as UserTokenError:
            reject("USER_TOKEN_ERROR", error.description, error)
        case let error as KiroraApiError:
            let info: [String: Any] = [
                "status": error.status,
                "code": error.code ?? NSNull(),
                "retryAfterMs": error.retryAfterMs ?? NSNull(),
            ]
            reject("KIRORA_API_ERROR", error.message, NSError(domain: "io.kirora", code: error.status, userInfo: info))
        case let error as KiroraError:
            reject("KIRORA_ERROR", error.message, error)
        default:
            reject("KIRORA_ERROR", error.localizedDescription, error)
        }
    }

    /// The client; without one, rejects and answers nil.
    private func currentOrReject(_ reject: RCTPromiseRejectBlock) -> Kirora? {
        guard let kirora = current() else {
            reject("NOT_CONFIGURED", "Kirora was not set up", nil)
            return nil
        }
        return kirora
    }

    /// Runs `work` with the client; what it throws rejects, mapped like `reject`.
    private func withKirora(_ reject: @escaping RCTPromiseRejectBlock, _ work: @escaping (Kirora) async throws -> Void) {
        guard let kirora = currentOrReject(reject) else { return }
        settle(reject) { try await work(kirora) }
    }

    /// Runs `work`, which resolves the promise; what it throws rejects, mapped like `reject`.
    private func settle(_ reject: @escaping RCTPromiseRejectBlock, _ work: @escaping () async throws -> Void) {
        // React Native's promise blocks may be called from any thread once.
        let unchecked = UncheckedWork(work, reject)
        Task {
            do {
                try await unchecked.work()
            } catch {
                Self.reject(unchecked.reject, error)
            }
        }
    }

    /// The client, now no longer the module's.
    private func takeKirora() -> Kirora? {
        locked { () -> Kirora? in
            defer { kirora = nil }
            return kirora
        }
    }

    private func locked<T>(_ body: () throws -> T) rethrows -> T {
        lock.lock()
        defer { lock.unlock() }
        return try body()
    }

    /// A push's data as JavaScript's `NotificationData`: string values as they are, anything
    /// else as JSON text. `aps` is iOS's own and left out.
    static func notificationData(_ data: [String: Any]) -> [String: String] {
        var out: [String: String] = [:]
        for (key, value) in data where key != "aps" {
            if let string = value as? String {
                out[key] = string
            } else if JSONSerialization.isValidJSONObject([value]),
                      let json = try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed]),
                      let text = String(data: json, encoding: .utf8) {
                out[key] = text
            }
        }
        return out
    }
}

/// Work holding React Native's promise blocks, which are safe to call from any thread though
/// their type doesn't say so.
private struct UncheckedWork: @unchecked Sendable {
    let work: () async throws -> Void
    let reject: RCTPromiseRejectBlock
    init(_ work: @escaping () async throws -> Void, _ reject: @escaping RCTPromiseRejectBlock) {
        self.work = work
        self.reject = reject
    }
}

/// Called from `+load` (KiroraSdkLaunch.m) to hook the SDK into the app's push callbacks
/// before JavaScript runs. Does nothing if the app set `KiroraAppDelegateProxyEnabled` to NO.
@objc(KiroraSdkLaunch)
final class KiroraSdkLaunch: NSObject {
    @objc static func install() {
        KiroraWrapper.installPushIntegration()
    }
}
