"""Customer estimate projection: contractual prices only.

On a customer estimate the contracted unit prices are priceWork and
priceMaterial (and the customerPrice* aliases). Internal executor rates,
base/cost prices, margin and supplier prices stay off the response.
"""

SECTION_FIELDS = frozenset(('id', 'name'))
ITEM_FIELDS = frozenset((
    'id', 'key', 'workKey', 'itemKey', 'estimateItemKey', 'estimate_item_key', 'statementParents', 'name', 'unit', 'quantity',
    'type', 'itemType', 'kind', 'code', 'itemCode', 'originalType', 'importKind',
    'isImported', 'priceWork', 'priceMaterial', 'price', 'pricePerUnit',
    'customerPricePerUnit', 'customerTotal',
    'totalWork', 'workTotal', 'workSum', 'totalMaterial', 'materialTotal', 'materialSum',
    'lineTotal', 'currentTotal', 'total', 'amount', 'sum', 'totalSum', 'estimatedCost',
))


def _scalars(value, fields):
    return {key: value[key] for key in fields if key in value
            and (value[key] is None or isinstance(value[key], (str, int, float, bool)))}


def customer_estimate_sections(sections):
    result = []
    for section in sections if isinstance(sections, list) else []:
        if not isinstance(section, dict):
            continue
        projected = _scalars(section, SECTION_FIELDS)
        items = section.get('items')
        projected['items'] = [_scalars(item, ITEM_FIELDS)
                              for item in (items if isinstance(items, list) else [])
                              if isinstance(item, dict)]
        result.append(projected)
    return result


def customer_estimate_total(sections):
    """Total of the contractual projection, not of hidden internal columns."""
    try:
        from backend.features.estimates.calculations import _estimate_sections_total_for_summary
    except ModuleNotFoundError:
        from features.estimates.calculations import _estimate_sections_total_for_summary
    return _estimate_sections_total_for_summary(customer_estimate_sections(sections))
