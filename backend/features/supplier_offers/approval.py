"""Who may fix one supplier quote as the order.

A supply specialist may choose a quote only for an object assigned in the
selected company. Directors and deputies keep their existing company access.
Foremen, warehouse staff and workers do not receive that choice.
"""


def can_choose_supplier_offer(role, actor, project_name, leadership_roles, names_of):
    if role in set(leadership_roles or ()):
        return True
    if role != "снабженец":
        return False
    project = str(project_name or "").strip()
    if not project:
        return False
    allowed = {str(name).strip() for name in (names_of(actor) or []) if str(name or "").strip()}
    return project in allowed


OFFER_CHOICE_DENIED = "Утвердить КП может директор, замдиректора или снабженец назначенного объекта"
