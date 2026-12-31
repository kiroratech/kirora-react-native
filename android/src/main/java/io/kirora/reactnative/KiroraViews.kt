package io.kirora.reactnative

import android.content.Context
import android.graphics.Rect
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewTreeObserver
import android.widget.FrameLayout
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.setViewTreeLifecycleOwner
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.uimanager.events.Event
import com.kirora.androidsdk.KiroraInternalApi
import com.kirora.androidsdk.ui.KiroraElements
import com.kirora.androidsdk.ui.KiroraInboxButtonView
import com.kirora.androidsdk.ui.KiroraInboxView
import com.kirora.androidsdk.ui.KiroraPlacementView

// The native views behind the components of src/components.ts.

/**
 * Holds one of the SDK's views at the size React Native gives it. React Native lays views out
 * itself, before they are on screen, and ignores a view that asks for a new layout: so the SDK's
 * view, drawn with Compose, is measured here, once on screen and each time it asks.
 */
internal open class SdkViewHost<V : View>(context: Context, val content: V, private val wrapContent: Boolean = false) : FrameLayout(context) {
    /**
     * Lays out this view too, where React Native put it. Its parents won't, and until it is, Android
     * doesn't pass on what `content` asks for next.
     */
    private val layOutRunnable = Runnable {
        forceLayout()
        measure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY))
        layout(left, top, right, bottom)
    }

    init {
        addView(content)
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) =
        setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), MeasureSpec.getSize(heightMeasureSpec))

    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        if (!isAttachedToWindow) return
        val mode = if (wrapContent) MeasureSpec.AT_MOST else MeasureSpec.EXACTLY
        content.measure(MeasureSpec.makeMeasureSpec(width, mode), MeasureSpec.makeMeasureSpec(height, mode))
        // In the middle, when it's smaller.
        val x = (width - content.measuredWidth) / 2
        val y = (height - content.measuredHeight) / 2
        content.layout(x, y, x + content.measuredWidth, y + content.measuredHeight)
    }

    override fun requestLayout() {
        super.requestLayout()
        // Also called while the view is being made, before its own fields are.
        if (isAttachedToWindow) layOutSoon()
    }

    override fun onAttachedToWindow() {
        // The activity's lifecycle, not the navigation screen's: react-native-screens puts the same
        // view back on a screen that hasn't started yet, where Compose would leave it blank.
        content.setViewTreeLifecycleOwner((context as? ThemedReactContext)?.currentActivity as? LifecycleOwner)
        super.onAttachedToWindow()
        layOutSoon()
    }

    /** Once for all that asked, after any layout under way. */
    private fun layOutSoon() {
        removeCallbacks(layOutRunnable)
        post(layOutRunnable)
    }
}

/**
 * An inline message's place, which tells JavaScript how tall its message is. The SDK tells each
 * height once, so one that can't be sent yet is kept, and sent once React Native can take it.
 */
@OptIn(KiroraInternalApi::class)
internal class KiroraPlacementHost(
    context: Context,
    /** Sends a height; false when React Native can't take events for this view yet. */
    private val send: (KiroraPlacementHost, Float) -> Boolean = ::dispatchHeight
) : SdkViewHost<KiroraPlacementView>(context, KiroraPlacementView(context)) {
    private var unsentHeight: Float? = null
    private val sendRunnable = Runnable { sendHeight() }

    init {
        content.onHeightChange = { height ->
            unsentHeight = height / resources.displayMetrics.density
            sendHeight()
        }
    }

    private fun sendHeight() {
        removeCallbacks(sendRunnable)
        val height = unsentHeight ?: return
        if (send(this, height)) unsentHeight = null
        // Nothing says when it can. Off screen it waits for onAttachedToWindow instead.
        else if (isAttachedToWindow) postDelayed(sendRunnable, RETRY_MS)
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        sendHeight()
    }

    override fun onDetachedFromWindow() {
        removeCallbacks(sendRunnable)
        super.onDetachedFromWindow()
    }

    private companion object {
        const val RETRY_MS = 100L
    }
}

private fun dispatchHeight(view: KiroraPlacementHost, height: Float): Boolean {
    // Never made by React Native: nobody to tell, now or later.
    val context = view.context as? ThemedReactContext ?: return true
    if (view.id == View.NO_ID) return false
    val dispatcher = UIManagerHelper.getEventDispatcherForReactTag(context, view.id) ?: return false
    dispatcher.dispatchEvent(PlacementHeightEvent(UIManagerHelper.getSurfaceId(view), view.id, height))
    return true
}

