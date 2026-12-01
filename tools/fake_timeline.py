"""Generate a realistic fake Timeline.json (Android on-device export format) for testing.

Usage: python fake_timeline.py out.json [year]
"""
import json
import math
import random
import sys
from datetime import datetime, timedelta, timezone

random.seed(7)
YEAR = int(sys.argv[2]) if len(sys.argv) > 2 else 2026
TZ = timezone(timedelta(hours=1))

PLACES = {
    "home": (48.8606, 2.3376),
    "work": (48.8925, 2.2370),
    "gym": (48.8530, 2.3690),
    "friends": (48.8800, 2.3550),
    "parc": (48.8462, 2.3371),
    "versailles": (48.8049, 2.1204),
    "lyon": (45.7600, 4.8357),
    "lyon_bellecour": (45.7578, 4.8320),
    "lisbonne": (38.7223, -9.1393),
    "sintra": (38.8029, -9.3817),
    "cdg": (49.0097, 2.5479),
    "orly": (48.7262, 2.3652),
    "lis_airport": (38.7742, -9.1342),
    "jfk": (40.6413, -73.7781),
    "nyc": (40.7580, -73.9855),
    "brooklyn": (40.6782, -73.9442),
    "rennes": (48.1173, -1.6778),
    "saint_malo": (48.6493, -2.0257),
    "crozon": (48.2464, -4.4897),
    "quimper": (47.9960, -4.1024),
    "annecy": (45.8992, 6.1294),
    "marseille": (43.2965, 5.3698),
}


def fmt(t):
    return t.isoformat(timespec="milliseconds")


def ll(p):
    return f"{p[0]:.7f}°, {p[1]:.7f}°"


segments = []


def visit(t0, t1, place, semantic="UNKNOWN"):
    segments.append({
        "startTime": fmt(t0), "endTime": fmt(t1),
        "visit": {"hierarchyLevel": 0, "probability": 0.9,
                  "topCandidate": {"placeId": f"place_{place}", "semanticType": semantic, "probability": 0.8,
                                   "placeLocation": {"latLng": ll(PLACES[place])}}},
    })


def km(a, b):
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    dl = math.radians(b[1] - a[1])
    h = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * 6371 * math.asin(math.sqrt(h))


def move(t0, a, b, mode, speed_kmh, wobble=0.15):
    pa, pb = PLACES[a], PLACES[b]
    d = km(pa, pb) * (1.25 if mode != "FLYING" else 1.0)
    dur = timedelta(hours=d / speed_kmh)
    t1 = t0 + dur
    segments.append({
        "startTime": fmt(t0), "endTime": fmt(t1),
        "activity": {"start": {"latLng": ll(pa)}, "end": {"latLng": ll(pb)}, "distanceMeters": d * 1000,
                     "probability": 0.9, "topCandidate": {"type": mode, "probability": 0.9}},
    })
    if mode != "FLYING":
        n = max(4, int(dur.total_seconds() / 90))
        phase = random.random() * 6
        amp = wobble * km(pa, pb) / 111 * 0.25
        pts = []
        for i in range(n + 1):
            f = i / n
            lat = pa[0] + (pb[0] - pa[0]) * f
            lng = pa[1] + (pb[1] - pa[1]) * f
            w = math.sin(f * math.pi) * amp * math.sin(f * 7 + phase)
            lat += w * (pb[1] - pa[1]) / (abs(pb[1] - pa[1]) + abs(pb[0] - pa[0]) + 1e-9)
            lng -= w * (pb[0] - pa[0]) / (abs(pb[1] - pa[1]) + abs(pb[0] - pa[0]) + 1e-9)
            lat += random.gauss(0, 0.00012)
            lng += random.gauss(0, 0.00012)
            pts.append({"point": f"{lat:.7f}°, {lng:.7f}°", "time": fmt(t0 + dur * f)})
        segments.append({"startTime": fmt(t0), "endTime": fmt(t1), "timelinePath": pts})
    return t1


def day(d):
    return datetime(YEAR, d.month, d.day, tzinfo=TZ)


trips = {
    (3, 14): "lyon", (4, 18): "lisbonne", (5, 23): "versailles", (6, 12): "annecy",
    (7, 20): "bretagne", (9, 5): "marseille", (10, 24): "nyc",
}

