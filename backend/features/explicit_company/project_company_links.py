"""Fill a blank project company from records that already cite that project id.

A project that already stores a company is left untouched. A blank project is
filled only when every linked company id agrees, and that company exists.
A matching name is not a link. A selected company is not a link.
"""

LINK_TABLES = (
    "estimates",
    "work_journal",
    "supply_requests",
    "contracts",
    "brigade_contracts",
)


def _positive(value):
    try:
        number = int(value)
    except (TypeError, ValueError):
        return None
    return number if number > 0 else None


def _row(row, columns):
    if isinstance(row, dict):
        return {column: row.get(column) for column in columns}
    return dict(zip(columns, row))


def plan_project_company_links(projects, links, companies):
    """Return assignments for blank projects whose links name one real company."""
    known = set()
    for row in companies or []:
        company_id = _positive(row.get("id") if isinstance(row, dict) else row)
        if company_id:
            known.add(company_id)
    blank = set()
    for project in projects or []:
        project_id = _positive((project or {}).get("id"))
        if not project_id or _positive((project or {}).get("company_id")):
            continue
        blank.add(project_id)
    found = {}
    for link in links or []:
        project_id = _positive((link or {}).get("project_id"))
        company_id = _positive((link or {}).get("company_id"))
        if project_id not in blank or not company_id:
            continue
        found.setdefault(project_id, set()).add(company_id if company_id in known else None)
    assignments = []
    for project_id in sorted(blank):
        companies_for_project = found.get(project_id) or set()
        if len(companies_for_project) == 1 and None not in companies_for_project:
            assignments.append({
                "id": project_id,
                "company_id": next(iter(companies_for_project)),
            })
    return assignments


def _names(cur, sql, params=()):
    cur.execute(sql, params)
    found = set()
    for row in cur.fetchall() or []:
        found.add(row[0] if not isinstance(row, dict) else next(iter(row.values())))
    return found


def apply_project_company_links(cur):
    present = _names(
        cur,
        """SELECT table_name FROM information_schema.tables
            WHERE table_schema='public' AND table_name = ANY(%s)""",
        (("companies", "projects", "clients", *LINK_TABLES),),
    )
    if "projects" not in present or "companies" not in present:
        return {"applied": 0, "assignments": []}
    cur.execute("SELECT id FROM companies ORDER BY id")
    companies = [_row(row, ("id",)) for row in cur.fetchall() or []]
    cur.execute("SELECT id, company_id FROM projects ORDER BY id")
    projects = [_row(row, ("id", "company_id")) for row in cur.fetchall() or []]
    links = []
    for table in LINK_TABLES:
        if table not in present:
            continue
        columns = _names(
            cur,
            """SELECT column_name FROM information_schema.columns
                WHERE table_schema='public' AND table_name=%s""",
            (table,),
        )
        if "project_id" not in columns or "company_id" not in columns:
            continue
        cur.execute(
            f"SELECT project_id, company_id FROM {table} "
            "WHERE project_id IS NOT NULL AND company_id IS NOT NULL "
            "ORDER BY project_id, company_id"
        )
        links.extend(
            _row(row, ("project_id", "company_id")) for row in cur.fetchall() or []
        )
    project_columns = _names(
        cur,
        """SELECT column_name FROM information_schema.columns
            WHERE table_schema='public' AND table_name='projects'""",
    )
    client_columns = _names(
        cur,
        """SELECT column_name FROM information_schema.columns
            WHERE table_schema='public' AND table_name='clients'""",
    ) if "clients" in present else set()
    if "client_id" in project_columns and "company_id" in client_columns:
        cur.execute(
            """SELECT p.id AS project_id, c.company_id
                 FROM projects p
                 JOIN clients c ON c.id = p.client_id
                WHERE p.company_id IS NULL
                  AND c.company_id IS NOT NULL
                ORDER BY p.id, c.company_id"""
        )
        links.extend(
            _row(row, ("project_id", "company_id")) for row in cur.fetchall() or []
        )
    assignments = plan_project_company_links(projects, links, companies)
    for item in assignments:
        cur.execute(
            "UPDATE projects SET company_id=%s WHERE id=%s AND company_id IS NULL",
            (item["company_id"], item["id"]),
        )
    return {"applied": len(assignments), "assignments": assignments}
