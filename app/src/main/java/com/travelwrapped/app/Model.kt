package com.travelwrapped.app

import java.time.Instant
import java.time.ZoneId
import kotlin.math.PI
import kotlin.math.asin
import kotlin.math.atan
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.ln
import kotlin.math.sin
import kotlin.math.sinh
import kotlin.math.sqrt
import kotlin.math.tan

/** Video canvas and layout constants (portrait 9:16, Reels / Stories safe zones). */
object Frame {
    const val W = 1080
    const val H = 1920
    const val MAIN_TOP = 470.0
    const val MAIN_BOTTOM = 1430.0
    const val OUTRO_TOP = 290.0
    const val OUTRO_BOTTOM = 790.0
}

enum class Mode(val label: String, val color: Int) {
    WALK("Walk", 0xFF3DFFB0.toInt()),
    BIKE("Bike", 0xFFC6FF3D.toInt()),
    CAR("Road", 0xFF36C8FF.toInt()),
    TRAIN("Train", 0xFFA57CFF.toInt()),
    FLIGHT("Flight", 0xFFFFB938.toInt());

    companion object {
        fun of(type: String?): Mode? {
            if (type == null) return null
            val s = type.uppercase()
            return when {
                "UNKNOWN" in s -> null
                "FLY" in s || "PLANE" in s || "FLIGHT" in s -> FLIGHT
                "MOTOR" in s -> CAR
                "WALK" in s || "RUN" in s || "HIK" in s || "FOOT" in s -> WALK
                "CYCL" in s || "BIK" in s -> BIKE
                "TRAIN" in s || "SUBWAY" in s || "TRAM" in s || "RAIL" in s || "METRO" in s -> TRAIN
                else -> CAR
            }
        }
    }
}

class Activity(
    val start: Long, val end: Long,
    val sLat: Double, val sLng: Double, val eLat: Double, val eLng: Double,
    val mode: Mode?, val distM: Double,
)

class Visit(val start: Long, val end: Long, val lat: Double, val lng: Double, val semantic: String?)

/** Everything read from the export. Raw points are kept in primitive arrays (files can hold millions). */
class TimelineData(
    val count: Int,
    val pt: LongArray,
    val plat: DoubleArray,
    val plng: DoubleArray,
    val activities: List<Activity>,
    val visits: List<Visit>,
) {
    /** Number of records per year, newest first. */
    fun yearCounts(zone: ZoneId): List<Pair<Int, Int>> {
        val m = HashMap<Int, Int>()
        fun add(t: Long) {
            val y = Instant.ofEpochMilli(t).atZone(zone).year
            m[y] = (m[y] ?: 0) + 1
        }
        for (i in 0 until count) add(pt[i])
        activities.forEach { add(it.start) }
        visits.forEach { add(it.start) }
        return m.entries.sortedByDescending { it.key }.map { it.key to it.value }
    }
}

object Geo {
    const val EARTH_KM = 40075.017

    fun mx(lng: Double) = (lng + 180.0) / 360.0
    fun my(lat: Double): Double {
        val r = Math.toRadians(lat.coerceIn(-85.0, 85.0))
        return (1.0 - ln(tan(r) + 1.0 / cos(r)) / PI) / 2.0
    }
    fun lat(my: Double) = Math.toDegrees(atan(sinh(PI * (1 - 2 * my))))
    fun lng(mx: Double) = mx * 360.0 - 180.0

    fun km(lat1: Double, lng1: Double, lat2: Double, lng2: Double): Double {
        val p1 = Math.toRadians(lat1)
        val p2 = Math.toRadians(lat2)
        val dp = p2 - p1
        val dl = Math.toRadians(lng2 - lng1)
        val a = sin(dp / 2).let { it * it } + cos(p1) * cos(p2) * sin(dl / 2).let { it * it }
        return 2 * 6371.0088 * asin(sqrt(a.coerceIn(0.0, 1.0)))
    }

    /** Point at fraction [f] along the great circle between two coordinates. */
    fun interpolate(lat1: Double, lng1: Double, lat2: Double, lng2: Double, f: Double): DoubleArray {
        val p1 = Math.toRadians(lat1); val l1 = Math.toRadians(lng1)
        val p2 = Math.toRadians(lat2); val l2 = Math.toRadians(lng2)
        val d = km(lat1, lng1, lat2, lng2) / 6371.0088
        if (d < 1e-9) return doubleArrayOf(lat1, lng1)
        val a = sin((1 - f) * d) / sin(d)
        val b = sin(f * d) / sin(d)
        val x = a * cos(p1) * cos(l1) + b * cos(p2) * cos(l2)
        val y = a * cos(p1) * sin(l1) + b * cos(p2) * sin(l2)
        val z = a * sin(p1) + b * sin(p2)
        return doubleArrayOf(Math.toDegrees(atan2(z, sqrt(x * x + y * y))), Math.toDegrees(atan2(y, x)))
    }
}
