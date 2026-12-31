package io.kirora.reactnative

// The Android module has no standalone Gradle build (react-android comes from a host app). Run
// these from one: cd e2e-app/android && ./gradlew :kirora_react-native:testDebugUnitTest

import android.app.Activity
import android.os.Looper
import android.view.View
import android.widget.FrameLayout
import androidx.test.core.app.ApplicationProvider
import com.facebook.react.bridge.BridgeReactContext
import com.facebook.react.bridge.JavaOnlyArray
import com.facebook.react.bridge.JavaOnlyMap
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.PointerEvents
import com.facebook.react.uimanager.ReactPointerEventsView
import com.kirora.androidsdk.KiroraInternalApi
import com.kirora.androidsdk.model.KiroraColorScheme
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.ArgumentCaptor
import org.mockito.Mockito.any
import org.mockito.Mockito.anyString
import org.mockito.Mockito.mock
import org.mockito.Mockito.timeout
import org.mockito.Mockito.verify
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowLog
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** The bridge module's own behaviour: what JavaScript hears when Kirora is, or is not, set up. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@OptIn(KiroraInternalApi::class)
class KiroraSdkModuleTest {
    private lateinit var module: KiroraSdkModule

    @Before
    fun setUp() {
        // ReactApplicationContext is abstract since React Native 0.74; this is its plain subclass.
        val context = BridgeReactContext(ApplicationProvider.getApplicationContext())
        // Arguments.createMap() and createArray() build native ones, which the JVM can't load.
        module = KiroraSdkModule(context, ::JavaOnlyMap, ::JavaOnlyArray)
    }

    @After
    fun tearDown() {
        module.destroy()
    }

    private fun options(): ReadableMap = JavaOnlyMap.of(
        "clientKey", "kirora_pk_test",
        "hasTokenProvider", false,
        "push", false,
        "requireTrackingConsent", false,
        "trackSessions", false,
        "trackAppLifecycle", false,
        "logLevel", "none"
    )

    private fun configured() {
        val promise = mock(Promise::class.java)
        module.configure(options(), promise)
        // Answers whether tracking is allowed, for JavaScript's beforeSend gate.
        val answer = ArgumentCaptor.forClass(Any::class.java)
        verify(promise).resolve(answer.capture())
        assertEquals(true, (answer.value as WritableMap).getBoolean("trackingConsent"))
    }

    private fun resolvedState(): WritableMap {
        val promise = mock(Promise::class.java)
        module.getState(promise)
        val state = ArgumentCaptor.forClass(Any::class.java)
        verify(promise, timeout(10_000)).resolve(state.capture())
        return state.value as WritableMap
    }

    private fun rejectedCode(call: (Promise) -> Unit): String {
        val promise = mock(Promise::class.java)
        call(promise)
        val code = ArgumentCaptor.forClass(String::class.java)
        verify(promise, timeout(5_000)).reject(code.capture(), anyString())
        return code.value
    }

    @Test
    fun theModuleIsNamedAsJavaScriptLooksItUp() {
        assertEquals("KiroraSdk", module.name)
    }

    @Test
    fun callsThatNeedAClientRejectWithNotConfiguredBeforeSetUp() {
        assertEquals("NOT_CONFIGURED", rejectedCode { module.identify("token", it) })
        assertEquals("NOT_CONFIGURED", rejectedCode { module.logout(it) })
        assertEquals("NOT_CONFIGURED", rejectedCode { module.flush(it) })
        assertEquals("NOT_CONFIGURED", rejectedCode { module.setPushConsent(true, it) })
        assertEquals("NOT_CONFIGURED", rejectedCode { module.getPushStatus(it) })
        assertEquals("NOT_CONFIGURED", rejectedCode { module.setPushEnabled(true, it) })
        assertEquals("NOT_CONFIGURED", rejectedCode { module.requestPushPermission(it) })
        assertEquals("NOT_CONFIGURED", rejectedCode { module.showMessage("campaign", it) })
        assertEquals("NOT_CONFIGURED", rejectedCode { module.getInboxMessages(it) })
        assertEquals("NOT_CONFIGURED", rejectedCode { module.fetchNextInboxPage(it) })
        assertEquals("NOT_CONFIGURED", rejectedCode { module.markInboxMessageRead("message", true, it) })
        assertEquals("NOT_CONFIGURED", rejectedCode { module.markAllInboxMessagesRead(it) })
        assertEquals("NOT_CONFIGURED", rejectedCode { module.deleteInboxMessage("message", it) })
    }

    @Test
    fun anIconAColourOrPropertiesItCantUseAreLoggedWithoutTheirValues() {
        val options = JavaOnlyMap.deepClone(options()).apply {
            putBoolean("push", true)
            // So the event isn't kept: the tests share one queue.
            putBoolean("requireTrackingConsent", true)
            putString("logLevel", "error")
            putString("smallIcon", "no_such_icon")
            putString("accentColor", "orangeish")
        }
        module.configure(options, mock(Promise::class.java))
        module.track("Bad", "{secret", "{secret")
        val logs = ShadowLog.getLogsForTag("KiroraSDK").map { it.msg }
        assertTrue(logs.any { it.startsWith("push.smallIcon is ignored") })
        assertTrue(logs.any { it.startsWith("push.accentColor is ignored") })
        assertTrue(logs.any { it.startsWith("Bad is tracked without its properties") })
        assertFalse(logs.any { it.contains("secret") })
    }

