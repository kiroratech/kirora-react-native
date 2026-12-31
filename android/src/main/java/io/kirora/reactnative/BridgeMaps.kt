package io.kirora.reactnative

import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableMap

// Reading the maps JavaScript sends, where a key may be missing or null, and making the ones it gets.

internal fun ReadableMap.has(key: String): Boolean = hasKey(key) && !isNull(key)

internal fun ReadableMap.stringOrNull(key: String): String? = if (has(key)) getString(key) else null

internal fun ReadableMap.flag(key: String, default: Boolean = false): Boolean =
    if (has(key)) getBoolean(key) else default

internal fun ReadableMap.intOrNull(key: String): Int? = if (has(key)) getInt(key) else null

internal fun ReadableMap.mapOrNull(key: String): ReadableMap? = if (has(key)) getMap(key) else null

internal fun ReadableMap.stringSet(key: String): Set<String> {
    val array = if (has(key)) getArray(key) else null
    return array?.let { (0 until it.size()).mapNotNull(it::getString).toSet() } ?: emptySet()
}

internal fun Map<String, String>.toWritableMap(newMap: () -> WritableMap): WritableMap = newMap().also { map ->
    forEach { (k, v) -> map.putString(k, v) }
}
