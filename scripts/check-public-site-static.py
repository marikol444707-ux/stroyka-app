#!/usr/bin/env python3
import json
import hashlib
import re
import sys
from html import unescape
from html.parser import HTMLParser
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
BUILD = ROOT / "build"
PUBLIC_SITE_CONTENT = ROOT / "src" / "features" / "public-site" / "publicSiteContent.jsx"
PUBLIC_SITE_PAGE = ROOT / "src" / "components" / "PublicSitePage.jsx"
HERO_IMAGE = "/site-assets/projects/h2-01/facade.webp"

REQUIRED_PAGES = [
    "index.html",
    "features.html",
    "project-catalog.html",
    "project-catalog.json",
    "contacts.html",
    "privacy.html",
    "soglasie.html",
    "soglasie-erp.html",
    "terms.html",
    "our-objects.html",
    "our-objects/avtomoyka-kafe.html",
    "our-objects.css",
    "our-objects.js",
    "llms.txt",
    "robots.txt",
    "sitemap.xml",
    "manifest.json",
    "yandex_bf1e930f40c739ae.html",
    "yandex-metrika.js",
]

PUBLIC_URLS = [
    "https://stroyka26.pro/",
    "https://stroyka26.pro/features.html",
    "https://stroyka26.pro/project-catalog.html",
    "https://stroyka26.pro/project-catalog.json",
    "https://stroyka26.pro/contacts.html",
    "https://stroyka26.pro/privacy.html",
    "https://stroyka26.pro/soglasie.html",
    "https://stroyka26.pro/soglasie-erp.html",
    "https://stroyka26.pro/terms.html",
    "https://stroyka26.pro/our-objects.html",
    "https://stroyka26.pro/our-objects/avtomoyka-kafe.html",
]

EXPECTED_PROJECT_STATUS = "Проект-идея / пример для расчета"


class PublicSiteParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.images = []
        self.catalog_cards = 0
        self.catalog_items = 0
        self.links = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "img" and attrs.get("src"):
            self.images.append(attrs["src"])
        if tag == "article" and "catalog-card" in attrs.get("class", ""):
            self.catalog_cards += 1
        if tag == "li":
            self.catalog_items += 1
        if tag == "a" and attrs.get("href"):
            self.links.append(attrs["href"])


def fail(message):
    print(f"FAIL {message}", file=sys.stderr)
    sys.exit(1)


def read(path):
    if not path.exists():
        fail(f"missing file: {path.relative_to(ROOT)}")
    data = path.read_text(encoding="utf-8")
    if not data.strip():
        fail(f"empty file: {path.relative_to(ROOT)}")
    return data


def quoted_strings(value):
    return re.findall(r"'([^']+)'", value or "")


def read_public_site_content():
    return read(PUBLIC_SITE_CONTENT)


def parse_ready_project_details(source):
    cards_match = re.search(
        r"(?:export\s+)?const readyProjectCardsByDirection = \{(?P<body>.*?)\n\};\n\n(?:export\s+)?const makeProjectMedia",
        source,
        re.S,
    )
    if not cards_match:
        fail("cannot find readyProjectCardsByDirection in publicSiteContent.jsx")

    rows = re.findall(
        r"code:\s*'([^']+)'\s*,\s*title:\s*'([^']+)'\s*,\s*area:\s*'([^']+)'\s*,\s*floors:\s*'([^']+)'\s*,\s*layout:\s*'([^']+)'\s*,\s*visuals:\s*'([^']+)'",
        cards_match.group("body"),
        re.S,
    )
    projects = {
        code: {
            "code": code,
            "title": title,
            "area": area,
            "floors": floors,
            "layout": layout,
            "visuals": visuals,
            "url": f"https://stroyka26.pro/?project={code}#projects",
        }
        for code, title, area, floors, layout, visuals in rows
    }
    if len(projects) != 43:
        fail(f"React project catalog should expose 43 projects, got {len(projects)}")
    return projects


def check_public_files():
    for name in REQUIRED_PAGES:
        read(PUBLIC / name)

    manifest = json.loads(read(PUBLIC / "manifest.json"))
    if "строительство" not in json.dumps(manifest, ensure_ascii=False).lower():
        fail("manifest description does not mention public construction positioning")


