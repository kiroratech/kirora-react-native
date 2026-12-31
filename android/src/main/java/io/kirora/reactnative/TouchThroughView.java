package io.kirora.reactnative;

import android.content.Context;
import android.view.View;
import com.facebook.react.uimanager.PointerEvents;
import com.facebook.react.uimanager.ReactPointerEventsView;

/**
 * A view React Native never gives a touch to, so what lies under it is pressed instead. React Native
 * reads this from the view itself: the `pointerEvents` prop only reaches its own views.
 *
 * In Java because the interface is Java in older React Native versions and a Kotlin property in
 * newer ones. Only Java can implement both.
 */
class TouchThroughView extends View implements ReactPointerEventsView {
  TouchThroughView(Context context) {
    super(context);
  }

  @Override
  public PointerEvents getPointerEvents() {
    return PointerEvents.NONE;
  }
}
