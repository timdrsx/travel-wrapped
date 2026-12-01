"""Build web/data/cities.tsv from GeoNames cities5000 (CC BY 4.0, https://www.geonames.org/).

Usage: python build_cities.py cities5000.zip ../web/data/cities.tsv

Output lines: name <TAB> lat <TAB> lng <TAB> country code <TAB> population
Neighbourhood entries (PPLX) and abandoned places are dropped.
"""
import io
import sys
import zipfile

src, dst = sys.argv[1], sys.argv[2]
skip = {"PPLX", "PPLH", "PPLQ", "PPLW", "PPLCH"}
rows = []
with zipfile.ZipFile(src) as z:
    with z.open("cities5000.txt") as f:
        for line in io.TextIOWrapper(f, encoding="utf-8"):
            c = line.rstrip("\n").split("\t")
            if len(c) < 15 or c[7] in skip:
                continue
            name, lat, lng, cc, pop = c[1], float(c[4]), float(c[5]), c[8], int(c[14] or 0)
            if "\t" in name or not cc:
                continue
            rows.append((name, f"{lat:.4f}", f"{lng:.4f}", cc, str(pop)))
rows.sort(key=lambda r: -int(r[4]))
with open(dst, "w", encoding="utf-8", newline="\n") as out:
    for r in rows:
        out.write("\t".join(r) + "\n")
print(len(rows), "cities")