def check_sitemap_robots_llms():
    sitemap = read(PUBLIC / "sitemap.xml")
    robots = read(PUBLIC / "robots.txt")
    llms = read(PUBLIC / "llms.txt")

    for url in PUBLIC_URLS:
        if url not in sitemap:
            fail(f"sitemap missing {url}")

    for page in ["features.html", "project-catalog.html", "project-catalog.json", "contacts.html", "privacy.html", "soglasie.html", "soglasie-erp.html", "terms.html", "our-objects.html", "our-objects/avtomoyka-kafe.html"]:
        if f"Allow: /{page}" not in robots:
            fail(f"robots missing Allow for /{page}")
        if page not in llms:
            fail(f"llms.txt missing {page}")

    if "43 стартовыми карточками" not in llms and "43 стартовых карточек" not in llms:
        fail("llms.txt missing project catalog scale")


def check_catalog_assets():
    catalog = read(PUBLIC / "project-catalog.html")
    parser = PublicSiteParser()
    parser.feed(catalog)

    if parser.catalog_cards != 15:
        fail(f"project catalog should have 15 direction cards, got {parser.catalog_cards}")
    if parser.catalog_items != 43:
        fail(f"project catalog should have 43 project items, got {parser.catalog_items}")
    if len(parser.images) < 30:
        fail(f"project catalog should expose facade and plan previews, got {len(parser.images)} images")
    catalog_lower = catalog.lower()
    if "проектные примеры" not in catalog_lower or "не договоры" not in catalog_lower:
        fail("project catalog should explain that cards are project examples, not documents")

    for src in parser.images:
        if src.startswith("http"):
            continue
        asset = PUBLIC / src.lstrip("/")
        if not asset.exists():
            fail(f"catalog image missing: {src}")

    if "/#request" not in parser.links:
        fail("project catalog missing request CTA")


def check_catalog_matches_react_source():
    source = read_public_site_content()
    catalog = read(PUBLIC / "project-catalog.html")

    react_projects = parse_ready_project_details(source)

    html_project_matches = re.findall(
        r'<li>\s*<a href="/\?project=([A-Z0-9-]+)#projects">\s*<span>\s*<b>\1</b>\s*([^<]+)</span>\s*<small>([^<]+)</small>\s*<em>([^<]+)</em>\s*<strong>([^<]+)</strong>\s*</a>\s*</li>',
        catalog,
        re.S,
    )
    html_projects = {
        code: {
            "code": code,
            "title": unescape(title).strip(),
            "area": unescape(area_floor).split(" · ", 1)[0].strip(),
            "floors": unescape(area_floor).split(" · ", 1)[1].strip() if " · " in area_floor else "",
            "layout": unescape(layout).strip(),
            "visuals": unescape(visuals).strip(),
            "url": f"https://stroyka26.pro/?project={code}#projects",
        }
        for code, title, area_floor, layout, visuals in html_project_matches
    }
    if react_projects != html_projects:
        missing = sorted(set(react_projects) - set(html_projects))
        extra = sorted(set(html_projects) - set(react_projects))
        fail(f"static catalog differs from React catalog; missing={missing[:5]} extra={extra[:5]}")

    for code, project in sorted(react_projects.items()):
        if f'href="/?project={code}#projects"' not in catalog:
            fail(f"project catalog missing deep link for {code}")
        if html_projects.get(code) != project:
            fail(f"project catalog details differ for {code}")

    directions_match = re.search(
        r"(?:export\s+)?const referenceDirections = \[(?P<body>.*?)\n\];\n\n(?:export\s+)?const readyProjectCardsByDirection",
        source,
        re.S,
    )
    if not directions_match:
        fail("cannot find referenceDirections in publicSiteContent.jsx")

    react_directions = [
        title
        for title in re.findall(r"title:\s*'([^']+)'", directions_match.group("body"))
    ]
    html_directions = [
        unescape(title).strip()
        for title in re.findall(
            r'<article class="card catalog-card">.*?<h2>(.*?)</h2>',
            catalog,
            re.S,
        )
    ]
    if react_directions != html_directions:
        fail("static catalog direction order differs from React referenceDirections")


