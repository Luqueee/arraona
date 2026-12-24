"""Downloads the CC0 / free sources into data/cache/character."""
import os
import subprocess
import urllib.request
import zipfile

CACHE = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "data", "cache", "character"))
REPOS = {
    "makehuman": "https://github.com/makehumancommunity/makehuman.git",
    "mpfb2": "https://github.com/makehumancommunity/mpfb2.git",
}
PACKS = {
    name: f"https://files.makehumancommunity.org/asset_packs/{name}/{name}_cc0.zip"
    for name in ("makehuman_system_assets", "skins01", "hair01", "pants01", "shirts01", "shoes01")
}
TAKES = ("08_03", "16_46", "82_08")
CMU = "https://raw.githubusercontent.com/una-dinosauria/cmu-mocap/master/data/{:03d}/{}.bvh"


def ensure():
    os.makedirs(CACHE, exist_ok=True)
    for name, url in REPOS.items():
        path = os.path.join(CACHE, name)
        if not os.path.isdir(path):
            subprocess.run(["git", "clone", "-q", "--depth", "1", url, path], check=True)
    for name, url in PACKS.items():
        path = os.path.join(CACHE, "x", name)
        if not os.path.isdir(path):
            archive = os.path.join(CACHE, name + ".zip")
            urllib.request.urlretrieve(url, archive)
            with zipfile.ZipFile(archive) as z:
                z.extractall(path)
            os.remove(archive)
    os.makedirs(os.path.join(CACHE, "cmu"), exist_ok=True)
    for take in TAKES:
        path = os.path.join(CACHE, "cmu", take + ".bvh")
        if not os.path.isfile(path):
            urllib.request.urlretrieve(CMU.format(int(take.split("_")[0]), take), path)
