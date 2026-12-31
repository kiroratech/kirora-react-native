import React
import UIKit

// The native views behind the components of src/components.ts, exported in KiroraViews.m.
// React Native asks for a view, and sets its frame, on the main thread.

/// An inline message's place, at the size React Native gives it. It tells JavaScript how tall
/// its message is.
final class KiroraPlacementHost: UIView {
    private var placement: KiroraPlacementView?
    /// The latest height, for an event block that comes after it.
    private var height: CGFloat = 0

    @objc var onKiroraHeightChange: RCTDirectEventBlock? {
        didSet { if height > 0 { sendHeight() } }
    }

    @objc var placementId: NSString? {
        didSet {
            guard let id = placementId as String?, !id.isEmpty else {
                placement?.removeFromSuperview()
                placement = nil
                return updateHeight(to: 0)
            }
            if let placement {
                placement.placementId = id
                return
            }
            let placement = KiroraPlacementView(placementId: id)
            placement.frame = bounds
            addSubview(placement)
            self.placement = placement
            placement.onHeightChange = { [weak self] height in self?.updateHeight(to: height) }
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        placement?.frame = bounds
    }

    private func updateHeight(to height: CGFloat) {
        guard height != self.height else { return }
        self.height = height
        sendHeight()
    }

    private func sendHeight() {
        onKiroraHeightChange?(["height": height])
    }
}

/// The empty view over a `KiroraElement`'s children, which a tooltip points at. The SDK itself
/// notices it moving, and coming on and off screen.
final class KiroraElementMarkerView: UIView {
    @objc var elementId: NSString? {
        didSet { kiroraElementId = elementId as String? }
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }
}

@objc(KiroraPlacementManager)
final class KiroraPlacementManager: RCTViewManager {
    override static func requiresMainQueueSetup() -> Bool { true }
    override func view() -> UIView! { MainActor.assumeIsolated { KiroraPlacementHost() } }
}

@objc(KiroraInboxButtonManager)
final class KiroraInboxButtonManager: RCTViewManager {
    override static func requiresMainQueueSetup() -> Bool { true }
    override func view() -> UIView! { MainActor.assumeIsolated { KiroraInboxButtonView() } }
}

@objc(KiroraInboxManager)
final class KiroraInboxManager: RCTViewManager {
    override static func requiresMainQueueSetup() -> Bool { true }
    override func view() -> UIView! { MainActor.assumeIsolated { KiroraInboxView() } }
}

@objc(KiroraElementMarkerManager)
final class KiroraElementMarkerManager: RCTViewManager {
    override static func requiresMainQueueSetup() -> Bool { true }
    override func view() -> UIView! { MainActor.assumeIsolated { KiroraElementMarkerView() } }
}