def check_catalog_json_matches_react_source():
    source = read_public_site_content()
    catalog = read(PUBLIC / "project-catalog.html")
    catalog_json = json.loads(read(PUBLIC / "project-catalog.json"))

    if catalog_json.get("directionCount") != 15 or len(catalog_json.get("directions", [])) != 15:
        fail("project-catalog.json should expose 15 directions")
    if catalog_json.get("projectCount") != 43:
        fail("project-catalog.json should expose 43 projects")

    react_projects = parse_ready_project_details(source)
    json_projects = {
        project.get("code"): {
            "code": project.get("code", ""),
            "title": project.get("title", ""),
            "area": project.get("area", ""),
            "floors": project.get("floors", ""),
            "layout": project.get("layout", ""),
            "visuals": project.get("visuals", ""),
            "url": project.get("url", ""),
        }
        for direction in catalog_json.get("directions", [])
        for project in direction.get("projects", [])
    }
    if react_projects != json_projects:
        missing = sorted(set(react_projects) - set(json_projects))
        extra = sorted(set(json_projects) - set(react_projects))
        fail(f"project-catalog.json differs from React catalog; missing={missing[:5]} extra={extra[:5]}")

    for direction in catalog_json.get("directions", []):
        if len(direction.get("projects", [])) not in (2, 3):
            fail(f"project-catalog.json direction should have 2 or 3 projects: {direction.get('title')}")
        if len(direction.get("previewImages", [])) < 2:
            fail(f"project-catalog.json direction should expose preview images: {direction.get('title')}")
        for image in direction.get("previewImages", []):
            src = image.get("src", "")
            if not src:
                fail(f"project-catalog.json preview image missing src: {direction.get('title')}")
            asset = PUBLIC / src.lstrip("/")
            if not asset.exists():
                fail(f"project-catalog.json preview image missing: {src}")
        for project in direction.get("projects", []):
            code = project.get("code", "")
            if project.get("status") != EXPECTED_PROJECT_STATUS:
                fail(f"project-catalog.json project status mismatch for {code}")
            expected_url = f"https://stroyka26.pro/?project={code}#projects"
            if project.get("url") != expected_url:
                fail(f"project-catalog.json project url mismatch for {code}")
            media = project.get("media", [])
            if len(media) < 2:
                fail(f"project-catalog.json project should expose media: {code}")
            if not any(item.get("role") == "render" for item in media):
                fail(f"project-catalog.json project missing render media: {code}")
            if code != "B2-02" and not any(item.get("role") == "plan" for item in media):
                fail(f"project-catalog.json project missing plan media: {code}")
            for item in media:
                src = item.get("src", "")
                if not src:
                    fail(f"project-catalog.json media missing src: {code}")
                asset = PUBLIC / src.lstrip("/")
                if not asset.exists():
                    fail(f"project-catalog.json media missing: {src}")

    jsonld_blocks = re.findall(r'<script type="application/ld\+json">\s*(.*?)\s*</script>', catalog, re.S)
    item_list = None
    for block in jsonld_blocks:
        payload = json.loads(block)
        if payload.get("@type") == "ItemList":
            item_list = payload
            break
    if not item_list:
        fail("project-catalog.html missing ItemList JSON-LD")
    if item_list.get("numberOfItems") != 43:
        fail("project-catalog.html ItemList should expose 43 projects")
    item_list_description = item_list.get("description", "").lower()
    if "проектными примерами" not in item_list_description or "не опубликованными документами" not in item_list_description:
        fail("project-catalog.html ItemList should describe cards as examples, not published documents")

    json_urls = {
        project.get("url")
        for direction in catalog_json.get("directions", [])
        for project in direction.get("projects", [])
    }
    jsonld_urls = {item.get("url") for item in item_list.get("itemListElement", [])}
    if json_urls != jsonld_urls:
        fail("project-catalog.html ItemList URLs differ from project-catalog.json")

    jsonld_descriptions = {
        item.get("url"): item.get("description", "")
        for item in item_list.get("itemListElement", [])
    }
    jsonld_images = {
        item.get("url"): item.get("image", [])
        for item in item_list.get("itemListElement", [])
    }
    jsonld_properties = {
        item.get("url"): {
            prop.get("name"): prop.get("value")
            for prop in item.get("additionalProperty", [])
        }
        for item in item_list.get("itemListElement", [])
    }
    for project in json_projects.values():
        description = jsonld_descriptions.get(project["url"], "")
        if EXPECTED_PROJECT_STATUS not in description:
            fail(f"project-catalog.html ItemList missing status in description for {project['code']}")
        if jsonld_properties.get(project["url"], {}).get("Статус") != EXPECTED_PROJECT_STATUS:
            fail(f"project-catalog.html ItemList status property differs for {project['code']}")
        for field in ["area", "floors", "layout", "visuals"]:
            if project[field] not in description:
                fail(f"project-catalog.html ItemList missing {field} for {project['code']}")

    for direction in catalog_json.get("directions", []):
        for project in direction.get("projects", []):
            expected_images = [
                f"https://stroyka26.pro{item.get('src')}"
                for item in project.get("media", [])
            ]
            if jsonld_images.get(project.get("url")) != expected_images:
                fail(f"project-catalog.html ItemList images differ for {project.get('code')}")


