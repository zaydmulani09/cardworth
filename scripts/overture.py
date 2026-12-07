import json
import re
import sys

import duckdb

release, out = sys.argv[1], sys.argv[2]
if not re.fullmatch(r"\d{4}-\d{2}-\d{2}\.\d+", release):
    sys.exit("bad release name")

con = duckdb.connect()
con.execute("INSTALL httpfs")
con.execute("LOAD httpfs")
con.execute("SET s3_region = 'us-west-2'")
rows = con.execute(f"""
    SELECT names.primary, websites, bbox.xmin::DOUBLE, bbox.ymin::DOUBLE, addresses[1].region
    FROM read_parquet('s3://overturemaps-us-west-2/release/{release}/theme=places/type=place/*')
    WHERE ((bbox.xmin BETWEEN -180 AND -64 AND bbox.ymin BETWEEN 17 AND 72)
        OR (bbox.xmin BETWEEN -172 AND -168 AND bbox.ymin BETWEEN -15 AND -10)
        OR (bbox.xmin BETWEEN 144 AND 147 AND bbox.ymin BETWEEN 13 AND 21))
      AND basic_category = 'library'
      AND len(websites) > 0
      AND addresses[1].country IN ('US', 'PR', 'GU', 'VI', 'AS', 'MP')
      AND coalesce(operating_status, '') <> 'permanently_closed'
""").fetchall()

with open(out, "w") as f:
    json.dump([{"name": n, "websites": w, "lon": x, "lat": y, "region": r} for n, w, x, y, r in rows], f)
print(f"overture {release}: {len(rows)} libraries with a website")
