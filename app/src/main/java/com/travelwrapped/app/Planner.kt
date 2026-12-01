package com.travelwrapped.app

import java.time.LocalDate
import java.time.ZoneId
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sqrt

class PlanOptions(
    val year: Int, val totalSec: Int, val fps: Int, val privacy: Boolean, val zone: ZoneId,
    /** never show the names of towns within [Plan.HIDE_NAMES_KM] of home */
    val hideHomeNames: Boolean = true,
)

class Stroke(
    val from: Int, val to: Int, val mode: Mode,
    val minX: Double, val maxX: Double, val minY: Double, val maxY: Double,
    val lods: Array<IntArray>,
    /** false when the route was already travelled before: drawn without the additive glow */
    val fresh: Boolean,
)

class Dot(val x: Double, val y: Double, val frame: Int, val count: Int)

class Place(val x: Double, val y: Double, val lat: Double, val lng: Double, val frame: Int) {
    var locality: String? = null
    var countryCode: String? = null
    var country: String? = null
}

class Label(val x: Double, val y: Double, val frame: Int, val title: String, val subtitle: String?)

class NoDataException(msg: String) : Exception(msg)

/** Everything needed to draw any frame of the video. */
class Plan(
    val year: Int, val zone: ZoneId, val fps: Int,
    val introFrames: Int, val mainFrames: Int, val outroFrames: Int,
    val n: Int, val x: DoubleArray, val y: DoubleArray, val t: LongArray,
    /** mode of the segment ending at point i (i >= 1) */
    val mode: ByteArray,
    val cumKm: DoubleArray,
    val strokes: List<Stroke>,
    val head: DoubleArray,
    val camX: DoubleArray, val camY: DoubleArray, val camZ: DoubleArray,
    val dots: List<Dot>,
    val places: List<Place>,
    val farthest: Place?,
    val farthestKm: Double,
    val kmByMode: DoubleArray,
    val flights: Int,
    /** lat/lng of the most likely home, if any */
    val home: DoubleArray?,
    val hideHomeNames: Boolean,
) {
    companion object { const val HIDE_NAMES_KM = 20.0 }

    val totalFrames get() = introFrames + mainFrames + outroFrames
    val outroStart get() = introFrames + mainFrames
    val totalKm get() = cumKm[n - 1]
    val modesUsed: List<Mode> get() = Mode.values().filter { kmByMode[it.ordinal] > 0.5 }

    var labels: List<Label> = emptyList()
    var citiesAt = IntArray(0)
    var countriesAt = IntArray(0)
    var hasGeo = false
    var cities = 0
    var countries = 0

    fun modeAt(h: Double): Mode = Mode.values()[mode[min(n - 1, floor(h).toInt() + 1).coerceAtLeast(1)].toInt()]

    fun hx(h: Double): Double { val i = floor(h).toInt().coerceIn(0, n - 1); val f = h - i; return if (i >= n - 1) x[n - 1] else x[i] + f * (x[i + 1] - x[i]) }
    fun hy(h: Double): Double { val i = floor(h).toInt().coerceIn(0, n - 1); val f = h - i; return if (i >= n - 1) y[n - 1] else y[i] + f * (y[i + 1] - y[i]) }
    fun timeAt(h: Double): Long { val i = floor(h).toInt().coerceIn(0, n - 1); val f = h - i; return if (i >= n - 1) t[n - 1] else t[i] + (f * (t[i + 1] - t[i])).toLong() }
    fun kmAt(h: Double): Double { val i = floor(h).toInt().coerceIn(0, n - 1); val f = h - i; return if (i >= n - 1) cumKm[n - 1] else cumKm[i] + f * (cumKm[i + 1] - cumKm[i]) }

    /** Counters, labels and stats that depend on reverse geocoding results. */
    fun finalizePlaces() {
        val sorted = places.filter { it.countryCode != null }.sortedBy { it.frame }
        hasGeo = sorted.isNotEmpty()
        citiesAt = IntArray(totalFrames)
        countriesAt = IntArray(totalFrames)
        val seenCity = HashSet<String>()
        val seenCountry = HashSet<String>()
        val out = ArrayList<Label>()
        var lastLabel = -1_000_000
        val evFrames = ArrayList<Int>(); val evCities = ArrayList<Int>(); val evCountries = ArrayList<Int>()
        for (p in sorted) {
            val loc = p.locality?.takeIf { it.isNotBlank() }
            val cc = p.countryCode?.takeIf { it.isNotBlank() }
            val newCity = loc != null && seenCity.add("$loc|$cc")
            val newCountry = cc != null && seenCountry.add(cc)
            evFrames.add(p.frame); evCities.add(seenCity.size); evCountries.add(seenCountry.size)
            // Small towns near home would give away where the user lives: count them, never name them.
            val nearHome = hideHomeNames && home != null && Geo.km(home[0], home[1], p.lat, p.lng) < HIDE_NAMES_KM
            if ((newCity || newCountry) && !nearHome && p.frame - lastLabel >= (1.3 * fps).toInt() && p.frame < outroStart) {
                val title = loc ?: p.country ?: continue
                out.add(Label(p.x, p.y, max(p.frame, introFrames), title, if (newCountry && loc != null) p.country else null))
                lastLabel = p.frame
            }
        }
        var e = 0; var c = 0; var k = 0
        for (f in 0 until totalFrames) {
            while (e < evFrames.size && evFrames[e] <= f) { c = evCities[e]; k = evCountries[e]; e++ }
            citiesAt[f] = c; countriesAt[f] = k
        }
        labels = out
        cities = seenCity.size
        countries = seenCountry.size
    }
}