def check_react_project_media_assets():
    source = read_public_site_content()

    cards_match = re.search(
        r"(?:export\s+)?const readyProjectCardsByDirection = \{(?P<body>.*?)\n\};\n\n(?:export\s+)?const makeProjectMedia",
        source,
        re.S,
    )
    if not cards_match:
        fail("cannot find readyProjectCardsByDirection in publicSiteContent.jsx")

    project_codes = set(re.findall(r"code:\s*'([^']+)'", cards_match.group("body")))
    expected_slugs = {code.lower() for code in project_codes}
    media_by_slug = {slug: set() for slug in expected_slugs}

    for src in re.findall(r"src:\s*'(/site-assets/projects/[^']+)'", cards_match.group("body")):
        parts = Path(src).parts
        if len(parts) < 4:
            fail(f"unexpected project media path: {src}")
        slug = parts[-2]
        media_by_slug.setdefault(slug, set()).add(src)

    media_map_match = re.search(
        r"(?:export\s+)?const readyProjectMediaByCode = \{(?P<body>.*?)\n\};\n\n(?:export\s+)?const getReferenceProjectCards",
        source,
        re.S,
    )
    if not media_map_match:
        fail("cannot find readyProjectMediaByCode in publicSiteContent.jsx")

    default_files = ["facade.webp", "side.webp", "plan.png"]
    for match in re.finditer(
        r"makeProjectMediaMap\(\s*\[(?P<codes>.*?)\]\s*,\s*\[(?P<labels>.*?)\]\s*(?:,\s*\[(?P<files>.*?)\])?\s*,?\s*\)",
        media_map_match.group("body"),
        re.S,
    ):
        files = quoted_strings(match.group("files")) if match.group("files") else default_files
        for code in quoted_strings(match.group("codes")):
            slug = code.lower()
            for file_name in files:
                media_by_slug.setdefault(slug, set()).add(f"/site-assets/projects/{slug}/{file_name}")

    if set(media_by_slug) != expected_slugs:
        fail("project media slugs differ from React project codes")

    assets_root = PUBLIC / "site-assets" / "projects"
    asset_dirs = {path.name for path in assets_root.iterdir() if path.is_dir()}
    if not expected_slugs.issubset(asset_dirs):
        missing = sorted(expected_slugs - asset_dirs)
        extra = sorted(asset_dirs - expected_slugs)
        fail(f"project asset directories differ from React project codes; missing={missing[:5]} extra={extra[:5]}")

    plan_manifest = json.loads(read(ROOT / "src/features/public-site/projectPlanPresentation.json"))
    allowed_svg = {PUBLIC / entry[key].lstrip("/") for entry in plan_manifest.values() for key in ("diagram", "sheet")}
    for asset in allowed_svg:
        body = read(asset)
        if re.search(r"<script|<foreignObject|\bon\w+\s*=|(?:href|src)\s*=", body, re.I):
            fail(f"unexpected active content in plan SVG: {asset.relative_to(ROOT)}")
    leftover_svg = sorted(set(assets_root.rglob("*.svg")) - allowed_svg)
    if leftover_svg:
        sample = leftover_svg[0].relative_to(ROOT)
        fail(f"project media should use PNG assets, found leftover SVG: {sample}")

    facade_hashes = {}
    for slug, sources in sorted(media_by_slug.items()):
        facade = assets_root / slug / 'facade.webp'
        digest = hashlib.sha256(facade.read_bytes()).hexdigest()
        if digest in facade_hashes:
            fail(f"duplicate published facade: {slug} and {facade_hashes[digest]}")
        facade_hashes[digest] = slug
        if len(sources) < 2:
            fail(f"project {slug} should have at least 2 media files, got {len(sources)}")
        if slug != "b2-02" and not any(Path(src).name.startswith("plan") for src in sources):
            fail(f"project {slug} missing plan media")
        for src in sorted(sources):
            asset = PUBLIC / src.lstrip("/")
            if not asset.exists():
                fail(f"project media missing: {src}")
            if asset.stat().st_size < 100:
                fail(f"project media looks empty: {src}")