    @Test
    fun getStateResolvesNullWithNoClientForJavaScriptToTurnIntoTheEmptyState() {
        val promise = mock(Promise::class.java)
        module.getState(promise)
        verify(promise).resolve(null)
    }

    @Test
    fun fireAndForgetCallsWithNoClientNeitherThrowNorReject() {
        module.track("opened", """{"a":1}""", null)
        module.trackScreenView("Home", null)
        module.setTrackingConsent(false)
        module.onNewPushToken("fcm-1")
        module.onPushRegistered("fid-1")
        module.setNotificationEvents(true, true)
        inAppCalls()
    }

    private fun inAppCalls() {
        module.pauseInApp()
        module.resumeInApp()
        module.openInbox()
        module.closeInbox()
        module.setColorScheme("dark")
        module.setLanguage("fr")
        module.setLanguage(null)
        module.setInboxTheme(null)
        module.openInboxMessage("message", "primary")
        module.setInAppEvents(true, true)
        module.setInAppEvents(false, false)
    }

    @Test
    fun theInAppOptionsAndAThemeAreTaken() {
        val theme = JavaOnlyMap.of(
            "colors", JavaOnlyMap.of("accent", JavaOnlyMap.of("light", "#ff5500", "dark", "#ff8800")),
            "fontFamily", null, "baseFontSize", 18.0, "borderRadius", null, "shadow", "small", "mode", "dark"
        )
        val options = options() as JavaOnlyMap
        options.putBoolean("inApp", true)
        options.putBoolean("inAppStartPaused", true)
        options.putBoolean("allowCustomHtml", true)
        options.putBoolean("hasInAppActionHandler", true)
        options.putArray("linkSchemes", JavaOnlyArray.of("myapp", "mailto"))
        options.putString("colorScheme", "light")
        options.putString("language", "pt-BR")
        options.putMap("inboxTheme", theme)
        val promise = mock(Promise::class.java)
        module.configure(options, promise)
        verify(promise).resolve(any())
        module.setInboxTheme(theme)
        inAppCalls()
    }

    /** Left out isn't `system`: the inbox then follows the options' `colorScheme`. */
    @Test
    fun anInboxThemeKeepsAModeOnlyWhenItHasOne() {
        assertEquals(null, JavaOnlyMap.of("mode", null).toInboxTheme().mode)
        assertEquals(KiroraColorScheme.SYSTEM, JavaOnlyMap.of("mode", "system").toInboxTheme().mode)
        assertEquals(KiroraColorScheme.DARK, JavaOnlyMap.of("mode", "dark").toInboxTheme().mode)
    }

    @Test
    fun theInboxIsEmptyWithNobodySignedIn() {
        configured()
        val promise = mock(Promise::class.java)
        module.getInboxMessages(promise)
        val messages = ArgumentCaptor.forClass(Any::class.java)
        verify(promise, timeout(10_000)).resolve(messages.capture())
        assertEquals(0, (messages.value as ReadableArray).size())
    }

    /**
     * JavaScript doesn't wait between calls, and [KiroraSdkModule.track] runs at once: an event must
     * find the user the calls before it left signed in. Every background thread is kept busy, so a
     * call that is only handed to one hasn't happened by the time the next is made.
     */
    @Test
    fun identifyAndLogoutHaveTakenEffectWhenTheNextCallArrives() {
        val options = options() as JavaOnlyMap
        options.putString("apiUrl", "http://127.0.0.1:1") // nothing listens there
        module.configure(options, mock(Promise::class.java))
        val kirora = module.kirora!!
        val threads = Runtime.getRuntime().availableProcessors().coerceAtLeast(2)
        val busy = CountDownLatch(threads)
        val release = CountDownLatch(1)
        repeat(threads) {
            CoroutineScope(Dispatchers.Default).launch {
                busy.countDown()
                release.await()
            }
        }
        try {
            assertTrue(busy.await(10, TimeUnit.SECONDS))
            module.identify("token-a", mock(Promise::class.java))
            assertTrue("signed in when identify() returns", kirora.isIdentified)
            module.logout(mock(Promise::class.java))
            assertFalse("signed out when logout() returns", kirora.isIdentified)
            module.identify("token-b", mock(Promise::class.java))
            assertTrue("signed in again after a logout()", kirora.isIdentified)
        } finally {
            release.countDown()
        }
    }

    @Test
    fun aTrackWithPropertiesThatAreNotJsonStillGoesWithoutThem() {
        configured()
        module.track("opened", "not json", "not json")
    }

