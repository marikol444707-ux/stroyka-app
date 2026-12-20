"""Only explicitly selected sample companies may participate in a test run."""
import os
from uuid import UUID


def pilot_run():
    if (os.getenv('MARKETING_EDITOR_ENABLED') == '1'
            and os.getenv('MARKETING_PILOT_ENABLED') == '1'):
        try:
            return str(UUID(os.getenv('MARKETING_PILOT_RUN', '')))
        except ValueError:
            pass
    return None


def targets():
    if not pilot_run():
        return []
    return sorted({int(v) for item in os.getenv('MARKETING_PILOT_COMPANIES', '').split(',')
                   if (v := item.strip()).isascii() and v.isdigit() and len(v) <= 10
                   and 1 < int(v) <= 2147483647})
