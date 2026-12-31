import Foundation
import React

/// In-app messages and the inbox, exported in KiroraSdk.m with the rest of the module.
extension KiroraSdkModule {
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

    @objc(setColorScheme:)
    func setColorScheme(_ scheme: String) {
        guard let scheme = KiroraColorScheme(rawValue: scheme) else { return }
        current()?.setColorScheme(scheme)
    }

    /// Nil goes back to the languages the app declares.
    @objc(setLanguage:)
    func setLanguage(_ language: String?) { current()?.setLanguage(language) }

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
        changeInbox(resolve, reject) { $0.startMarkInboxMessageRead(messageId, read: read) }
    }

    @objc(markAllInboxMessagesRead:rejecter:)
    func markAllInboxMessagesRead(_ resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        changeInbox(resolve, reject) { $0.startMarkAllInboxMessagesRead() }
    }

    @objc(deleteInboxMessage:resolver:rejecter:)
    func deleteInboxMessage(_ messageId: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        changeInbox(resolve, reject) { $0.startDeleteInboxMessage(messageId) }
    }

    /// Calls `start` here, not in a task: the change takes its place before the next call arrives.
    private func changeInbox(_ resolve: @escaping RCTPromiseResolveBlock, _ reject: @escaping RCTPromiseRejectBlock, _ start: (Kirora) -> Task<Void, Error>) {
        guard let kirora = currentOrReject(reject) else { return }
        let change = start(kirora)
        settle(reject) {
            try await change.value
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

    func stopInAppEvents() {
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

    func sendInAppAction(_ action: KiroraInAppAction) {
        send(Self.inAppActionEvent, [
            "action": action.action,
            "value": action.value ?? NSNull(),
            "messageId": action.messageId,
            "dispatchId": action.dispatchId,
        ])
    }

    // MARK: - What crosses the bridge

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
            mode: (theme["mode"] as? String).flatMap(KiroraColorScheme.init(rawValue:))
        )
    }
}
