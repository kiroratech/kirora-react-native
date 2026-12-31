package io.kirora.reactnative

import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableArray
import com.facebook.react.bridge.WritableMap
import com.kirora.androidsdk.Kirora
import com.kirora.androidsdk.model.KiroraColorScheme
import com.kirora.androidsdk.model.KiroraInAppAction
import com.kirora.androidsdk.model.KiroraInAppEvent
import com.kirora.androidsdk.model.KiroraInboxButtonType
import com.kirora.androidsdk.model.KiroraInboxMessage
import com.kirora.androidsdk.model.KiroraInboxState
import com.kirora.androidsdk.model.KiroraInboxTheme
import java.util.Locale

/**
 * The in-app message and inbox side of [KiroraSdkModule]: what it sends JavaScript, through [emit].
 * The module makes the maps and lists, see its constructor.
 */
internal class InAppBridge(
    private val newMap: () -> WritableMap,
    private val newArray: () -> WritableArray,
    private val emit: (event: String, params: Any?) -> Boolean
) {
    private val inAppListener: (KiroraInAppEvent) -> Unit = { event -> emit(IN_APP_EVENT, event.toWritableMap()) }
    private val inboxListener: (KiroraInboxState) -> Unit = { inbox -> emit(INBOX_EVENT, inbox.toWritableMap()) }

    /** One client's events, both off at first. Used under the module's lock. */
    inner class Events(private val kirora: Kirora) {
        private var inAppOn = false
        private var inboxOn = false

        fun set(inApp: Boolean, inbox: Boolean) {
            if (inApp != inAppOn) {
                inAppOn = inApp
                if (inApp) kirora.addInAppListener(inAppListener) else kirora.removeInAppListener(inAppListener)
            }
            if (inbox != inboxOn) {
                inboxOn = inbox
                // Attaching delivers the inbox as it is now.
                if (inbox) kirora.addInboxListener(inboxListener) else kirora.removeInboxListener(inboxListener)
            }
        }
    }

    fun sendAction(action: KiroraInAppAction) {
        emit(IN_APP_ACTION_EVENT, newMap().apply {
            putString("action", action.action)
            putString("value", action.value)
            putString("messageId", action.messageId)
            putString("dispatchId", action.dispatchId)
        })
    }

    private fun KiroraInAppEvent.toWritableMap() = newMap().also { map ->
        map.putString("type", type.name.lowercase(Locale.ROOT))
        map.putString("messageId", messageId)
        map.putString("dispatchId", dispatchId)
        map.putString("componentId", componentId)
        map.putString("reason", reason)
        map.putMap("extras", extras.toWritableMap(newMap))
    }

    private fun KiroraInboxState.toWritableMap() = newMap().also { map ->
        map.putInt("unreadCount", unreadCount)
        map.putArray("messages", messagesToArray(messages))
        map.putBoolean("hasMore", hasMore)
    }

    fun messagesToArray(messages: List<KiroraInboxMessage>): WritableArray = newArray().also { array ->
        messages.forEach { message -> array.pushMap(message.toWritableMap()) }
    }

    private fun KiroraInboxMessage.toWritableMap() = newMap().also { map ->
        map.putString("messageId", messageId)
        map.putString("dispatchId", dispatchId)
        map.putString("title", title)
        map.putString("body", body)
        map.putString("iconUrl", iconUrl)
        map.putString("imageUrl", imageUrl)
        map.putString("actionUrl", actionUrl)
        map.putArray("buttons", newArray().also { array ->
            buttons.forEach { button ->
                array.pushMap(newMap().apply {
                    putString("title", button.title)
                    putString("url", button.url)
                })
            }
        })
        // JavaScript writes the date, the same way for both platforms.
        map.putDouble("sentAt", sentAt.toDouble())
        map.putBoolean("read", read)
        map.putBoolean("deletable", deletable)
    }

    private companion object {
        const val IN_APP_EVENT = "KiroraInAppEvent"
        const val INBOX_EVENT = "KiroraInboxChange"
        const val IN_APP_ACTION_EVENT = "KiroraInAppAction"
    }
}

/** `primary`, `secondary`, or null for the message's own link. */
internal fun inboxButtonType(button: String?): KiroraInboxButtonType? = when (button) {
    "primary" -> KiroraInboxButtonType.PRIMARY
    "secondary" -> KiroraInboxButtonType.SECONDARY
    else -> null
}

/** From `inboxThemeToNative` (inApp.ts), which has checked the types; the SDK checks the values. */
internal fun ReadableMap.toInboxTheme(): KiroraInboxTheme {
    val colors = LinkedHashMap<String, KiroraInboxTheme.Color>()
    mapOrNull("colors")?.let { givenColors ->
        val names = givenColors.keySetIterator()
        while (names.hasNextKey()) {
            val name = names.nextKey()
            val color = givenColors.mapOrNull(name) ?: continue
            colors[name] = KiroraInboxTheme.Color(color.stringOrNull("light") ?: continue, color.stringOrNull("dark") ?: continue)
        }
    }
    return KiroraInboxTheme(
        colors = colors,
        fontFamily = stringOrNull("fontFamily"),
        baseFontSize = intOrNull("baseFontSize"),
        borderRadius = intOrNull("borderRadius"),
        shadow = when (stringOrNull("shadow")) {
            "none" -> KiroraInboxTheme.Shadow.NONE
            "small" -> KiroraInboxTheme.Shadow.SMALL
            "large" -> KiroraInboxTheme.Shadow.LARGE
            else -> null
        },
        mode = colorScheme(stringOrNull("mode"))
    )
}

/** Null when it's left out: an inbox theme without a mode follows the options' `colorScheme`. */
internal fun colorScheme(scheme: String?): KiroraColorScheme? = when (scheme) {
    "system" -> KiroraColorScheme.SYSTEM
    "light" -> KiroraColorScheme.LIGHT
    "dark" -> KiroraColorScheme.DARK
    else -> null
}