object Planner {
    private const val GAP_MS = 30 * 60_000L
    val LOD_Z = intArrayOf(0, 2, 4, 6, 8, 10, 12)
    fun lodLevel(z: Double): Int = LOD_Z.indexOfLast { it <= z }.coerceAtLeast(0)

    private class P(val t: Long, val lat: Double, val lng: Double)

    fun build(data: TimelineData, o: PlanOptions): Plan {
        val zone = o.zone
        val from = LocalDate.of(o.year, 1, 1).atStartOfDay(zone).toInstant().toEpochMilli()
        val to = LocalDate.of(o.year + 1, 1, 1).atStartOfDay(zone).toInstant().toEpochMilli()

        // ---- 1. gather and clean points -------------------------------------------------
        val list = ArrayList<P>()
        for (i in 0 until data.count) if (data.pt[i] in from until to) list.add(P(data.pt[i], data.plat[i], data.plng[i]))
        val acts = data.activities.filter { it.end >= from && it.start < to }.sortedBy { it.start }
        for (a in acts) {
            if (a.start in from until to) list.add(P(a.start, a.sLat, a.sLng))
            if (a.end in from until to) list.add(P(a.end, a.eLat, a.eLng))
        }
        val visits = data.visits.filter { it.start in from until to }.sortedBy { it.start }
        for (v in visits) {
            list.add(P(v.start, v.lat, v.lng))
            if (v.end > v.start && v.end < to) list.add(P(v.end, v.lat, v.lng))
        }
        if (list.size < 2) throw NoDataException("No travel found for ${o.year}.")
        list.sortBy { it.t }

        val dedup = ArrayList<P>(list.size)
        for (p in list) {
            val l = dedup.lastOrNull()
            if (l != null && p.t - l.t < 60_000 && Geo.km(l.lat, l.lng, p.lat, p.lng) < 0.05) continue
            dedup.add(p)
        }
        // remove isolated GPS spikes (A -> far B -> back near A at impossible speed)
        val pts = ArrayList<P>(dedup.size)
        for (i in dedup.indices) {
            if (i in 1 until dedup.size - 1) {
                val a = dedup[i - 1]; val b = dedup[i]; val c = dedup[i + 1]
                val ab = Geo.km(a.lat, a.lng, b.lat, b.lng)
                val bc = Geo.km(b.lat, b.lng, c.lat, c.lng)
                val ac = Geo.km(a.lat, a.lng, c.lat, c.lng)
                val vab = ab / max((b.t - a.t) / 3.6e6, 1e-4)
                val vbc = bc / max((c.t - b.t) / 3.6e6, 1e-4)
                if (ab > 2 && bc > 2 && ac < 0.3 * min(ab, bc) && vab > 250 && vbc > 250) continue
            }
            pts.add(dedup[i])
        }

        fun activityModeAt(t: Long): Mode? {
            var lo = 0; var hi = acts.size - 1; var best = -1
            while (lo <= hi) { val m = (lo + hi) ushr 1; if (acts[m].start <= t) { best = m; lo = m + 1 } else hi = m - 1 }
            for (k in best downTo max(0, best - 3)) if (t <= acts[k].end && t >= acts[k].start) return acts[k].mode
            return null
        }

        // ---- 2. final track with modes and flight arcs ---------------------------------------
        val tl = ArrayList<Long>(); val la = ArrayList<Double>(); val lo = ArrayList<Double>(); val md = ArrayList<Byte>()
        fun add(t: Long, lat: Double, lng: Double, m: Mode) { tl.add(t); la.add(lat); lo.add(lng); md.add(m.ordinal.toByte()) }
        var flights = 0
        var prev = Mode.WALK
        add(pts[0].t, pts[0].lat, pts[0].lng, Mode.WALK)
        for (i in 1 until pts.size) {
            val a = pts[i - 1]; val b = pts[i]
            val d = Geo.km(a.lat, a.lng, b.lat, b.lng)
            val dtH = max((b.t - a.t) / 3.6e6, 1e-4)
            val v = d / dtH
            val am = activityModeAt((a.t + b.t) / 2)
            val isFlight = (am == Mode.FLIGHT && d > 30) || (d > 150 && v > 200)
            if (isFlight) {
                flights++
                val steps = (d / 40).toInt().coerceIn(16, 160)
                for (s in 1 until steps) {
                    val f = s.toDouble() / steps
                    val c = Geo.interpolate(a.lat, a.lng, b.lat, b.lng, f)
                    add(a.t + ((b.t - a.t) * f).toLong(), c[0], c[1], Mode.FLIGHT)
                }
                add(b.t, b.lat, b.lng, Mode.FLIGHT)
                prev = Mode.CAR
                continue
            }
            val m = am?.takeIf { it != Mode.FLIGHT } ?: when {
                d < 0.05 -> prev
                v < 7 -> Mode.WALK
                v < 22 && prev == Mode.BIKE -> Mode.BIKE
                else -> Mode.CAR
            }
            add(b.t, b.lat, b.lng, m)
            prev = m
        }

        val n = tl.size
        val t = LongArray(n) { tl[it] }
        val x = DoubleArray(n) { Geo.mx(lo[it]) }
        val y = DoubleArray(n) { Geo.my(la[it]) }
        val mode = ByteArray(n) { md[it] }
        val segKm = DoubleArray(n)
        for (k in 1 until n) segKm[k] = Geo.km(la[k - 1], lo[k - 1], la[k], lo[k])
        fun gap(k: Int) = t[k] - t[k - 1] > GAP_MS
        fun drawn(k: Int) = !gap(k) || segKm[k] > 1.0

        val cumKm = DoubleArray(n)
        val kmByMode = DoubleArray(Mode.values().size)
        for (k in 1 until n) {
            val d = if (drawn(k)) segKm[k] else 0.0
            cumKm[k] = cumKm[k - 1] + d
            kmByMode[mode[k].toInt()] += d
        }

        // ---- 3. strokes (draw batches) with level-of-detail -------------------------------
        val strokes = ArrayList<Stroke>()
        val strokeCells = HashSet<Long>()
        run {
            var k = 1
            while (k < n) {
                if (!drawn(k)) { k++; continue }
                val start = k - 1
                val m = mode[k]
                var end = k
                if (!gap(k)) while (end + 1 < n && !gap(end + 1) && mode[end + 1] == m && end + 1 - start < 3000) end++
                var x0 = Double.MAX_VALUE; var x1 = -Double.MAX_VALUE; var y0 = Double.MAX_VALUE; var y1 = -Double.MAX_VALUE
                for (i in start..end) { x0 = min(x0, x[i]); x1 = max(x1, x[i]); y0 = min(y0, y[i]); y1 = max(y1, y[i]) }
                val lods = Array(LOD_Z.size) { simplify(x, y, start, end, 0.25 / (512.0 * 2.0.pow(LOD_Z[it]))) }
                val cells = HashSet<Long>()
                for (i in start..end) cells.add((floor(x[i] * 65536).toLong() shl 32) or (floor(y[i] * 65536).toLong() and 0xffffffffL))
                val fresh = cells.count { it !in strokeCells } > 0.15 * cells.size
                strokeCells.addAll(cells)
                strokes.add(Stroke(start, end, Mode.values()[m.toInt()], x0, x1, y0, y1, lods, fresh))
                k = end + 1
            }
        }

        // ---- 4. pacing: novelty-weighted distance + a little idle time ----------------------
        val segW = DoubleArray(n)
        val idleH = DoubleArray(n)
        val visited = HashSet<Long>()
        fun cell(i: Int) = (floor(x[i] * 16384).toLong() shl 32) or (floor(y[i] * 16384).toLong() and 0xffffffffL)
        run {
            var k = 1
            while (k < n) {
                if (gap(k) && segKm[k] <= 1.0) { idleH[k] = min((t[k] - t[k - 1]) / 3.6e6, 24.0); k++; continue }
                val start = k
                var end = k
                if (!gap(k)) while (end + 1 < n && !gap(end + 1)) end++
                var dist = 0.0
                for (s in start..end) dist += segKm[s]
                val cells = HashSet<Long>()
                for (i in start - 1..end) cells.add(cell(i))
                val novelty = cells.count { it !in visited }.toDouble() / cells.size
                visited.addAll(cells)
                val w = sqrt(dist + 0.3) * (0.08 + 0.92 * novelty)
                for (s in start..end) segW[s] = if (dist > 0) w * segKm[s] / dist else w / (end - start + 1)
                k = end + 1
            }
        }
        val tripTotal = segW.sum()
        val idleTotal = idleH.sum()
        if (idleTotal > 0) {
            val kIdle = if (tripTotal > 0) 0.12 * tripTotal / idleTotal else 1.0
            for (k in 1 until n) segW[k] += idleH[k] * kIdle
        }
        if (segW.sum() <= 0) for (k in 1 until n) segW[k] = 1.0
        val cumW = DoubleArray(n)
        for (k in 1 until n) cumW[k] = cumW[k - 1] + segW[k]
        val wTotal = cumW[n - 1]

        // ---- 5. frame budget ---------------------------------------------------------------
        val fps = o.fps
        val introSec = when { o.totalSec <= 15 -> 1.6; o.totalSec <= 30 -> 2.4; else -> 2.8 }
        val outroSec = when { o.totalSec <= 15 -> 3.6; o.totalSec <= 30 -> 5.0; else -> 6.0 }
        val I = (introSec * fps).roundToInt()
        val O = (outroSec * fps).roundToInt()
        val M = max(fps * 4, o.totalSec * fps - I - O)
        val F = I + M + O

        fun headAtW(w: Double): Double {
            if (w <= 0) return 0.0
            if (w >= wTotal) return (n - 1).toDouble()
            var a = 0; var b = n - 1
            while (b - a > 1) { val m = (a + b) ushr 1; if (cumW[m] <= w) a = m else b = m }
            val s = cumW[a + 1] - cumW[a]
            return a + if (s > 0) (w - cumW[a]) / s else 0.0
        }
        fun frameOfTime(tt: Long): Int {
            var a = 0; var b = n - 1
            if (tt <= t[0]) return I
            if (tt >= t[n - 1]) return I + M - 1
            while (b - a > 1) { val m = (a + b) ushr 1; if (t[m] <= tt) a = m else b = m }
            val f = if (t[b] > t[a]) (tt - t[a]).toDouble() / (t[b] - t[a]) else 0.0
            val w = cumW[a] + f * (cumW[b] - cumW[a])
            return I + (w / wTotal * (M - 1)).roundToInt()
        }

        val head = DoubleArray(F)
        for (f in 0 until I) head[f] = -1.0
        for (j in 0 until M) head[I + j] = headAtW(wTotal * j / (M - 1))
        for (f in I + M until F) head[f] = (n - 1).toDouble()

        // ---- 6. home (privacy) ---------------------------------------------------------------
        val homeVisit = visits.filter { it.semantic?.uppercase()?.contains("HOME") == true }
            .groupBy { (floor(it.lat * 100).toLong() shl 32) or (floor(it.lng * 100).toLong() and 0xffffffffL) }
            .maxByOrNull { it.value.size }?.value?.first()
        val home: DoubleArray? = homeVisit?.let { doubleArrayOf(it.lat, it.lng) }
            ?: visits.groupBy { (floor(it.lat * 100).toLong() shl 32) or (floor(it.lng * 100).toLong() and 0xffffffffL) }
                .maxByOrNull { g -> g.value.sumOf { it.end - it.start } }?.value?.first()?.let { doubleArrayOf(it.lat, it.lng) }

        // ---- 7. camera -----------------------------------------------------------------------
        val W = Frame.W.toDouble(); val H = Frame.H.toDouble()
        fun fit(x0: Double, x1: Double, y0: Double, y1: Double, top: Double, bottom: Double, maxZ: Double, zCap: Double = 99.0): DoubleArray {
            val midLat = Geo.lat((y0 + y1) / 2)
            val minSpan = 2.5 / Geo.EARTH_KM / max(cos(Math.toRadians(midLat)), 0.2)
            val bw = max(x1 - x0, minSpan); val bh = max(y1 - y0, minSpan)
            val availW = W - 2 * 150.0
            val availH = (bottom - top) - 2 * 40.0
            val z = log2(min(availW / (bw * 512), availH / (bh * 512))).coerceIn(1.0, min(maxZ, zCap))
            val s = 512.0 * 2.0.pow(z)
            return doubleArrayOf((x0 + x1) / 2, (y0 + y1) / 2 + (H / 2 - (top + bottom) / 2) / s, z)
        }
        var ax0 = Double.MAX_VALUE; var ax1 = -Double.MAX_VALUE; var ay0 = Double.MAX_VALUE; var ay1 = -Double.MAX_VALUE
        for (i in 0 until n) { ax0 = min(ax0, x[i]); ax1 = max(ax1, x[i]); ay0 = min(ay0, y[i]); ay1 = max(ay1, y[i]) }

        val tx = DoubleArray(F); val ty = DoubleArray(F); val tz = DoubleArray(F)
        val intro = fit(ax0, ax1, ay0, ay1, Frame.MAIN_TOP, Frame.MAIN_BOTTOM, 12.0, 4.2)
        for (f in 0 until I) { tx[f] = intro[0]; ty[f] = intro[1]; tz[f] = intro[2] }
        val outro = fit(ax0, ax1, ay0, ay1, Frame.OUTRO_TOP, Frame.OUTRO_BOTTOM, 12.0)
        for (f in I + M until F) { tx[f] = outro[0]; ty[f] = outro[1]; tz[f] = outro[2] }

        val wb = (1.3 * fps).toInt(); val wf = (1.1 * fps).toInt()
        val sMinX = Sliding(x, true); val sMaxX = Sliding(x, false)
        val sMinY = Sliding(y, true); val sMaxY = Sliding(y, false)
        for (j in 0 until M) {
            val loI = floor(head[I + max(0, j - wb)]).toInt().coerceIn(0, n - 1)
            val hiI = max(loI, ceil(head[I + min(M - 1, j + wf)]).toInt().coerceIn(0, n - 1))
            val x0 = sMinX.query(loI, hiI); val x1 = sMaxX.query(loI, hiI)
            val y0 = sMinY.query(loI, hiI); val y1 = sMaxY.query(loI, hiI)
            var maxZ = 13.0
            if (o.privacy && home != null) {
                val cLat = Geo.lat((y0 + y1) / 2); val cLng = Geo.lng((x0 + x1) / 2)
                if (Geo.km(cLat, cLng, home[0], home[1]) < 6) maxZ = 11.0
            }
            val r = fit(x0, x1, y0, y1, Frame.MAIN_TOP, Frame.MAIN_BOTTOM, maxZ)
            tx[I + j] = r[0]; ty[I + j] = r[1]; tz[I + j] = r[2]
        }

        val sigma = 0.55 * fps
        val camX = gauss(tx, sigma); val camY = gauss(ty, sigma)
        var camZ = gauss(tz, sigma)
        fun contain(z: DoubleArray) {
            for (f in I until I + M) {
                val h = head[f]
                val hx = run { val i = floor(h).toInt().coerceIn(0, n - 1); if (i >= n - 1) x[n - 1] else x[i] + (h - i) * (x[i + 1] - x[i]) }
                val hy = run { val i = floor(h).toInt().coerceIn(0, n - 1); if (i >= n - 1) y[n - 1] else y[i] + (h - i) * (y[i + 1] - y[i]) }
                val dx = kotlin.math.abs(hx - camX[f]) * 512
                val dyUp = (camY[f] - hy) * 512
                val dyDown = (hy - camY[f]) * 512
                var zz = z[f]
                if (dx > 0) zz = min(zz, log2(420.0 / dx))
                if (dyUp > 0) zz = min(zz, log2((H / 2 - 450) / dyUp))
                if (dyDown > 0) zz = min(zz, log2((1460 - H / 2) / dyDown))
                z[f] = max(1.0, zz)
            }
        }
        contain(camZ)
        camZ = gauss(camZ, 0.3 * fps)
        contain(camZ)

        // ---- 8. dots and places ----------------------------------------------------------------
        val dotMap = LinkedHashMap<Long, IntArray>() // frame, count, index
        val dotPos = ArrayList<DoubleArray>()
        val placeMap = LinkedHashMap<Long, Place>()
        val placeSrc = if (visits.isNotEmpty()) visits.map { doubleArrayOf(it.lat, it.lng, it.start.toDouble()) } else {
            (1 until pts.size).filter { pts[it].t - pts[it - 1].t > 45 * 60_000 }.map { doubleArrayOf(pts[it - 1].lat, pts[it - 1].lng, pts[it - 1].t.toDouble()) }
        }
        val homeVisits = visits.filter { it.semantic?.uppercase()?.contains("HOME") == true }.map { it.start }.toHashSet()
        for (v in visits) {
            if (o.privacy && v.start in homeVisits) continue
            val vx = Geo.mx(v.lng); val vy = Geo.my(v.lat)
            val key = (floor(vx * 131072).toLong() shl 32) or (floor(vy * 131072).toLong() and 0xffffffffL)
            val e = dotMap[key]
            if (e == null) { dotMap[key] = intArrayOf(frameOfTime(v.start), 1, dotPos.size); dotPos.add(doubleArrayOf(vx, vy)) } else e[1]++
        }
        val dots = dotMap.values.map { Dot(dotPos[it[2]][0], dotPos[it[2]][1], it[0], it[1]) }.sortedBy { it.frame }
        for (s in placeSrc) {
            val key = (floor(s[0] / 0.08).toLong() shl 32) or (floor(s[1] / 0.08).toLong() and 0xffffffffL)
            if (key !in placeMap) placeMap[key] = Place(Geo.mx(s[1]), Geo.my(s[0]), s[0], s[1], frameOfTime(s[2].toLong()))
        }
        val places = placeMap.values.sortedBy { it.frame }
        var farthest: Place? = null
        var farKm = 0.0
        if (home != null) for (p in places) {
            val d = Geo.km(home[0], home[1], p.lat, p.lng)
            if (d > farKm) { farKm = d; farthest = p }
        }

        return Plan(
            o.year, zone, fps, I, M, O, n, x, y, t, mode, cumKm, strokes, head, camX, camY, camZ,
            dots, places, farthest, farKm, kmByMode, flights, home, o.hideHomeNames,
        )
    }

