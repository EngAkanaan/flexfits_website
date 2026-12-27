#!/usr/bin/env python3
"""Upload FLEX product photos to Supabase Storage and link them to products.

1. In Google Drive, download the "FLEX STORE" photo folders (right click > Download) and unzip them.
2. In Supabase > Project Settings > API, copy the project URL and the service_role key.
3. Run:
   SUPABASE_URL=https://craqgdlbluzlxvczvzrs.supabase.co SUPABASE_SERVICE_ROLE_KEY=... python3 upload_photos.py /path/to/unzipped/folder

Each photo whose file name is an item code (FS001.jpg, FT067.webp ...) goes to
product-images/<code>/<file> and becomes that product's picture. Other files are skipped.
Never share or commit the service_role key.
"""
import json, mimetypes, os, sys, urllib.parse, urllib.request

URL = os.environ["SUPABASE_URL"].rstrip("/")
KEY = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
H = {"apikey": KEY, "Authorization": f"Bearer {KEY}"}

def req(method, path, data=None, headers=None):
    r = urllib.request.Request(URL + path, data=data, method=method, headers={**H, **(headers or {})})
    with urllib.request.urlopen(r) as resp:
        return resp.read()

codes = {row["Product_ID"].upper(): row["Product_ID"] for row in json.loads(
    req("GET", "/rest/v1/products?select=Product_ID&limit=10000"))}
done, skipped = 0, []
for root, _, files in os.walk(sys.argv[1]):
    for name in sorted(files):
        stem = os.path.splitext(name)[0].strip().upper()
        if stem not in codes:
            skipped.append(name); continue
        code = codes[stem]
        mime = mimetypes.guess_type(name)[0] or "image/jpeg"
        obj = f"{code}/{urllib.parse.quote(name)}"
        with open(os.path.join(root, name), "rb") as f:
            req("POST", f"/storage/v1/object/product-images/{obj}", f.read(),
                {"Content-Type": mime, "x-upsert": "true"})
        public = f"{URL}/storage/v1/object/public/product-images/{obj}"
        req("PATCH", f"/rest/v1/products?Product_ID=eq.{urllib.parse.quote(code)}",
            json.dumps({"images": [public], "Pictures": public}).encode(),
            {"Content-Type": "application/json", "Prefer": "return=minimal"})
        done += 1
        print("ok", code)
print(f"{done} photos linked, {len(skipped)} files skipped (name is not an item code)")