OUR_OBJECT_CAPTIONS = {
    "commerc_01": "Коммерческое здание из газоблока, мощение плиткой",
    "commerc_06": "Коммерческое здание из газоблока, мощение плиткой",
    "commerc_07": "Коммерческое здание из газоблока, мощение плиткой",
    "commerc_fasad_18": "Готовый фасад коммерческого здания",
    "dom_19": "Одноэтажный дом: облицовочный кирпич, колонны, металлочерепица",
    "kladka_21": "Кладка газоблока в монолитном каркасе",
    "monolit_23": "Монолитный ж/б каркас, перекрытие",
    "monolit_25": "Двухэтажный монолитный каркас, гидроизоляция цоколя",
    "monolit_opalubka_29": "Колонны в опалубке",
    "metallokarkas_09": "Металлокаркас здания",
    "metallokarkas_17": "Металлокаркас здания",
    "fundament_gidroizol_32": "Блочный цоколь с обмазочной гидроизоляцией",
    "fundament_zalivka_35": "Заливка фундамента",
    "fundament_armatura_39": "Армирование фундаментной плиты с коммуникациями",
}


def webp_size(path):
    data = path.read_bytes()
    if data[:4] != b"RIFF" or data[8:12] != b"WEBP":
        fail(f"not a webp file: {path.relative_to(ROOT)}")
    chunk = data[12:16]
    if chunk == b"VP8 ":
        start = 20
        if data[start + 3:start + 6] != b"\x9d\x01\x2a":
            fail(f"unreadable webp frame: {path.relative_to(ROOT)}")
        width = int.from_bytes(data[start + 6:start + 8], "little") & 0x3FFF
        height = int.from_bytes(data[start + 8:start + 10], "little") & 0x3FFF
        return width, height
    if chunk == b"VP8X":
        width = 1 + int.from_bytes(data[24:27], "little")
        height = 1 + int.from_bytes(data[27:30], "little")
        return width, height
    fail(f"unsupported webp chunk {chunk!r}: {path.relative_to(ROOT)}")


CASE_CAPTIONS = [
    "Готовый фасад автомоечного комплекса с кафе",
    "Фундамент и плита автомоечного комплекса",
    "Металлокаркас автомоечного комплекса",
    "Коробка автомоечного комплекса",
    "Тёплый пол в автомоечном комплексе",
    "Витражное остекление автомоечного комплекса",
    "Кассетный фасад автомоечного комплекса",
    "Готовый автомоечный комплекс с кафе, общий вид",
]

CASE_STAGES = [
    "Фундамент и плита",
    "Металлокаркас",
    "Коробка",
    "Тёплый пол",
    "Витражное остекление",
    "Кассетный фасад",
]


