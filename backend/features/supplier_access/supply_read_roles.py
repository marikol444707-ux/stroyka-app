"""Read access for supply screens that the chief engineer may open.

The chief engineer looks at requests, deliveries and commercial offers.
He is not added to the roles that create, edit, approve or pay.
"""

CHIEF_ENGINEER_SUPPLY_VIEW_ROLE = "главный_инженер"


def with_supply_view_role(roles):
    values = tuple(roles or ())
    if CHIEF_ENGINEER_SUPPLY_VIEW_ROLE in values:
        return values
    return (*values, CHIEF_ENGINEER_SUPPLY_VIEW_ROLE)
