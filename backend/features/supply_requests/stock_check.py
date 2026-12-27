"""Read-only availability for a single authorized request."""
from collections import defaultdict
from decimal import Decimal
import unicodedata


def unit_key(value):
    key = unicodedata.normalize("NFKC", value or "").lower().strip().rstrip(".")
    return {"мешок": "меш", "мешка": "меш", "мешков": "меш", "мешки": "меш",
            "штука": "шт", "штуки": "шт", "штук": "шт", "кв.м": "м2", "кв. м": "м2"}.get(key, key)


def _name(value):
    return " ".join((value or "").lower().split())


def stock_checks(main_rows, project_rows, items, hide_costs):
    buckets = defaultdict(Decimal)
    matches = []
    keys = {(_name(line["materialName"]), unit_key(line["unit"]), line["workPackage"]) for line in items}
    main_keys = {(name, unit) for name, unit, _ in keys}

    def collect(rows, onsite):
        for row in rows:
            name, unit = _name(row["name"]), unit_key(row["unit"])
            package = row["work_package"] if onsite else ""
            if not unit or (name, unit) not in main_keys:
                continue
            if onsite and (name, unit, package) not in keys:
                continue
            quantity = Decimal(str(row["quantity"] or 0))
            if not quantity.is_finite() or quantity <= 0:
                continue
            buckets[name, unit, package] += quantity
            matches.append({
                "id": row["id"], "name": ("[На объекте] " if onsite else "") + row["name"],
                "quantity": float(quantity), "unit": row["unit"], "category": row["category"],
                "price": 0 if hide_costs else float(row["price"] or 0), "workPackage": package,
                "requestItem": row["name"],
            })

    collect(main_rows, False)
    collect(project_rows, True)

    checks = []
    for line in items:
        name, unit = _name(line["materialName"]), unit_key(line["unit"])
        package = line["workPackage"]
        need = Decimal(str(line["quantity"]))
        remaining = need
        # Consume the package's own stock first. Shared stock can cover only one line at a time.
        available = buckets[name, unit, package] + buckets[name, unit, ""]
        for source in (package, ""):
            key = name, unit, source
            taken = min(remaining, buckets[key])
            buckets[key] -= taken
            remaining -= taken
        checks.append({"materialName": line["materialName"], "unit": line["unit"], "workPackage": package,
                       "needed": float(need), "available": float(available), "shortage": float(remaining)})
    return checks, matches