d = datetime(YEAR, 1, 1, tzinfo=TZ)
end = datetime(YEAR, 12, 31, tzinfo=TZ)
skip_until = None
while d <= end:
    if skip_until and d < skip_until:
        d += timedelta(days=1)
        continue
    t = d + timedelta(hours=8, minutes=random.randint(0, 40))
    key = (d.month, d.day)
    if key in trips:
        dest = trips[key]
        visit(d, t, "home", "HOME")
        if dest == "lyon":
            t = move(t, "home", "lyon", "IN_TRAIN", 230, 0.05); visit(t, t + timedelta(hours=3), "lyon")
            t = move(t + timedelta(hours=3), "lyon", "lyon_bellecour", "WALKING", 4.5); visit(t, t + timedelta(hours=20), "lyon_bellecour")
            t = move(t + timedelta(hours=20), "lyon_bellecour", "home", "IN_TRAIN", 230, 0.05)
            skip_until = d + timedelta(days=2)
        elif dest == "lisbonne":
            t = move(t, "home", "orly", "IN_PASSENGER_VEHICLE", 35); visit(t, t + timedelta(hours=1.5), "orly")
            t = move(t + timedelta(hours=1.5), "orly", "lis_airport", "FLYING", 650); visit(t, t + timedelta(hours=1), "lis_airport")
            t = move(t + timedelta(hours=1), "lis_airport", "lisbonne", "IN_PASSENGER_VEHICLE", 30); visit(t, t + timedelta(hours=26), "lisbonne")
            t = move(t + timedelta(hours=26), "lisbonne", "sintra", "IN_TRAIN", 50); visit(t, t + timedelta(hours=6), "sintra")
            t = move(t + timedelta(hours=6), "sintra", "lisbonne", "IN_TRAIN", 50); visit(t, t + timedelta(hours=30), "lisbonne")
            t = move(t + timedelta(hours=30), "lisbonne", "lis_airport", "IN_PASSENGER_VEHICLE", 30)
            t = move(t + timedelta(hours=1.5), "lis_airport", "orly", "FLYING", 650)
            t = move(t + timedelta(hours=0.5), "orly", "home", "IN_PASSENGER_VEHICLE", 35)
            skip_until = d + timedelta(days=4)
        elif dest == "versailles":
            t = move(t, "home", "versailles", "CYCLING", 16, 0.2); visit(t, t + timedelta(hours=4), "versailles")
            t = move(t + timedelta(hours=4), "versailles", "home", "CYCLING", 16, 0.2)
        elif dest == "annecy":
            t = move(t, "home", "annecy", "IN_PASSENGER_VEHICLE", 95, 0.12); visit(t, t + timedelta(hours=40), "annecy")
            t = move(t + timedelta(hours=40), "annecy", "home", "IN_PASSENGER_VEHICLE", 95, 0.12)
            skip_until = d + timedelta(days=3)
        elif dest == "marseille":
            t = move(t, "home", "marseille", "IN_TRAIN", 240, 0.05); visit(t, t + timedelta(hours=44), "marseille")
            t = move(t + timedelta(hours=44), "marseille", "home", "IN_TRAIN", 240, 0.05)
            skip_until = d + timedelta(days=3)
        elif dest == "bretagne":
            legs = [("home", "rennes"), ("rennes", "saint_malo"), ("saint_malo", "crozon"), ("crozon", "quimper"), ("quimper", "home")]
            for a, b in legs:
                t = move(t, a, b, "IN_PASSENGER_VEHICLE", 85, 0.18)
                if b != "home":
                    visit(t, t + timedelta(hours=22), b)
                    t += timedelta(hours=22)
            skip_until = d + timedelta(days=6)
        elif dest == "nyc":
            t = move(t, "home", "cdg", "IN_PASSENGER_VEHICLE", 40); visit(t, t + timedelta(hours=2), "cdg")
            t = move(t + timedelta(hours=2), "cdg", "jfk", "FLYING", 800); visit(t, t + timedelta(hours=1), "jfk")
            t = move(t + timedelta(hours=1), "jfk", "nyc", "IN_PASSENGER_VEHICLE", 30); visit(t, t + timedelta(hours=20), "nyc")
            t = move(t + timedelta(hours=20), "nyc", "brooklyn", "WALKING", 4.5); visit(t, t + timedelta(hours=5), "brooklyn")
            t = move(t + timedelta(hours=5), "brooklyn", "nyc", "IN_SUBWAY", 25); visit(t, t + timedelta(hours=60), "nyc")
            t = move(t + timedelta(hours=60), "nyc", "jfk", "IN_PASSENGER_VEHICLE", 30)
            t = move(t + timedelta(hours=2), "jfk", "cdg", "FLYING", 850)
            t = move(t + timedelta(hours=1), "cdg", "home", "IN_PASSENGER_VEHICLE", 40)
            skip_until = d + timedelta(days=5)
        visit(t, t + timedelta(hours=8), "home", "HOME")
    elif d.weekday() < 5:
        visit(d, t, "home", "HOME")
        t = move(t, "home", "work", "IN_SUBWAY", 22, 0.08); visit(t, t + timedelta(hours=8.5), "work", "WORK")
        t += timedelta(hours=8.5)
        if random.random() < 0.3:
            t = move(t, "work", "gym", "IN_SUBWAY", 22, 0.08); visit(t, t + timedelta(hours=1.5), "gym")
            t = move(t + timedelta(hours=1.5), "gym", "home", "WALKING", 4.5)
        else:
            t = move(t, "work", "home", "IN_SUBWAY", 22, 0.08)
        visit(t, d + timedelta(days=1), "home", "HOME")
    else:
        visit(d, t + timedelta(hours=3), "home", "HOME")
        t += timedelta(hours=3)
        dest = random.choice(["friends", "parc", "gym"])
        t = move(t, "home", dest, "WALKING", 4.5, 0.3); visit(t, t + timedelta(hours=3), dest)
        t = move(t + timedelta(hours=3), dest, "home", "WALKING", 4.5, 0.3)
        visit(t, d + timedelta(days=1), "home", "HOME")
    d += timedelta(days=1)

segments.sort(key=lambda s: s["startTime"])
with open(sys.argv[1], "w", encoding="utf-8") as f:
    json.dump({"semanticSegments": segments, "rawSignals": [], "userLocationProfile": {}}, f, ensure_ascii=False)
print(f"{len(segments)} segments")