def check_avtomoyka_case():
    listing = read(PUBLIC / "our-objects.html")
    page = read(PUBLIC / "our-objects" / "avtomoyka-kafe.html")
    case_url = "https://stroyka26.pro/our-objects/avtomoyka-kafe.html"
    title = "Автомоечный комплекс с кафе"
    description = "Построили под ключ: автомоечный комплекс с кафе на втором этаже, лифтом и протирочной зоной."

    if 'href="/our-objects/avtomoyka-kafe.html"' not in listing or "Смотреть кейс" not in listing or "8 фото" not in listing:
        fail("our-objects listing missing the case card link")
    if title not in listing or "Построили под ключ" not in listing:
        fail("our-objects listing missing the case heading")
    if "/site-assets/our-objects/avtomoyka-kafe_01.webp" not in listing:
        fail("case cover must be the first photo")
    if f"<h1>{title}</h1>" not in page or description not in page:
        fail("case page missing title or description")
    if "← Наши объекты" not in page or 'href="/our-objects.html"' not in page:
        fail("case page missing the back link")
    if 'id="object-lightbox"' not in page or 'src="/our-objects.js"' not in page:
        fail("case page missing the shared lightbox")
    if page.count('class="object-card"') != len(CASE_CAPTIONS):
        fail("case lightbox should include the eight case photos")

    gallery = re.search(r'<ul class="object-grid">(.*?)</ul>', page, re.S)
    if not gallery or gallery.group(1).count("<li>") != len(CASE_CAPTIONS):
        fail("case gallery should list 8 photos")

    for stage in CASE_STAGES:
        if f"<li>{stage}</li>" not in listing or f"<li>{stage}</li>" not in page:
            fail(f"case stage missing: {stage}")

    for index, caption in enumerate(CASE_CAPTIONS, start=1):
        slug = f"avtomoyka-kafe_{index:02d}"
        full = PUBLIC / "site-assets" / "our-objects" / f"{slug}.webp"
        thumb = PUBLIC / "site-assets" / "our-objects" / "thumbs" / f"{slug}.webp"
        if not full.exists() or not thumb.exists():
            fail(f"case image missing: {slug}")
        if f'data-caption="{caption}"' not in page or f'alt="{caption}"' not in page:
            fail(f"case caption missing: {slug}")
        if f"/site-assets/our-objects/thumbs/{slug}.webp" not in page:
            fail(f"case thumb not referenced: {slug}")
        if f"/site-assets/our-objects/{slug}.webp" not in page:
            fail(f"case full image not referenced: {slug}")
        if webp_size(full) != (1600, 1200) or webp_size(thumb) != (600, 450):
            fail(f"case image size mismatch: {slug}")

    sensitive = re.compile(r"м²|₽|руб\.|заказчик|площад|стоимост|(?:19|20)\d{2}")
    feature = re.search(r'<article class="case-feature".*?</article>', listing, re.S)
    if not feature or sensitive.search(feature.group(0)) or sensitive.search(page):
        fail("case copy must stay free of place, client, date, area and amount")

    sitemap = read(PUBLIC / "sitemap.xml")
    block = re.search(
        r"<url>\s*<loc>" + re.escape(case_url) + r"</loc>.*?</url>",
        sitemap,
        re.S,
    )
    if not block or "lastmod" in block.group(0):
        fail("case sitemap entry must exist without a date")


def check_our_objects():
    page = read(PUBLIC / "our-objects.html")
    if "Наши объекты" not in page:
        fail("our-objects.html missing gallery heading")
    if 'id="object-lightbox"' not in page or "ArrowLeft" not in read(PUBLIC / "our-objects.js"):
        fail("our-objects gallery missing keyboard lightbox")
    if 'loading="lazy"' not in page:
        fail("our-objects gallery images should lazy-load")
    gallery = re.search(r'<ul class="object-grid">(.*?)</ul>', page, re.S)
    if not gallery or gallery.group(1).count("<li>") != len(OUR_OBJECT_CAPTIONS):
        fail(f"our-objects gallery should list {len(OUR_OBJECT_CAPTIONS)} photos")
    if page.count('class="object-card"') != len(OUR_OBJECT_CAPTIONS):
        fail("our-objects lightbox should stay on the current photo grid")

    total = 0
    for slug, caption in OUR_OBJECT_CAPTIONS.items():
        full = PUBLIC / "site-assets" / "our-objects" / f"{slug}.webp"
        thumb = PUBLIC / "site-assets" / "our-objects" / "thumbs" / f"{slug}.webp"
        if not full.exists() or not thumb.exists():
            fail(f"our-objects image missing: {slug}")
        if f'data-caption="{caption}"' not in page:
            fail(f"our-objects caption missing for {slug}")
        if f'alt="{caption}"' not in page:
            fail(f"our-objects alt text missing for {slug}")
        if f"/site-assets/our-objects/thumbs/{slug}.webp" not in page:
            fail(f"our-objects thumb not referenced: {slug}")
        if f"/site-assets/our-objects/{slug}.webp" not in page:
            fail(f"our-objects full image not referenced: {slug}")
        full_width, _full_height = webp_size(full)
        thumb_width, _thumb_height = webp_size(thumb)
        if full_width > 1600:
            fail(f"our-objects full image wider than 1600: {slug}")
        if thumb_width > 600:
            fail(f"our-objects thumb wider than 600: {slug}")
        total += full.stat().st_size + thumb.stat().st_size

    if total > 8 * 1024 * 1024:
        fail(f"our-objects images are too heavy: {total} bytes")

    site = read(PUBLIC_SITE_PAGE)
    if 'href="/our-objects.html"' not in site or "Наши объекты" not in site:
        fail("public site navigation should link to our-objects.html")
    index = read(PUBLIC / "index.html")
    if 'href="/our-objects.html"' not in index:
        fail("index noscript should link to our-objects.html")
    check_avtomoyka_case()