    private fun log2(v: Double) = ln(v) / ln(2.0)

    /** Zero-phase gaussian smoothing (clamped edges). */
    private fun gauss(a: DoubleArray, sigma: Double): DoubleArray {
        val r = ceil(sigma * 3).toInt()
        val k = DoubleArray(2 * r + 1) { val d = (it - r) / sigma; exp(-0.5 * d * d) }
        val out = DoubleArray(a.size)
        for (i in a.indices) {
            var s = 0.0; var ws = 0.0
            for (j in -r..r) { val v = a[(i + j).coerceIn(0, a.size - 1)]; s += v * k[j + r]; ws += k[j + r] }
            out[i] = s / ws
        }
        return out
    }

    /** Douglas–Peucker, returns kept indices (absolute). */
    private fun simplify(x: DoubleArray, y: DoubleArray, from: Int, to: Int, tol: Double): IntArray {
        val cnt = to - from + 1
        if (cnt <= 2) return intArrayOf(from, to)
        val keep = BooleanArray(cnt)
        keep[0] = true; keep[cnt - 1] = true
        val stack = ArrayDeque<Long>()
        stack.addLast(cnt - 1L)
        val tol2 = tol * tol
        while (stack.isNotEmpty()) {
            val e = stack.removeLast()
            val a = (e ushr 32).toInt(); val b = (e and 0xffffffffL).toInt()
            if (b - a < 2) continue
            val ax = x[from + a]; val ay = y[from + a]; val bx = x[from + b]; val by = y[from + b]
            val dx = bx - ax; val dy = by - ay
            val len2 = dx * dx + dy * dy
            var best = -1; var bestD = tol2
            for (i in a + 1 until b) {
                val px = x[from + i] - ax; val py = y[from + i] - ay
                val d2 = if (len2 == 0.0) px * px + py * py else {
                    val u = ((px * dx + py * dy) / len2).coerceIn(0.0, 1.0)
                    val qx = px - u * dx; val qy = py - u * dy
                    qx * qx + qy * qy
                }
                if (d2 > bestD) { bestD = d2; best = i }
            }
            if (best > 0) {
                keep[best] = true
                stack.addLast((a.toLong() shl 32) or best.toLong())
                stack.addLast((best.toLong() shl 32) or b.toLong())
            }
        }
        var c = 0
        for (k in keep) if (k) c++
        val out = IntArray(c)
        var j = 0
        for (i in 0 until cnt) if (keep[i]) out[j++] = from + i
        return out
    }

    /** Sliding window min/max for non-decreasing window bounds. */
    private class Sliding(private val a: DoubleArray, private val isMin: Boolean) {
        private val dq = IntArray(a.size)
        private var h = 0
        private var tl = 0
        private var added = -1
        fun query(lo: Int, hi: Int): Double {
            while (added < hi) {
                added++
                val v = a[added]
                while (tl > h && (if (isMin) a[dq[tl - 1]] >= v else a[dq[tl - 1]] <= v)) tl--
                dq[tl++] = added
            }
            while (h < tl - 1 && dq[h] < lo) h++
            return a[dq[h]]
        }
    }
}
