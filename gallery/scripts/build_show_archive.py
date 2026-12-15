"""Build gallery/data/show-archive.json from the git history of shows.json.

One-time back-fill for the seen history (2026-12-15): every show the page has
ever listed since show keys began (Build 2, 2026-10-25), keyed the way the
page keys shows (galleryId::slug(title)), with its latest known details. The
page uses it only to fill in details for Seen marks made before records
existed. Re-runnable; needs enough git history (git fetch --depth=1000).
"""
import json, re, subprocess, sys

PATH = "gallery/data/shows.json"
REF = sys.argv[1] if len(sys.argv) > 1 else "HEAD"

def slug(s):
    return re.sub(r"^-+|-+$", "", re.sub(r"[^a-z0-9]+", "-", str(s).lower()))

def git(*a):
    return subprocess.run(["git", *a], capture_output=True, text=True, check=True).stdout

commits = git("log", "--reverse", "--format=%H %ad", "--date=short", REF, "--", PATH).split("\n")
galleries = {g["id"]: g for g in json.load(open("gallery/data/galleries.json"))}
archive = {}
for line in filter(None, commits):
    sha, day = line.split()
    try:
        data = json.loads(git("show", f"{sha}:{PATH}"))
    except Exception:
        continue
    shows = data["shows"] if isinstance(data, dict) else data
    try:  # galleries as of that commit, for venues since removed
        old_g = {g["id"]: g for g in json.loads(git("show", f"{sha}:gallery/data/galleries.json"))}
    except Exception:
        old_g = {}
    for sh in shows:
        gid, title = sh.get("galleryId"), sh.get("title")
        if not gid or not title:
            continue
        key = f"{gid}::{slug(title)}"
        g = galleries.get(gid) or old_g.get(gid) or {}
        prev = archive.get(key, {})
        closes = sh.get("closes")
        archive[key] = {
            "key": key,
            "galleryId": gid,
            "gallery": g.get("name") or prev.get("gallery") or gid,
            "neighborhood": g.get("neighborhood") or prev.get("neighborhood"),
            "title": title,
            "artist": sh.get("artists") or prev.get("artist"),
            "closes": closes if closes and closes != "ongoing" else prev.get("closes"),
            "image": sh.get("image") or prev.get("image"),
            "url": sh.get("url") or prev.get("url"),
            "lat": g.get("lat"), "lng": g.get("lng"),
            "firstListed": prev.get("firstListed") or day,
            "lastListed": day,
        }

out = {"built": git("log", "-1", "--format=%ad", "--date=short", REF).strip(),
       "note": "One-time snapshot for back-filling Seen history; not updated by the refresh.",
       "shows": sorted(archive.values(), key=lambda r: r["key"])}
json.dump(out, open("gallery/data/show-archive.json", "w"), indent=1, ensure_ascii=False)
print(len(out["shows"]), "shows from", len([c for c in commits if c]), "commits")