def check_index_jsonld():
    index = read(PUBLIC / "index.html")
    page = read(PUBLIC_SITE_PAGE)
    hero = read(ROOT / "src/features/public-site/PublicSiteHero.jsx")

    if f'href="%PUBLIC_URL%{HERO_IMAGE}"' not in index:
        fail("index.html missing local hero preload")
    if HERO_IMAGE not in hero or 'fetchPriority="high"' not in hero:
        fail("public site hero should use the local project image")
    if not re.search(
        r'className="public-mobile-actions".*?scrollTo\(\'request\'\).*?Заявка',
        page,
        re.S,
    ):
        fail("public site missing mobile conversion actions")
    if "дальше привяжем эту форму к CRM" in page:
        fail("public request copy still describes CRM as a future integration")

    blocks = re.findall(r'<script type="application/ld\+json">\s*(.*?)\s*</script>', index, re.S)
    if not blocks:
        fail("index.html missing JSON-LD")

    graph_types = []
    for block in blocks:
        payload = json.loads(block)
        graph_types.extend(item.get("@type") for item in payload.get("@graph", []))

    for expected in ["Organization", "WebSite", "LocalBusiness", "Service", "ItemList", "FAQPage"]:
        if expected not in graph_types:
            fail(f"JSON-LD missing {expected}")

    if "Каталог проектов" not in index:
        fail("index noscript/footer should link to project catalog")


def check_brand_lockup():
    light = "/site-assets/brand/logo-c2.svg"
    icon = "/site-assets/brand/logo-c2-icon.svg"
    for name in [
        "features.html",
        "contacts.html",
        "privacy.html",
        "soglasie.html",
        "soglasie-erp.html",
        "terms.html",
        "project-catalog.html",
        "our-objects.html",
        "our-objects/avtomoyka-kafe.html",
    ]:
        page = read(PUBLIC / name)
        if light not in page or icon not in page or 'class="brand"' not in page:
            fail(f"static header missing the СтройКа logo: {name}")
        if "Строй<strong>Ка</strong>" in page:
            fail(f"static header still uses the text wordmark: {name}")
    for asset in ("logo-c2.svg", "logo-c2-dark.svg", "logo-c2-icon.svg"):
        if not (PUBLIC / "site-assets" / "brand" / asset).is_file():
            fail(f"missing brand asset: {asset}")
    hero = read(ROOT / "src/features/public-site/PublicSiteHero.jsx")
    if light not in hero or icon not in hero:
        fail("public site header missing the СтройКа logo")
    css = read(PUBLIC / "static-site.css")
    if ".brand-lockup" not in css or ".brand-mark" not in css:
        fail("static header CSS missing the logo sizes")


def check_build_copy_if_present():
    if not BUILD.exists():
        return
    for name in ["project-catalog.html", "project-catalog.json", "features.html", "contacts.html", "privacy.html", "soglasie.html", "soglasie-erp.html", "terms.html", "our-objects.html", "our-objects/avtomoyka-kafe.html"]:
        if not (BUILD / name).exists():
            fail(f"build missing copied public page: {name}")


def main():
    check_public_files()
    check_brand_lockup()
    check_sitemap_robots_llms()
    check_catalog_assets()
    check_catalog_matches_react_source()
    check_catalog_json_matches_react_source()
    check_react_project_media_assets()
    check_our_objects()
    check_index_jsonld()
    check_build_copy_if_present()
    print("Public static site check OK")


if __name__ == "__main__":
    main()
