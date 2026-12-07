#!/usr/bin/env python3
"""Point stroyka26.pro at one https name without replacing the live site.

The server's nginx file is not in git. This plans a small edit: port 80 and
www.stroyka26.pro answer 301 to https://stroyka26.pro, while the existing https
site (certificate, proxy, static files, health, Yandex check) stays in place.
The ACME path on port 80 is not redirected, so certificate renewal still works.

Nothing is written when the file is ambiguous. A written file is kept only
after ``nginx -t``, a reload, and a local request check. Any failure puts the
previous file back.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import socket
import ssl
import subprocess
import sys
from pathlib import Path


APEX = "stroyka26.pro"
WWW = "www.stroyka26.pro"
RELEVANT = (APEX, WWW)
CANONICAL_TARGET = "https://stroyka26.pro$request_uri"
YANDEX_FILE = "yandex_bf1e930f40c739ae.html"
ACME_PREFIX = "/.well-known/acme-challenge/"
SECRET_LINE = re.compile(
    r"(?i)(^|[^a-z0-9])(password|passwd|secret|authorization|api_key|access_key|private_key|bearer)([^a-z0-9]|$)"
)
RETURN_RE = re.compile(r"return\s+(\d+)\s+([^;]+);")
ACME_ROOT_RE = re.compile(r"/[A-Za-z0-9._/-]+")


class Plan:
    def __init__(self, original, updated, actions, notes, blocked):
        self.original = original
        self.updated = updated
        self.actions = list(actions)
        self.notes = list(notes)
        self.blocked = blocked

    @property
    def changed(self):
        return self.updated != self.original


class Item:
    def __init__(self, kind, raw, start, end):
        self.kind = kind
        self.raw = raw
        self.start = start
        self.end = end


class Server:
    def __init__(self, start, end, raw, items):
        self.start = start
        self.end = end
        self.raw = raw
        self.items = items
        self.names = []
        commented = _strip_comments(raw)
        self.has_proxy = "proxy_pass" in commented
        for item in items:
            if item.kind == "directive" and _directive_name(item.raw) == "server_name":
                self.names.extend(_server_names(item.raw))


def _strip_comments(text):
    out = []
    i = 0
    n = len(text)
    quote = ""
    while i < n:
        ch = text[i]
        if quote:
            out.append(ch)
            if quote == '"' and ch == "\\":
                if i + 1 < n:
                    out.append(text[i + 1])
                i += 2
                continue
            if ch == quote:
                quote = ""
            i += 1
            continue
        if ch in ('"', "'"):
            quote = ch
            out.append(ch)
            i += 1
            continue
        if ch == "#":
            nl = text.find("\n", i)
            if nl < 0:
                break
            out.append("\n")
            i = nl + 1
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def _matching_brace(text, open_index):
    depth = 0
    i = open_index
    n = len(text)
    quote = ""
    while i < n:
        ch = text[i]
        if quote:
            if quote == '"' and ch == "\\":
                i += 2
                continue
            if ch == quote:
                quote = ""
            i += 1
            continue
        if ch in ('"', "'"):
            quote = ch
            i += 1
            continue
        if ch == "#":
            nl = text.find("\n", i)
            i = n if nl < 0 else nl + 1
            continue
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return i + 1
        i += 1
    raise ValueError("в конфиге nginx не закрыта скобка")


def _server_spans(text):
    spans = []
    i = 0
    n = len(text)
    depth = 0
    quote = ""
    while i < n:
        ch = text[i]
        if quote:
            if quote == '"' and ch == "\\":
                i += 2
                continue
            if ch == quote:
                quote = ""
            i += 1
            continue
        if ch in ('"', "'"):
            quote = ch
            i += 1
            continue
        if ch == "#":
            nl = text.find("\n", i)
            i = n if nl < 0 else nl + 1
            continue
        if ch == "{":
            depth += 1
            i += 1
            continue
        if ch == "}":
            depth = max(0, depth - 1)
            i += 1
            continue
        if (ch.isalpha() or ch == "_") and depth in (0, 1):
            j = i + 1
            while j < n and (text[j].isalnum() or text[j] == "_"):
                j += 1
            if text[i:j] == "server":
                k = j
                while k < n and text[k] in " \t\r\n":
                    k += 1
                if k < n and text[k] == "{":
                    end = _matching_brace(text, k)
                    spans.append((i, end))
                    i = end
                    continue
            i = j
            continue
        i += 1
    return spans


def _split_top(text, begin, end):
    items = []
    i = begin
    while i < end:
        ch = text[i]
        if ch in " \t\r\n":
            i += 1
            continue
        if ch == "#":
            nl = text.find("\n", i)
            i = end if nl < 0 or nl >= end else nl + 1
            continue
        stmt_start = i
        depth = 0
        quote = ""
        while i < end:
            ch = text[i]
            if quote:
                if quote == '"' and ch == "\\":
                    i += 2
                    continue
                if ch == quote:
                    quote = ""
                i += 1
                continue
            if ch in ('"', "'"):
                quote = ch
                i += 1
                continue
            if ch == "#":
                nl = text.find("\n", i)
                i = end if nl < 0 or nl >= end else nl + 1
                continue
            if ch == "{":
                depth += 1
                i += 1
                continue
            if ch == "}":
                if depth == 0:
                    raise ValueError("в server лишняя закрывающая скобка")
                depth -= 1
                i += 1
                if depth == 0:
                    items.append(Item("block", text[stmt_start:i], stmt_start, i))
                    break
                continue
            if ch == ";" and depth == 0:
                i += 1
                items.append(Item("directive", text[stmt_start:i], stmt_start, i))
                break
            i += 1
        else:
            if text[stmt_start:end].strip():
                raise ValueError("в server есть незавершённая директива")
            break
    return items


def parse_servers(text):
    servers = []
    for start, end in _server_spans(text):
        raw = text[start:end]
        open_rel = raw.find("{")
        if open_rel < 0 or not raw.endswith("}"):
            raise ValueError("блок server разобран не целиком")
        body_start = start + open_rel + 1
        body_end = end - 1
        items = _split_top(text, body_start, body_end)
        servers.append(Server(start, end, raw, items))
    return servers


def _directive_name(raw):
    stripped = raw.strip()
    if not stripped:
        return ""
    return stripped.split(None, 1)[0].lower().rstrip(";")


def _server_names(raw):
    body = raw.strip()
    if body.endswith(";"):
        body = body[:-1]
    parts = body.split()
    return parts[1:]


def listen_facts(raw):
    body = raw.strip()
    if body.endswith(";"):
        body = body[:-1]
    tokens = body.split()[1:]
    port = None
    ssl_on = False
    default = False
    ipv6 = False
    for token in tokens:
        low = token.lower()
        if low == "ssl":
            ssl_on = True
            continue
        if low == "default_server":
            default = True
            continue
        if low in ("http2", "reuseport", "deferred", "fastopen") or "=" in token:
            continue
        if token.startswith("["):
            ipv6 = True
            if "]:" in token:
                maybe = token.split("]:", 1)[1]
                if maybe.isdigit():
                    port = int(maybe)
            elif port is None:
                port = 80
            continue
        if token.isdigit():
            port = int(token)
            continue
        if ":" in token:
            maybe = token.rsplit(":", 1)[1]
            if maybe.isdigit():
                port = int(maybe)
    if port is None:
        port = 443 if ssl_on else 80
    if port == 443:
        ssl_on = True
    return {"port": port, "ssl": ssl_on, "default": default, "ipv6": ipv6}


def _listen_items(server):
    return [
        item for item in server.items
        if item.kind == "directive" and _directive_name(item.raw) == "listen"
    ]


def classify(server):
    facts = [listen_facts(item.raw) for item in _listen_items(server)]
    if not facts:
        facts = [{"port": 80, "ssl": False, "default": False, "ipv6": False}]
    http = any(item["port"] == 80 and not item["ssl"] for item in facts)
    https = any(item["ssl"] or item["port"] == 443 for item in facts)
    if http and https:
        return "mixed"
    if https:
        return "https"
    return "http"


def _returns(server):
    return RETURN_RE.findall(_strip_comments(server.raw))


def is_canonical_redirect(server):
    if server.has_proxy:
        return False
    found = _returns(server)
    if not found:
        return False
    return all(code == "301" and target.strip() == CANONICAL_TARGET for code, target in found)


def _acme_blocks(server):
    blocks = []
    for item in server.items:
        if item.kind != "block":
            continue
        head = item.raw.split("{", 1)[0].lower()
        if "acme-challenge" in head:
            blocks.append(item.raw.strip())
    return blocks


def _acme_includes(server):
    kept = []
    for item in server.items:
        if item.kind != "directive":
            continue
        if _directive_name(item.raw) != "include":
            continue
        low = item.raw.lower()
        if "acme" in low or "well-known" in low:
            kept.append(item.raw.strip())
    return kept


def _ssl_lines(server):
    lines = []
    for item in server.items:
        if item.kind != "directive":
            continue
        name = _directive_name(item.raw)
        raw = item.raw.strip()
        if name.startswith("ssl_") or name == "http2":
            lines.append(raw)
        elif name == "include":
            low = raw.lower()
            if any(part in low for part in ("letsencrypt", "ssl", "cert")):
                lines.append(raw)
    return lines


def _has_certificate(lines):
    names = {_directive_name(line) for line in lines}
    return "ssl_certificate" in names and "ssl_certificate_key" in names


def _https_listens(server):
    raws = []
    for item in _listen_items(server):
        fact = listen_facts(item.raw)
        if fact["ssl"] or fact["port"] == 443:
            raws.append(item.raw.strip())
    return raws


def _http_listens(server):
    raws = []
    for item in _listen_items(server):
        fact = listen_facts(item.raw)
        if fact["port"] == 80 and not fact["ssl"]:
            raws.append(item.raw.strip())
    return raws or ["listen 80;"]


def _strip_default(raw):
    return re.sub(r"\s+default_server\b", "", raw).strip()


def _ensure_semi(raw):
    raw = raw.strip()
    if not raw.endswith(";"):
        raw += ";"
    return raw


def _reindent(block, spaces=4):
    lines = block.strip("\n").split("\n")
    indents = [len(line) - len(line.lstrip(" ")) for line in lines if line.strip()]
    base = min(indents) if indents else 0
    prefix = " " * spaces
    rendered = []
    for line in lines:
        if line.strip():
            rendered.append(prefix + line[base:])
        else:
            rendered.append("")
    return "\n".join(rendered)


def clean_acme_root(value):
    text = (value or "").strip().strip('"').strip("'")
    if not ACME_ROOT_RE.fullmatch(text) or ".." in text.split("/"):
        return "/var/www/html"
    return text


def render_http_server(listens, names, acme_blocks, acme_includes, acme_root):
    parts = ["server {"]
    for listen in listens:
        parts.append("    " + _ensure_semi(listen))
    parts.append("    server_name " + " ".join(names) + ";")
    for include in acme_includes:
        parts.append("    " + _ensure_semi(include))
    for block in acme_blocks:
        parts.append(_reindent(block))
    if not acme_blocks:
        root = clean_acme_root(acme_root)
        parts.append("    location ^~ /.well-known/acme-challenge/ {")
        parts.append("        root " + root + ";")
        parts.append('        default_type "text/plain";')
        parts.append("    }")
    parts.append("    location / {")
    parts.append("        return 301 " + CANONICAL_TARGET + ";")
    parts.append("    }")
    parts.append("}")
    return "\n".join(parts)


def render_www_server(listens, ssl_lines):
    parts = ["server {"]
    for listen in listens:
        parts.append("    " + _ensure_semi(_strip_default(listen)))
    parts.append("    server_name " + WWW + ";")
    for line in ssl_lines:
        parts.append("    " + _ensure_semi(line))
    parts.append("    return 301 " + CANONICAL_TARGET + ";")
    parts.append("}")
    return "\n".join(parts)


def _signature(server):
    parts = []
    for item in server.items:
        if item.kind == "directive" and _directive_name(item.raw) == "server_name":
            continue
        collapsed = re.sub(r"\s+", " ", _strip_comments(item.raw)).strip()
        if collapsed:
            parts.append(collapsed)
    return tuple(parts)


def _relevant(names):
    return [name for name in names if name in RELEVANT]


def _blocked(original, notes):
    return Plan(original, original, [], notes, True)


def _apply_edits(text, edits):
    overlaps = [(start, end) for start, end, _new in edits if start != end]
    overlaps.sort()
    for previous, current in zip(overlaps, overlaps[1:]):
        if current[0] < previous[1]:
            raise ValueError("правки nginx пересекаются")
    for start, end, _new in edits:
        if start == end:
            for other_start, other_end in overlaps:
                if other_start < start < other_end:
                    raise ValueError("вставка попадает внутрь другой правки")
    updated = text
    for start, end, new in sorted(edits, key=lambda item: (item[0], item[1]), reverse=True):
        updated = updated[:start] + new + updated[end:]
    return updated


def _server_name_value(names):
    return "server_name " + " ".join(names) + ";"


def plan_text(original, acme_root="/var/www/html"):
    acme_root = clean_acme_root(acme_root)
    try:
        servers = parse_servers(original)
    except ValueError as exc:
        return _blocked(original, ["Конфиг nginx не разобран, файл не менялся: " + str(exc)])

    mixed = [server for server in servers if classify(server) == "mixed" and _relevant(server.names)]
    if mixed:
        return _blocked(original, ["Блок слушает и 80, и 443 сразу. Файл не менялся."])

    https_servers = [server for server in servers if classify(server) == "https"]
    http_servers = [server for server in servers if classify(server) == "http"]
    apex_servers = [server for server in https_servers if APEX in server.names]
    if len(apex_servers) != 1:
        if not apex_servers:
            return _blocked(original, ["Нет https-блока для stroyka26.pro. Файл не менялся."])
        return _blocked(original, ["Несколько https-блоков для stroyka26.pro. Файл не менялся."])
    apex = apex_servers[0]
    www_servers = [server for server in https_servers if WWW in server.names]
    if len(www_servers) > 1:
        return _blocked(original, ["Несколько https-блоков для www.stroyka26.pro. Файл не менялся."])

    for name in RELEVANT:
        holders = [server for server in http_servers if name in server.names]
        if len(holders) > 1:
            return _blocked(original, ["Имя " + name + " указано в нескольких блоках порта 80. Файл не менялся."])

    edits = []
    actions = []
    notes = []
    inserts = []

    foreign = []
    eligible = []
    for server in http_servers:
        relevant = set(server.names) & set(RELEVANT)
        if not relevant:
            continue
        if any(name not in RELEVANT for name in server.names):
            foreign.append(server)
        else:
            eligible.append(server)
    if foreign:
        stuck = sorted({name for server in foreign for name in server.names if name in RELEVANT})
        notes.append(
            "Порт 80 для " + ", ".join(stuck) + " делит блок с другими сайтами, этот блок не менялся."
        )
    stuck_names = {name for server in foreign for name in server.names if name in RELEVANT}
    wanted = [name for name in RELEVANT if name not in stuck_names]

    if len(eligible) > 1:
        for server in eligible:
            target = [name for name in RELEVANT if name in server.names]
            _queue_http(edits, actions, server, target, acme_root)
    elif len(eligible) == 1:
        _queue_http(edits, actions, eligible[0], wanted, acme_root)
    elif wanted:
        listens = ["listen 80;"]
        if any(listen_facts(item.raw)["ipv6"] for server in servers for item in _listen_items(server)):
            listens.append("listen [::]:80;")
        block = "# stroyka-canonical-http\n" + render_http_server(listens, wanted, [], [], acme_root)
        inserts.append(block)
        actions.append("Порт 80 перенаправляет " + " и ".join(wanted) + " на https://stroyka26.pro.")

    separate_www = www_servers[0] if www_servers and www_servers[0] is not apex else None
    if separate_www is not None:
        extra = [name for name in separate_www.names if name not in RELEVANT]
        if extra:
            notes.append("Отдельный https-блок www делит имена с другими сайтами, он не менялся.")
        elif is_canonical_redirect(separate_www) and set(separate_www.names) <= {WWW}:
            pass
        elif set(separate_www.names) <= {WWW}:
            listens = _https_listens(separate_www) or _https_listens(apex)
            ssl_lines = _ssl_lines(separate_www)
            if not _has_certificate(ssl_lines):
                ssl_lines = _ssl_lines(apex)
            if not listens or not _has_certificate(ssl_lines):
                notes.append("В блоке www нет сертификата. Редирект www на https не добавлен.")
            else:
                rendered = "# stroyka-canonical-www\n" + render_www_server(listens, ssl_lines)
                edits.append((separate_www.start, separate_www.end, rendered))
                actions.append("www.stroyka26.pro на https перенаправляется на https://stroyka26.pro.")
    elif WWW in apex.names or not www_servers:
        if is_canonical_redirect(apex):
            notes.append("Основной https-блок сам является редиректом. Его не меняю.")
        else:
            ssl_lines = _ssl_lines(apex)
            listens = _https_listens(apex)
            if not listens or not _has_certificate(ssl_lines):
                notes.append("В https-блоке не найден сертификат. Отдельный редирект www не добавлен.")
            else:
                if WWW in apex.names:
                    kept = [name for name in apex.names if name != WWW]
                    if not kept:
                        return _blocked(original, ["После снятия www у https-блока не осталось имени. Файл не менялся."])
                    directives = [
                        item for item in apex.items
                        if item.kind == "directive" and _directive_name(item.raw) == "server_name"
                    ]
                    if not directives:
                        return _blocked(original, ["У https-блока нет server_name. Файл не менялся."])
                    edits.append((directives[0].start, directives[0].end, _server_name_value(kept)))
                    for extra in directives[1:]:
                        extra_names = [name for name in _server_names(extra.raw) if name != WWW]
                        if extra_names:
                            edits.append((extra.start, extra.end, _server_name_value(extra_names)))
                        else:
                            edits.append((extra.start, extra.end, ""))
                if separate_www is None and not any(is_canonical_redirect(server) and set(server.names) == {WWW} for server in https_servers):
                    inserts.append("# stroyka-canonical-www\n" + render_www_server(listens, ssl_lines))
                    actions.append("www.stroyka26.pro на https перенаправляется на https://stroyka26.pro.")

    if inserts:
        edits.append((apex.end, apex.end, "\n\n" + "\n\n".join(inserts) + "\n"))

    if not edits:
        notes.append("Канонический адрес уже настроен.")
        return Plan(original, original, actions, notes, False)

    try:
        updated = _apply_edits(original, edits)
        updated_servers = parse_servers(updated)
    except ValueError as exc:
        return _blocked(original, ["Правка nginx получилась нечитаемой, файл не менялся: " + str(exc)])

    if not _result_is_safe(original, updated, apex, updated_servers):
        return _blocked(original, ["Проверка результата не прошла, файл не менялся."])
    return Plan(original, updated, actions, notes, False)


def _queue_http(edits, actions, server, names, acme_root):
    names = [name for name in RELEVANT if name in names]
    if not names:
        return
    current = [name for name in RELEVANT if name in server.names]
    if is_canonical_redirect(server) and current == names:
        return
    if is_canonical_redirect(server):
        directives = [
            item for item in server.items
            if item.kind == "directive" and _directive_name(item.raw) == "server_name"
        ]
        if len(directives) == 1:
            edits.append((directives[0].start, directives[0].end, _server_name_value(names)))
            actions.append("Порт 80 перенаправляет " + " и ".join(names) + " на https://stroyka26.pro.")
            return
    rendered = "# stroyka-canonical-http\n" + render_http_server(
        _http_listens(server),
        names,
        _acme_blocks(server),
        _acme_includes(server),
        acme_root,
    )
    edits.append((server.start, server.end, rendered))
    actions.append("Порт 80 перенаправляет " + " и ".join(names) + " на https://stroyka26.pro.")


def _result_is_safe(original, updated, apex, updated_servers):
    if YANDEX_FILE in original and YANDEX_FILE not in updated:
        return False
    if updated.count("default_server") > original.count("default_server"):
        return False
    updated_apex = [server for server in updated_servers if classify(server) == "https" and APEX in server.names]
    if len(updated_apex) != 1:
        return False
    if _signature(updated_apex[0]) != _signature(apex):
        return False
    for port in (80, 443):
        seen = {}
        defaults = {}
        for server in updated_servers:
            facts = [listen_facts(item.raw) for item in _listen_items(server)]
            if not facts:
                facts = [{"port": 80, "ssl": False, "default": False, "ipv6": False}]
            if not any(fact["port"] == port for fact in facts):
                continue
            for name in _relevant(server.names):
                seen[name] = seen.get(name, 0) + 1
            for fact in facts:
                if fact["default"] and fact["port"] == port:
                    key = (port, fact["ipv6"])
                    defaults[key] = defaults.get(key, 0) + 1
        if any(count > 1 for count in seen.values()):
            return False
        if any(count > 1 for count in defaults.values()):
            return False
    return True


def sanitize_config(text):
    lines = []
    hidden = False
    for line in text.splitlines():
        if "-----BEGIN " in line:
            hidden = True
            lines.append("# [секрет убран]")
            continue
        if hidden:
            if "-----END " in line:
                hidden = False
            continue
        if SECRET_LINE.search(line):
            indent = line[:len(line) - len(line.lstrip(" "))]
            name = line.strip().split(None, 1)[0] if line.strip() else "directive"
            lines.append(indent + name + " [скрыто];")
            continue
        lines.append(line)
    return "\n".join(lines)


def relevant_excerpt(text):
    try:
        servers = parse_servers(text)
    except ValueError:
        return sanitize_config(text)[:40000]
    chosen = []
    others = 0
    for server in servers:
        if APEX in server.raw or WWW in server.raw:
            chosen.append(server.raw)
        else:
            others += 1
    if not chosen:
        body = sanitize_config(text)[:40000]
    else:
        body = sanitize_config("\n\n".join(chosen))
    if others:
        body += "\n\n# Другие server-блоки не показываю: " + str(others)
    return body


def discover_acme_root():
    renewal = Path("/etc/letsencrypt/renewal")
    if renewal.is_dir():
        for conf in sorted(renewal.glob("*.conf")):
            try:
                text = conf.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            if APEX not in text and WWW not in text:
                continue
            match = re.search(r"(?m)^\s*webroot_path\s*=\s*(\S+)\s*$", text)
            if match:
                return clean_acme_root(match.group(1))
    for candidate in ("/var/www/certbot", "/var/www/html", "/var/www/stroyka-app/build"):
        if Path(candidate).is_dir():
            return candidate
    return "/var/www/html"


def discover_site_files(nginx_root):
    candidates = []
    for pattern in ("sites-enabled/*", "conf.d/*.conf", "nginx.conf"):
        candidates.extend(Path(nginx_root).glob(pattern))
    files = []
    seen = set()
    root = Path(nginx_root).resolve()
    for path in candidates:
        if not path.is_file():
            continue
        resolved = path.resolve()
        if resolved in seen:
            continue
        if root != resolved and root not in resolved.parents:
            continue
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        try:
            servers = parse_servers(text)
        except ValueError:
            if APEX in text or WWW in text:
                files.append(path)
                seen.add(resolved)
            continue
        if any(set(server.names) & set(RELEVANT) for server in servers):
            files.append(path)
            seen.add(resolved)
    return files


def location_is_canonical(location, request_uri="/"):
    return location == "https://" + APEX + request_uri


def _request(ip, port, host_header, path, https, sni):
    if https:
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
        raw = socket.create_connection((ip, port), 5)
        wrapped = context.wrap_socket(raw, server_hostname=sni)
        conn = http_client().HTTPSConnection(ip, port, timeout=5, context=context)
        conn.sock = wrapped
    else:
        conn = http_client().HTTPConnection(ip, port, timeout=5)
    try:
        conn.request("GET", path, headers={"Host": host_header, "User-Agent": "stroyka-canonical-check"})
        response = conn.getresponse()
        location = response.getheader("Location") or ""
        status = response.status
        body = response.read(400).decode("utf-8", errors="replace")
        return status, location, body
    finally:
        conn.close()


def http_client():
    import http.client
    return http.client


def tcp_open(ip, port):
    try:
        with socket.create_connection((ip, port), 3):
            return True
    except OSError:
        return False


def listen_targets():
    candidates = ["127.0.0.1"]
    try:
        infos = socket.getaddrinfo(APEX, 443, socket.AF_INET, socket.SOCK_STREAM)
    except socket.gaierror:
        infos = []
    for info in infos:
        ip = info[4][0]
        if ip not in candidates:
            candidates.append(ip)
    for ip in candidates:
        if tcp_open(ip, 80) or tcp_open(ip, 443):
            return ip
    return ""


class SystemNginx:
    def __init__(self, nginx_bin="nginx"):
        self.nginx_bin = nginx_bin

    def dump(self):
        completed = subprocess.run([self.nginx_bin, "-T"], capture_output=True, text=True, check=False)
        return completed.returncode, (completed.stdout or "") + (completed.stderr or "")

    def test(self):
        completed = subprocess.run([self.nginx_bin, "-t"], capture_output=True, text=True, check=False)
        return completed.returncode, (completed.stderr or "") + (completed.stdout or "")

    def reload(self):
        completed = subprocess.run(["systemctl", "reload", "nginx"], capture_output=True, text=True, check=False)
        if completed.returncode != 0:
            completed = subprocess.run([self.nginx_bin, "-s", "reload"], capture_output=True, text=True, check=False)
        return completed.returncode, (completed.stderr or "") + (completed.stdout or "")


def _log(message):
    print(message, flush=True)


def install_config(path, content, state_dir):
    state_dir.mkdir(parents=True, exist_ok=True)
    os.chmod(state_dir, 0o700)
    target = path.resolve()
    mode = target.stat().st_mode & 0o777
    temporary = state_dir / "candidate.conf"
    temporary.write_text(content, encoding="utf-8")
    os.chmod(temporary, mode)
    try:
        os.replace(temporary, target)
    except OSError:
        target.write_text(content, encoding="utf-8")
        temporary.unlink(missing_ok=True)
    os.chmod(target, mode)


def save_previous(state_dir, path, content):
    state_dir.mkdir(parents=True, exist_ok=True)
    os.chmod(state_dir, 0o700)
    temporary = state_dir / "previous.conf.tmp"
    temporary.write_text(content, encoding="utf-8")
    os.chmod(temporary, 0o600)
    temporary.replace(state_dir / "previous.conf")
    meta = state_dir / "previous.json"
    meta.write_text(json.dumps({"path": str(path.resolve())}, ensure_ascii=False) + "\n", encoding="utf-8")
    os.chmod(meta, 0o600)


def _restore(path, content, state_dir, commands, reloaded):
    install_config(path, content, state_dir)
    code, output = commands.test()
    if code != 0:
        _log("Прежний файл nginx не проходит проверку.")
        _log(sanitize_config(output)[-2000:])
        return 1
    if reloaded:
        code, output = commands.reload()
        if code != 0:
            _log("Прежний файл возвращён на диск, но nginx не перечитал его.")
            _log(sanitize_config(output)[-2000:])
            return 1
    _log("Прежний файл nginx возвращён, сайт остаётся на старой настройке.")
    return 2


def apply_file(path, acme_root, commands, state_dir, probe_after=None, reachability=True, dry_run=False):
    path = Path(path)
    original = path.read_text(encoding="utf-8", errors="replace")
    _log("Текущие блоки nginx для stroyka26.pro (секреты скрыты):")
    _log(relevant_excerpt(original))
    plan = plan_text(original, acme_root)
    for note in plan.notes:
        _log(note)
    for action in plan.actions:
        _log(action)
    if plan.blocked:
        _log("Файл nginx не менялся.")
        return 2
    if not plan.changed:
        _log("Канонический адрес уже настроен, nginx не перезагружался.")
        return 0
    if dry_run:
        _log("Пробный запуск: файл nginx не записан.")
        return 0
    if reachability is False:
        _log("Не вижу nginx на портах 80 и 443, файл не менялся.")
        return 2
    save_previous(Path(state_dir), path, original)
    _log("Прежняя настройка сохранена в " + str(Path(state_dir) / "previous.conf"))
    reloaded = False
    try:
        install_config(path, plan.updated, Path(state_dir))
        code, output = commands.test()
        if code != 0:
            _log("Проверка nginx не прошла. Возвращаю прежний файл.")
            _log(sanitize_config(output)[-4000:])
            return _restore(path, original, Path(state_dir), commands, False)
        code, output = commands.reload()
        if code != 0:
            _log("nginx не перечитал новую настройку. Возвращаю прежний файл.")
            _log(sanitize_config(output)[-4000:])
            return _restore(path, original, Path(state_dir), commands, False)
        reloaded = True
        if probe_after is not None:
            ok, detail = probe_after(plan)
            if not ok:
                _log("Проверка адресов не прошла. Возвращаю прежний файл.")
                if detail:
                    _log(sanitize_config(detail)[-2000:])
                return _restore(path, original, Path(state_dir), commands, True)
    except Exception as exc:
        _log("Настройка nginx остановилась: " + exc.__class__.__name__)
        return _restore(path, original, Path(state_dir), commands, reloaded)
    _log("Канонический адрес включён: http и www ведут на https://stroyka26.pro.")
    return 0


def _probe_pair(ip, https, host, path, sni):
    port = 443 if https else 80
    try:
        return True, _request(ip, port, host, path, https, sni)
    except OSError as exc:
        return False, (0, exc.__class__.__name__, "")


def capture_baseline(ip):
    return {
        "health": _probe_pair(ip, True, APEX, "/health", APEX),
        "yandex": _probe_pair(ip, True, APEX, "/" + YANDEX_FILE, APEX),
    }


def _same_answer(before, after, marker):
    connected, (status, location, body) = after
    was_connected, (was_status, _was_location, was_body) = before
    if not was_connected:
        return connected and status not in (301, 302, 500, 502, 503)
    if not connected or status != was_status or status in (301, 302):
        return False
    if marker and marker in was_body and marker not in body:
        return False
    if "<html" not in was_body.lower() and "<html" in body.lower():
        return False
    if location and was_status not in (301, 302):
        return False
    return True


def production_probe(ip, baseline):
    def probe(plan):
        problems = []
        expect_http = any(action.startswith("Порт 80") for action in plan.actions)
        expect_www = any("www.stroyka26.pro на https" in action for action in plan.actions)
        if expect_http:
            checks = (
                (False, APEX, "/", APEX, "/"),
                (False, WWW, "/", WWW, "/"),
                (False, APEX, "/pricing?plan=1", APEX, "/pricing?plan=1"),
            )
            for _https, host, path, sni, uri in checks:
                connected, (status, location, _body) = _probe_pair(ip, False, host, path, sni)
                if not connected or status != 301 or not location_is_canonical(location, uri):
                    problems.append(host + path + " -> " + str(status) + " " + str(location))
            connected, (status, _location, _body) = _probe_pair(
                ip, False, APEX, ACME_PREFIX + "stroyka-canonical-probe", APEX
            )
            if not connected or status in (301, 302):
                problems.append("путь продления сертификата на порту 80 перенаправляется")
        if expect_www:
            connected, (status, location, _body) = _probe_pair(ip, True, WWW, "/", WWW)
            if not connected or status != 301 or not location_is_canonical(location, "/"):
                problems.append("https www -> " + str(status) + " " + str(location))
        if not _same_answer(baseline["health"], _probe_pair(ip, True, APEX, "/health", APEX), '"ok"'):
            problems.append("/health изменился")
        if not _same_answer(baseline["yandex"], _probe_pair(ip, True, APEX, "/" + YANDEX_FILE, APEX), "bf1e930f40c739ae"):
            problems.append("файл проверки Яндекса изменился")
        if problems:
            return False, "; ".join(problems)
        return True, ""
    return probe


def apply(config_path=None, dry_run=False):
    state_dir = Path(os.environ.get("STROYKA_NGINX_STATE_DIR", "/var/lib/stroyka-deploy/nginx-canonical-previous"))
    nginx_root = Path(os.environ.get("STROYKA_NGINX_ROOT", "/etc/nginx"))
    acme_root = os.environ.get("STROYKA_ACME_ROOT") or discover_acme_root()
    if config_path is not None:
        files = [Path(config_path)]
    else:
        if not nginx_root.is_dir():
            _log("Каталог nginx не найден, настройка не менялась.")
            return 2
        files = discover_site_files(nginx_root)
    if len(files) != 1:
        if not files:
            _log("В nginx нет блока stroyka26.pro, файл не менялся.")
        else:
            _log("Имя stroyka26.pro найдено в нескольких файлах, ни один не менялся:")
            for path in files:
                _log(str(path))
        return 2
    commands = SystemNginx(os.environ.get("STROYKA_NGINX_BIN", "nginx"))
    if shutil.which(commands.nginx_bin) is None and os.environ.get("STROYKA_NGINX_BIN") is None:
        _log("Команда nginx не найдена, файл не менялся.")
        return 2
    dump_code, dump = commands.dump()
    if dump_code == 0 and dump.strip():
        _log("Сводка nginx -T по блокам stroyka26.pro (секреты скрыты):")
        _log(relevant_excerpt(dump)[:40000])
    reachability = True
    probe = None
    if not dry_run:
        target = listen_targets()
        if not target:
            reachability = False
        else:
            probe = production_probe(target, capture_baseline(target))
    return apply_file(
        files[0],
        acme_root,
        commands,
        state_dir,
        probe_after=probe,
        reachability=reachability,
        dry_run=dry_run,
    )


def wrap_nginx(servers, error_log, pid, prefix=None):
    temp = ""
    if prefix:
        temp = (
            "    client_body_temp_path " + prefix + "/client_body;\n"
            "    proxy_temp_path " + prefix + "/proxy;\n"
            "    fastcgi_temp_path " + prefix + "/fastcgi;\n"
            "    uwsgi_temp_path " + prefix + "/uwsgi;\n"
            "    scgi_temp_path " + prefix + "/scgi;\n"
        )
    return (
        "daemon off;\n"
        "pid " + pid + ";\n"
        "error_log " + error_log + " info;\n"
        "events { worker_connections 64; }\n"
        "http {\n"
        "    include /etc/nginx/mime.types;\n"
        "    default_type application/octet-stream;\n"
        "    access_log off;\n"
        + temp
        + servers
        + "\n}\n"
    )


FIXTURE_DEFAULT_500 = """server {
    listen 80 default_server;
    server_name _;
    return 500;
}
server {
    listen 443 ssl http2;
    server_name stroyka26.pro www.stroyka26.pro;
    ssl_certificate __CERT__;
    ssl_certificate_key __KEY__;
    location = /health {
        proxy_pass http://127.0.0.1:8001;
    }
    location = /yandex_bf1e930f40c739ae.html {
        root /var/www/stroyka-app/build;
    }
    location / {
        root /var/www/stroyka-app/build;
        try_files $uri /index.html;
    }
}
"""

FIXTURE_CERTBOT = """server {
    listen 443 ssl http2;
    server_name stroyka26.pro www.stroyka26.pro;
    ssl_certificate __CERT__;
    ssl_certificate_key __KEY__;
    location = /health { proxy_pass http://127.0.0.1:8001; }
    location = /yandex_bf1e930f40c739ae.html { root /var/www/stroyka-app/build; }
    location / { root /var/www/stroyka-app/build; try_files $uri /index.html; }
}
server {
    if ($host = www.stroyka26.pro) {
        return 301 https://$host$request_uri;
    }
    if ($host = stroyka26.pro) {
        return 301 https://$host$request_uri;
    }
    listen 80;
    listen [::]:80;
    server_name stroyka26.pro www.stroyka26.pro;
    location ^~ /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }
    return 404;
}
"""


def _substitute_certs(source, cert, key):
    return source.replace("__CERT__", cert).replace("__KEY__", key)


def planned_servers(source, cert, key, acme_root):
    plan = plan_text(_substitute_certs(source, cert, key), acme_root)
    if plan.blocked or not plan.changed:
        raise RuntimeError("\n".join(plan.notes) or "план не изменил конфиг")
    return plan.updated


def write_fixtures(directory, mode="docker"):
    directory = Path(directory)
    cert_dir = directory / "certs"
    cert_dir.mkdir(parents=True, exist_ok=True)
    cert = cert_dir / "fullchain.pem"
    key = cert_dir / "privkey.pem"
    if not cert.exists() or not key.exists():
        subprocess.check_call(
            [
                "openssl", "req", "-x509", "-nodes", "-newkey", "rsa:2048",
                "-keyout", str(key), "-out", str(cert), "-days", "2",
                "-subj", "/CN=stroyka26.pro",
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    if mode == "docker":
        cert_path = "/etc/nginx/certs/fullchain.pem"
        key_path = "/etc/nginx/certs/privkey.pem"
        error_log = "/var/log/nginx/error.log"
        pid = "/tmp/nginx-canonical.pid"
        prefix = None
        acme_root = "/var/www/html"
    else:
        cert_path = str(cert)
        key_path = str(key)
        error_log = str(directory / "error.log")
        pid = str(directory / "nginx.pid")
        prefix = str(directory / "temp")
        Path(prefix).mkdir(parents=True, exist_ok=True)
        for name in ("client_body", "proxy", "fastcgi", "uwsgi", "scgi"):
            Path(prefix, name).mkdir(exist_ok=True)
        acme_root = str(directory / "acme")
    cases = {
        "redirect.conf": FIXTURE_DEFAULT_500,
        "certbot.conf": FIXTURE_CERTBOT,
    }
    for name, source in cases.items():
        servers = planned_servers(source, cert_path, key_path, acme_root)
        text = wrap_nginx(servers, error_log, pid, prefix)
        (directory / name).write_text(text, encoding="utf-8")
    duplicate = wrap_nginx(
        "server { listen 80 default_server; server_name a; return 200; }\n"
        "server { listen 80 default_server; server_name b; return 200; }\n",
        error_log,
        pid,
        prefix,
    )
    (directory / "duplicate-default.conf").write_text(duplicate, encoding="utf-8")


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    if argv and argv[0] == "--fixtures":
        if len(argv) < 2:
            _log("Нужен каталог для проверочных конфигов.")
            return 2
        write_fixtures(Path(argv[1]), argv[2] if len(argv) > 2 else "docker")
        return 0
    dry_run = "--dry-run" in argv or os.environ.get("STROYKA_CANONICAL_NGINX_DRY_RUN") == "1"
    config = None
    if "--config" in argv:
        config = Path(argv[argv.index("--config") + 1])
    return apply(config, dry_run)


if __name__ == "__main__":
    sys.exit(main())
