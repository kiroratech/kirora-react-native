#import <React/RCTViewManager.h>

// The view managers of KiroraViews.swift, exported to JavaScript without their "Manager":
// `KiroraPlacement`, `KiroraInboxButton`, `KiroraInbox` and `KiroraElementMarker`.

@interface RCT_EXTERN_MODULE(KiroraPlacementManager, RCTViewManager)
RCT_EXPORT_VIEW_PROPERTY(placementId, NSString)
RCT_EXPORT_VIEW_PROPERTY(onKiroraHeightChange, RCTDirectEventBlock)
@end

@interface RCT_EXTERN_MODULE(KiroraInboxButtonManager, RCTViewManager)
@end

@interface RCT_EXTERN_MODULE(KiroraInboxManager, RCTViewManager)
@end

@interface RCT_EXTERN_MODULE(KiroraElementMarkerManager, RCTViewManager)
RCT_EXPORT_VIEW_PROPERTY(elementId, NSString)
@end
