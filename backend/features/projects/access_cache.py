"""Request-local set of project names, shared by the guard and project writers."""
from contextvars import ContextVar

project_names_cache = ContextVar("project_names_cache", default=None)


def invalidate_names(company_id):
    names = project_names_cache.get()
    if names is not None:
        names.pop(company_id, None)
