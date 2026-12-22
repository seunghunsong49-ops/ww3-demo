"""체험판 웹앱용 데이터와 그림을 Unity 프로젝트 파일에서 만듭니다.

사용법(저장소 맨 위에서):  python3 WebDemo/tools/build_data.py
결과: WebDemo/data/game.json, WebDemo/img/*.webp
Unity 쪽 데이터(Assets/_Project/Data)나 그림을 바꾼 뒤 다시 돌리면 됩니다.
"""
import json
import os
import sys

from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
ISO2 = json.load(open(os.path.join(os.path.dirname(__file__), "iso2.json"), encoding="utf-8"))
DATA = os.path.join(ROOT, "Assets", "_Project", "Data")
RES = os.path.join(ROOT, "Assets", "_Project", "Resources")
OUT = os.path.join(ROOT, "WebDemo")
# 포병 그림이 아직 Unity 폴더에 없으면 프로젝트 공유 폴더의 그림을 씁니다.
ART_FALLBACK = os.environ.get("ARTILLERY_DIR", "/mnt/project-files/units/artillery")


def load(*parts):
    with open(os.path.join(DATA, *parts), encoding="utf-8") as f:
        return json.load(f)


def rle(values):
    """[값, 개수, 값, 개수, ...] 로 줄입니다."""
    out = []
    prev, count = None, 0
    for v in values:
        if v == prev:
            count += 1
        else:
            if prev is not None:
                out += [prev, count]
            prev, count = v, 1
    if prev is not None:
        out += [prev, count]
    return out


def build_json():
    m = load("Map", "world_map.json")
    w, h = m["width"], m["height"]
    terrain = "".join(m["rows"])
    mountain = "".join("1" if ch == "M" else "0" for row in m["terrain"] for ch in row)
    country = [v for row in m["country_index"] for v in row]
    zone = [v for row in m["city_zone"] for v in row]
    assert len(terrain) == w * h and len(country) == w * h and len(zone) == w * h

    game = {
        "w": w,
        "h": h,
        "terrain": terrain,
        "mountain": mountain,
        "country": rle(country),
        "zone": rle(zone),
        "countries": [{"id": c["id"], "code": c["code"], "ko": c["name_ko"], "color": c["color"], "a2": ISO2.get(c["code"], "")} for c in m["countries"]],
        "cities": [
            {
                "id": c.get("id", i),
                "ko": c["name_ko"],
                "code": c["country"],
                "cap": bool(c.get("capital")),
                "lv": c["level"],
                "cell": c["cell"],
                "isl": bool(c.get("island")),
            }
            for i, c in enumerate(m["cities"])
        ],
        "ports": load("Map", "ports.json"),
        "units": load("Units", "units.json"),
        "buildings": load("City", "buildings.json"),
        "economy": load("Economy", "resource_rules.json"),
        "start_forces": load("Units", "start_forces.json")["countries"],
    }
    # 체험판에만 먼저 넣은 부대(Unity에 같은 id가 생기면 Unity 값을 씀)
    with open(os.path.join(OUT, "tools", "extra_units.json"), encoding="utf-8") as f:
        have = {u["id"] for u in game["units"]["units"]}
        for u in json.load(f)["units"]:
            if u["id"] not in have:
                game["units"]["units"].append(u)
    # 병종 균형(2026-12-19): 전차는 더 세게, 보병은 약하게, 포병은 공격력만 올림
    STAT_SCALE = {
        "armor": {"hp": 1.25, "attack": 1.3, "defense": 1.25},
        "infantry": {"hp": 0.85, "attack": 0.8, "defense": 0.85},
        "artillery": {"attack": 1.3, "hp": 0.7},
    }
    for u in game["units"]["units"]:
        for k, f in STAT_SCALE.get(u["category"], {}).items():
            u[k] = int(round(u[k] * f))
    for p in game["ports"]["ports"]:
        p.pop("source", None)
        p.pop("name", None)
    os.makedirs(os.path.join(OUT, "data"), exist_ok=True)
    with open(os.path.join(OUT, "data", "game.json"), "w", encoding="utf-8") as f:
        json.dump(game, f, ensure_ascii=False, separators=(",", ":"))


def build_images():
    out_dir = os.path.join(OUT, "img")
    os.makedirs(out_dir, exist_ok=True)
    jobs = []
    for sub in ("Infantry", "Armor", "Ships", "Artillery"):
        folder = os.path.join(RES, "Units", sub)
        if not os.path.isdir(folder) and sub == "Artillery":
            folder = ART_FALLBACK
        if not os.path.isdir(folder):
            continue
        for name in sorted(os.listdir(folder)):
            if name.endswith(".png"):
                jobs.append((os.path.join(folder, name), "unit_" + name[:-4], 256))
    icons = os.path.join(RES, "UI", "Icons")
    for name in sorted(os.listdir(icons)):
        if name.endswith(".png"):
            jobs.append((os.path.join(icons, name), name[:-4], 96))
    ports = os.path.join(RES, "Ports")
    for name in sorted(os.listdir(ports)):
        if name.endswith(".png"):
            jobs.append((os.path.join(ports, name), name[:-4], 160))
    for src, name, size in jobs:
        im = Image.open(src).convert("RGBA")
        bbox = im.getchannel("A").getbbox()
        if bbox:
            im = im.crop(bbox)
        im.thumbnail((size, size), Image.LANCZOS)
        im.save(os.path.join(out_dir, name + ".webp"), "WEBP", quality=88, method=6)


if __name__ == "__main__":
    build_json()
    build_images()
    print("done", file=sys.stderr)