    /** What an event holds as it's recorded goes only to in-app messages: `beforeSend` may have dropped it. */
    @Test
    fun onlyWhatBeforeSendLeftIsStored() {
        configured()
        module.track("Dropped", """{"email":"ada@example.com"}""", null)
        module.trackScreenView("Hidden", null)
        module.track("Emptied", """{"email":"ada@example.com"}""", "{}")
        module.trackScreenView("Home", """{"name":"Home","plan":"pro"}""")
        assertEquals(2, queuedEventCount(atLeast = 2))
        // A refusal empties the queue, which the tests share.
        module.setTrackingConsent(false)
        module.setTrackingConsent(true)
    }

    /** Events are stored in the background: waits until there are [atLeast], up to ten seconds. */
    private fun queuedEventCount(atLeast: Int): Int {
        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10)
        while (true) {
            val count = resolvedState().getInt("queuedEventCount")
            if (count >= atLeast || System.nanoTime() > deadline) return count
            Thread.sleep(20)
        }
    }

    @Test
    fun getStateAfterConfigureResolvesTheSdksSnapshot() {
        configured()
        val map = resolvedState()
        assertEquals(true, map.getBoolean("isInitialized"))
        // Null until the SDK first needs one: reading it never creates one.
        assertTrue(map.hasKey("deviceId"))
        assertEquals(0, map.getInt("queuedEventCount"))
    }

    @Test
    fun aConfigureThatFailsRejectsAndLeavesNoClientForTheCallsAfterIt() {
        configured()
        val broken = mock(Promise::class.java)
        module.configure(JavaOnlyMap(), broken) // required keys missing
        verify(broken).reject(anyString(), any(String::class.java), any(Throwable::class.java))
        assertEquals("NOT_CONFIGURED", rejectedCode { module.logout(it) })
    }

    @Test
    fun touchesPassThroughAnElementsMarker() {
        val marker: View = KiroraElementMarkerView(ApplicationProvider.getApplicationContext())
        assertEquals(PointerEvents.NONE, (marker as ReactPointerEventsView).pointerEvents)
    }

    /** The SDK tells each height once: one React Native can't take yet must not be lost. */
    @Test
    fun aPlacementsHeightIsSentAgainOnceReactNativeCanTakeIt() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        var ready = false
        val sent = mutableListOf<Float>()
        val placement = KiroraPlacementHost(activity) { _, height -> ready.also { if (it) sent += height } }
        val report = placement.content.onHeightChange!!
        report(80)
        report(120)
        val root = FrameLayout(activity)
        activity.setContentView(root)
        // The view alone: the SDK's own, drawn with Compose, isn't under test.
        placement.removeAllViews()
        root.addView(placement)
        shadowOf(Looper.getMainLooper()).idleFor(1, TimeUnit.SECONDS)
        assertEquals(emptyList<Float>(), sent)
        ready = true
        shadowOf(Looper.getMainLooper()).idleFor(1, TimeUnit.SECONDS)
        assertEquals(listOf(120 / activity.resources.displayMetrics.density), sent)
        report(0)
        assertEquals(0f, sent.last())
        assertEquals(2, sent.size)
    }

    /** As the inbox button's does once somebody signs in, with React Native's parents ignoring it. */
    @Test
    fun aViewThatGrowsOnScreenIsLaidOutAgain() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        var size = 0
        val content = object : View(activity) {
            override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) = setMeasuredDimension(size, size)
        }
        val host = SdkViewHost(activity, content, wrapContent = true)
        val parent = object : FrameLayout(activity) {
            override fun requestLayout() = Unit
            override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) = Unit
        }
        activity.setContentView(parent)
        parent.addView(host)
        host.layout(0, 0, 48, 48)
        for (next in listOf(0, 20, 40)) {
            size = next
            content.requestLayout()
            shadowOf(Looper.getMainLooper()).idle()
            assertEquals(next, content.width)
        }
        assertEquals("in the middle", 4, content.left)
    }

    @Test
    fun destroyStopsTheClient() {
        configured()
        module.destroy()
        assertEquals("NOT_CONFIGURED", rejectedCode { module.flush(it) })
    }

    @Test
    fun destroyWithNothingConfiguredIsHarmless() {
        module.destroy()
        module.destroy()
    }

    @Test
    fun reconfiguringReplacesTheClient() {
        configured()
        configured()
        val promise = mock(Promise::class.java)
        module.getState(promise)
        verify(promise, timeout(10_000)).resolve(any())
    }

    @Test
    fun answersForRequestsNoOneAskedAreIgnored() {
        module.resolveToken("no-such-request", "token", null)
        module.resolveToken("no-such-request", null, "failed")
        module.resolveAnswer("no-such-request", true)
    }

    @Test
    fun theEmitterHousekeepingCallsAreNoOps() {
        module.addListener("KiroraTokenRequest")
        module.removeListeners(1.0)
    }

    @Test
    fun invalidateEndsTheClientAndNothingReachesItAfterwards() {
        configured()
        module.invalidate()
        assertEquals("NOT_CONFIGURED", rejectedCode { module.flush(it) })
    }
}
