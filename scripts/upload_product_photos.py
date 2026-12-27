"""Upload the photos in product-photos/ to Supabase Storage and link them to products.

Needs two environment variables: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
Reads only the files in this repo. Writes only to the product-images bucket
(under <code>/) and the images and Pictures columns of matching products.
"""
import json, os, re, sys, urllib.request, urllib.error, collections

URL = os.environ["SUPABASE_URL"].rstrip("/")
KEY = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
HERE = os.path.join(os.path.dirname(__file__), "..", "product-photos")
H = {"Authorization": f"Bearer {KEY}", "apikey": KEY}

def call(method, url, data=None, extra=None):
    req = urllib.request.Request(url, data=data, method=method, headers={**H, **(extra or {})})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()

manifest = json.load(open(os.path.join(HERE, "manifest.json")))
by_code = collections.defaultdict(list)
failed = []
for item in manifest:
    code, name = item["code"], item["file"]
    if not re.fullmatch(r"[A-Z]{2}\d{3}(-\d)?\.webp", name):
        failed.append(name); continue
    with open(os.path.join(HERE, name), "rb") as f:
        body = f.read()
    st, txt = call("POST", f"{URL}/storage/v1/object/product-images/{code}/{name}", body,
                   {"Content-Type": "image/webp", "x-upsert": "true", "cache-control": "31536000"})
    if st not in (200, 201):
        print("upload failed", name, st, txt[:200]); failed.append(name); continue
    by_code[code].append(f"{URL}/storage/v1/object/public/product-images/{code}/{name}")

linked = 0
for code, urls in by_code.items():
    urls.sort(key=lambda u: (u.endswith(".webp") and "-" in u.rsplit("/", 1)[1], u))
    st, txt = call("PATCH", f"{URL}/rest/v1/products?Product_ID=eq.{code}",
                   json.dumps({"images": urls, "Pictures": urls[0]}).encode(),
                   {"Content-Type": "application/json", "Prefer": "return=representation"})
    if st in (200, 204) and txt not in (b"[]", b""):
        linked += 1
    else:
        print("no product row for", code, st, txt[:200])

print(f"uploaded {sum(len(v) for v in by_code.values())} photos, linked {linked} products, failed {len(failed)}")
sys.exit(1 if failed else 0)