/** The height a placement's message needs, in React Native's units. */
internal class PlacementHeightEvent(surfaceId: Int, viewId: Int, private val height: Float) : Event<PlacementHeightEvent>(surfaceId, viewId) {
    override fun getEventName() = NAME

    // Each one matters: a 0 when the message leaves must not be merged into the one before.
    override fun canCoalesce() = false

    override fun getEventData(): WritableMap = Arguments.createMap().apply { putDouble("height", height.toDouble()) }

    companion object {
        const val NAME = "topKiroraHeightChange"
    }
}

/**
 * The empty view over a `KiroraElement`'s children, which a tooltip points at. The SDK looks for
 * its elements again after a layout or a scroll of Android's own. React Native moves views with
 * neither, so the marker asks it to look whenever what shows of it changed.
 */
internal class KiroraElementMarkerView(context: Context) : TouchThroughView(context), ViewTreeObserver.OnPreDrawListener {
    private var elementId: String? = null
    private val visibleRect = Rect()
    private val previousVisibleRect = Rect()

    init {
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    fun mark(id: String?) {
        elementId = id
        KiroraElements.setElementId(this, id)
    }

    override fun onPreDraw(): Boolean {
        if (!canBeSeenByUser() || !getGlobalVisibleRect(visibleRect)) visibleRect.setEmpty()
        if (visibleRect != previousVisibleRect) {
            previousVisibleRect.set(visibleRect)
            refreshElementsSoon()
        }
        return true
    }

    /** As the SDK sees it: neither hidden nor fully transparent, itself or anything it's in. */
    private fun canBeSeenByUser(): Boolean {
        if (!isShown) return false
        var ancestor: Any? = this
        while (ancestor is View) {
            if (ancestor.alpha <= 0f) return false
            ancestor = ancestor.parent
        }
        return true
    }

    /** The SDK looks at every element when one is marked: once is enough for all that moved in a frame. */
    private fun refreshElementsSoon() {
        if (refreshPosted) return
        refreshPosted = mainHandler.post {
            refreshPosted = false
            KiroraElements.setElementId(this, elementId)
        }
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        previousVisibleRect.setEmpty()
        viewTreeObserver.addOnPreDrawListener(this)
    }

    override fun onDetachedFromWindow() {
        viewTreeObserver.removeOnPreDrawListener(this)
        // Its screen may be kept for later (react-native-screens): not on screen meanwhile.
        refreshElementsSoon()
        super.onDetachedFromWindow()
    }

    private companion object {
        val mainHandler = Handler(Looper.getMainLooper())

        /** On the main thread only, as every view is. */
        var refreshPosted = false
    }
}

internal class KiroraPlacementManager : SimpleViewManager<KiroraPlacementHost>() {
    override fun getName() = "KiroraPlacement"

    override fun createViewInstance(context: ThemedReactContext) = KiroraPlacementHost(context)

    @ReactProp(name = "placementId")
    fun setPlacementId(view: KiroraPlacementHost, placementId: String?) {
        view.content.placementId = placementId
    }

    override fun getExportedCustomDirectEventTypeConstants(): MutableMap<String, Any> =
        mutableMapOf(PlacementHeightEvent.NAME to mapOf("registrationName" to "onKiroraHeightChange"))
}

internal class KiroraInboxButtonManager : SimpleViewManager<SdkViewHost<KiroraInboxButtonView>>() {
    override fun getName() = "KiroraInboxButton"

    override fun createViewInstance(context: ThemedReactContext) = SdkViewHost(context, KiroraInboxButtonView(context), wrapContent = true)
}

internal class KiroraInboxManager : SimpleViewManager<SdkViewHost<KiroraInboxView>>() {
    override fun getName() = "KiroraInbox"

    override fun createViewInstance(context: ThemedReactContext) = SdkViewHost(context, KiroraInboxView(context))
}

internal class KiroraElementMarkerManager : SimpleViewManager<KiroraElementMarkerView>() {
    override fun getName() = "KiroraElementMarker"

    override fun createViewInstance(context: ThemedReactContext) = KiroraElementMarkerView(context)

    @ReactProp(name = "elementId")
    fun setElementId(view: KiroraElementMarkerView, elementId: String?) = view.mark(elementId)

    override fun onDropViewInstance(view: KiroraElementMarkerView) {
        view.mark(null)
        super.onDropViewInstance(view)
    }
}
