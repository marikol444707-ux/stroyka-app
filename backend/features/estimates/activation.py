"""Who may turn an estimate into the active revision.

Director and deputy keep this right. The estimator has it again: activation
is not a leadership-only action.
"""

ACTIVATE_ESTIMATE_ROLES = frozenset({
    "директор",
    "зам_директора",
    "сметчик",
})


def can_activate_estimate(role) -> bool:
    return str(role or "").strip() in ACTIVATE_ESTIMATE_ROLES
