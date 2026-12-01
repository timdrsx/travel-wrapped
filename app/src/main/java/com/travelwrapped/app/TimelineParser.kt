package com.travelwrapped.app

import android.util.JsonReader
import android.util.JsonToken
import java.io.BufferedInputStream
import java.io.FilterInputStream
import java.io.InputStream
import java.io.InputStreamReader
import java.time.Instant
import java.time.OffsetDateTime

/**
 * Streaming reader for Google location exports. Supports:
 *  - the on-device Timeline export (Android, 2024+): { semanticSegments, rawSignals, ... }
 *  - the iOS Timeline export: a top-level array of segments with "geo:lat,lng" strings
 *  - legacy Takeout Records.json ({ locations: [...] }) and Semantic Location History ({ timelineObjects })
 */
object TimelineParser {
    private val NUM = Regex("""-?\d+(?:\.\d+)?""")

    fun parse(input: InputStream, totalBytes: Long, progress: (Float) -> Unit): TimelineData {
        val b = Builder()
        val counter = CountingStream(input)
        var lastReport = 0L
        val tick = {
            if (totalBytes > 0 && counter.count - lastReport > 2_000_000) {
                lastReport = counter.count
                progress((counter.count.toFloat() / totalBytes).coerceAtMost(1f))
            }
        }
        JsonReader(InputStreamReader(BufferedInputStream(counter, 1 shl 16), Charsets.UTF_8)).use { r ->
            r.isLenient = true
            when (r.peek()) {
                JsonToken.BEGIN_ARRAY -> {
                    r.beginArray()
                    while (r.hasNext()) { b.segment(readValue(r)); tick() }
                    r.endArray()
                }
                JsonToken.BEGIN_OBJECT -> {
                    r.beginObject()
                    while (r.hasNext()) {
                        val name = r.nextName()
                        val handler: ((Any?) -> Unit)? = when (name) {
                            "semanticSegments" -> b::segment
                            "rawSignals" -> b::rawSignal
                            "locations" -> b::record
                            "timelineObjects" -> b::legacy
                            else -> null
                        }
                        if (handler == null || r.peek() != JsonToken.BEGIN_ARRAY) { r.skipValue(); continue }
                        r.beginArray()
                        while (r.hasNext()) { handler(readValue(r)); tick() }
                        r.endArray()
                    }
                    r.endObject()
                }
                else -> {}
            }
        }
        return b.build()
    }

    private fun readValue(r: JsonReader): Any? = when (r.peek()) {
        JsonToken.BEGIN_OBJECT -> {
            val m = HashMap<String, Any?>()
            r.beginObject()
            while (r.hasNext()) m[r.nextName()] = readValue(r)
            r.endObject()
            m
        }
        JsonToken.BEGIN_ARRAY -> {
            val l = ArrayList<Any?>()
            r.beginArray()
            while (r.hasNext()) l.add(readValue(r))
            r.endArray()
            l
        }
        JsonToken.STRING -> r.nextString()
        JsonToken.NUMBER -> r.nextString().toDoubleOrNull()
        JsonToken.BOOLEAN -> r.nextBoolean()
        JsonToken.NULL -> { r.nextNull(); null }
        else -> { r.skipValue(); null }
    }

    // ---- value helpers -------------------------------------------------------------------

    private fun num(v: Any?): Double? = when (v) {
        is Double -> v
        is String -> v.toDoubleOrNull()
        else -> null
    }

    private fun valid(lat: Double, lng: Double) =
        lat in -90.0..90.0 && lng in -180.0..180.0 && !(lat == 0.0 && lng == 0.0)

    fun coord(v: Any?): DoubleArray? = when (v) {
        is String -> {
            val m = NUM.findAll(v).take(2).map { it.value.toDouble() }.toList()
            if (m.size == 2 && valid(m[0], m[1])) doubleArrayOf(m[0], m[1]) else null
        }
        is Map<*, *> -> {
            val inner = v["latLng"] ?: v["LatLng"] ?: v["point"] ?: v["placeLocation"]
            inner?.let { coord(it) } ?: run {
                val la = num(v["latitudeE7"] ?: v["latE7"])
                val lo = num(v["longitudeE7"] ?: v["lngE7"])
                if (la != null && lo != null && valid(la / 1e7, lo / 1e7)) doubleArrayOf(la / 1e7, lo / 1e7) else null
            }
        }
        else -> null
    }

    fun time(v: Any?): Long? = when (v) {
        is Double -> v.toLong()
        is String -> parseTime(v)
        else -> null
    }

    private fun parseTime(s: String): Long? {
        if (s.isEmpty()) return null
        if (s.all { it.isDigit() }) return s.toLongOrNull()
        return try {
            OffsetDateTime.parse(s).toInstant().toEpochMilli()
        } catch (e: Exception) {
            try { Instant.parse(s).toEpochMilli() } catch (e2: Exception) { null }
        }
    }

    // ---- builder ------------------------------------------------------------------------

