#!/usr/bin/env python3
"""Write data/registry.json: dated facts from the public npm registry (anonymous, read-only).

Only registry.npmjs.org is asked. Download counts live on another host and are not collected here.
Run again to refresh; the videos draw whatever date the file carries.
"""
import datetime as dt
import json
import pathlib
import urllib.error
import urllib.parse
import urllib.request

HERE = pathlib.Path(__file__).resolve().parent
PIN = "0.15.1"  # pnpm-workspace.yaml and both package.json files
OWN = ["@smthrs/effect-tanstack-db", "@smthrs/effect-electric"]
FIELD = ["rxdb", "@rocicorp/zero", "@powersync/web", "@livestore/livestore", "jazz-tools"]


def fetch(name):
    url = "https://registry.npmjs.org/" + urllib.parse.quote(name, safe="@")
    try:
        with urllib.request.urlopen(url, timeout=60) as response:
            return url, response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return url, error.code, None


def effect_dependency(manifest):
    if "effect" in manifest.get("dependencies", {}):
        return "dependency"
    if "effect" in manifest.get("peerDependencies", {}):
        optional = manifest.get("peerDependenciesMeta", {}).get("effect", {}).get("optional")
        return "optional peer" if optional else "peer"
    return "none"


def main():
    out = {"date": dt.datetime.now(dt.timezone.utc).date().isoformat(), "own": {}, "field": {}}
    for name in OWN:
        url, status, _ = fetch(name)
        out["own"][name] = {"url": url, "status": status}
    for name in FIELD:
        url, status, doc = fetch(name)
        latest = doc["dist-tags"]["latest"]
        times = {v: doc["time"][v] for v in doc["versions"]}
        out["field"][name] = {
            "url": url,
            "first": min(times.values())[:10],
            "latest": latest,
            "latestDate": times[latest][:10],
            "effect": effect_dependency(doc["versions"][latest]),
        }
    url, status, doc = fetch("@tanstack/db")
    times = {v: doc["time"][v] for v in doc["versions"]}
    newer = sorted((when, v) for v, when in times.items() if when > times[PIN])
    out["upstream"] = {
        "url": url,
        "pin": PIN,
        "pinDate": times[PIN][:10],
        "latest": doc["dist-tags"]["latest"],
        "newer": [{"version": v, "date": when[:10]} for when, v in newer],
    }
    (HERE / "registry.json").write_text(json.dumps(out, indent=2) + "\n")
    print(json.dumps(out, indent=2))


if __name__ == "__main__":
    main()