    private class Builder {
        var n = 0
        var pt = LongArray(1 shl 16)
        var plat = DoubleArray(1 shl 16)
        var plng = DoubleArray(1 shl 16)
        val activities = ArrayList<Activity>()
        val visits = ArrayList<Visit>()

        fun point(t: Long, c: DoubleArray) {
            if (n == pt.size) {
                val s = n * 2
                pt = pt.copyOf(s); plat = plat.copyOf(s); plng = plng.copyOf(s)
            }
            pt[n] = t; plat[n] = c[0]; plng[n] = c[1]; n++
        }

        fun segment(v: Any?) {
            val m = v as? Map<*, *> ?: return
            val st = time(m["startTime"])
            val et = time(m["endTime"]) ?: st
            (m["timelinePath"] as? List<*>)?.forEach { p ->
                val pm = p as? Map<*, *> ?: return@forEach
                val c = coord(pm["point"]) ?: return@forEach
                val t = time(pm["time"])
                    ?: st?.let { s -> s + ((num(pm["durationMinutesOffsetFromStartTime"]) ?: 0.0) * 60_000).toLong() }
                    ?: return@forEach
                point(t, c)
            }
            (m["visit"] as? Map<*, *>)?.let { vis ->
                val tc = vis["topCandidate"] as? Map<*, *>
                val c = coord(tc?.get("placeLocation")) ?: return@let
                if (st != null) visits.add(Visit(st, et ?: st, c[0], c[1], tc?.get("semanticType") as? String))
            }
            (m["activity"] as? Map<*, *>)?.let { a ->
                val s = coord(a["start"]) ?: return@let
                val e = coord(a["end"]) ?: return@let
                if (st == null) return@let
                val tc = a["topCandidate"] as? Map<*, *>
                activities.add(
                    Activity(st, et ?: st, s[0], s[1], e[0], e[1], Mode.of(tc?.get("type") as? String), num(a["distanceMeters"]) ?: 0.0)
                )
            }
        }

        fun rawSignal(v: Any?) {
            val pos = (v as? Map<*, *>)?.get("position") as? Map<*, *> ?: return
            val acc = num(pos["accuracyMeters"]) ?: 0.0
            if (acc > 60) return
            val c = coord(pos["LatLng"] ?: pos["latLng"]) ?: return
            val t = time(pos["timestamp"]) ?: return
            point(t, c)
        }

        fun record(v: Any?) {
            val m = v as? Map<*, *> ?: return
            val acc = num(m["accuracy"]) ?: 0.0
            if (acc > 100) return
            val c = coord(m) ?: return
            val t = time(m["timestamp"] ?: m["timestampMs"]) ?: return
            point(t, c)
        }

        fun legacy(v: Any?) {
            val m = v as? Map<*, *> ?: return
            (m["placeVisit"] as? Map<*, *>)?.let { pv ->
                val loc = pv["location"] as? Map<*, *>
                val c = coord(loc) ?: return@let
                val d = pv["duration"] as? Map<*, *>
                val s = time(d?.get("startTimestamp") ?: d?.get("startTimestampMs")) ?: return@let
                val e = time(d?.get("endTimestamp") ?: d?.get("endTimestampMs")) ?: s
                visits.add(Visit(s, e, c[0], c[1], loc?.get("semanticType") as? String))
            }
            (m["activitySegment"] as? Map<*, *>)?.let { a ->
                val s = coord(a["startLocation"]) ?: return@let
                val e = coord(a["endLocation"]) ?: return@let
                val d = a["duration"] as? Map<*, *>
                val st = time(d?.get("startTimestamp") ?: d?.get("startTimestampMs")) ?: return@let
                val et = time(d?.get("endTimestamp") ?: d?.get("endTimestampMs")) ?: st
                activities.add(Activity(st, et, s[0], s[1], e[0], e[1], Mode.of(a["activityType"] as? String), num(a["distance"]) ?: 0.0))
                val raw = ((a["simplifiedRawPath"] as? Map<*, *>)?.get("points") as? List<*>).orEmpty()
                raw.forEach { p ->
                    val c = coord(p) ?: return@forEach
                    val t = time((p as Map<*, *>)["timestamp"] ?: p["timestampMs"]) ?: return@forEach
                    point(t, c)
                }
                if (raw.isEmpty()) {
                    val wps = ((a["waypointPath"] as? Map<*, *>)?.get("waypoints") as? List<*>).orEmpty()
                    wps.forEachIndexed { i, p ->
                        val c = coord(p) ?: return@forEachIndexed
                        point(st + (et - st) * (i + 1) / (wps.size + 1), c)
                    }
                }
            }
        }

        fun build() = TimelineData(n, pt, plat, plng, activities, visits)
    }

    private class CountingStream(input: InputStream) : FilterInputStream(input) {
        var count = 0L
        override fun read(): Int = super.read().also { if (it >= 0) count++ }
        override fun read(b: ByteArray, off: Int, len: Int): Int = super.read(b, off, len).also { if (it > 0) count += it }
    }
}
