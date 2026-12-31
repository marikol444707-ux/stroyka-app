import unittest

from fastapi import HTTPException

from pathlib import Path


from backend.features.work_journal.performer import journal_staff_id_sql
from backend.features.work_journal.service import (
    mask_journal_submission,
    mask_work_journal_money,
    require_work_journal_parent_owner,
    resolve_work_journal_create_scope,
    resolve_work_journal_mutation_scope,
    sync_work_journal_project_rename,
    work_journal_project_conditions,
    work_journal_project_join_sql,
    work_journal_status_condition,
    work_journal_visibility_filter,
)


class WorkJournalCreateScopeTests(unittest.TestCase):
    def test_selected_company_returns_server_actor_and_project_owner(self):
        calls = []
        deps = {
            "resolve_work_company_context": lambda _cur, _user, _requested, mode, **kwargs: calls.append((mode, kwargs)) or {"companyId": 4},
            "effective_company_actors": lambda _user, _context: [{"companyId": 4, "role": "прораб", "name": "Петров"}],
            "require_project_write_actor": lambda actors, _roles: actors[0],
            "resolve_project_parent": lambda _cur, _actor, **_kwargs: {"id": 14, "companyId": 4, "name": "Лицей"},
            "require_project_parent_access": lambda _cur, _actor, project, _roles: project,
            "journal_write_roles": ("прораб",),
            "full_view_roles": ("директор",),
        }

        actor, project = resolve_work_journal_create_scope(
            object(),
            {"id": 9, "role": "account_owner"},
            "Лицей",
            x_company_id="4",
            x_company_mode="company",
            deps=deps,
        )

        self.assertEqual(actor["role"], "прораб")
        self.assertEqual(project, {"id": 14, "companyId": 4, "name": "Лицей"})
        self.assertEqual(calls, [("create", {"x_company_id": "4", "x_company_mode": "company"})])

    def test_shared_project_name_is_resolved_by_the_submitted_id(self):
        seen = {}
        deps = {
            "resolve_work_company_context": lambda *_args, **_kwargs: {},
            "effective_company_actors": lambda *_args: [{"companyId": 4, "role": "мастер"}],
            "require_project_write_actor": lambda actors, _roles: actors[0],
            "resolve_project_parent": lambda _cur, _actor, **kwargs: seen.update(kwargs) or {"id": 18, "companyId": 4, "name": "Лицей"},
            "require_project_parent_access": lambda *_args: None,
            "journal_write_roles": ("мастер",),
            "full_view_roles": ("директор",),
        }
        _actor, project = resolve_work_journal_create_scope(
            object(), {}, "Лицей",
            x_company_id="4",
            x_company_mode="company",
            project_id=18,
            deps=deps,
        )
        self.assertEqual(seen["project_id"], 18)
        self.assertEqual(seen["project_name"], "Лицей")
        self.assertEqual(project["id"], 18)

    def test_aggregate_company_mode_stops_before_project_lookup(self):
        project_calls = []

        def reject_actor(_actors, _roles):
            raise HTTPException(status_code=409, detail="Выберите одну компанию")

        deps = {
            "resolve_work_company_context": lambda *_args, **_kwargs: {"mode": "all_companies"},
            "effective_company_actors": lambda *_args: [{"companyId": 4}, {"companyId": 8}],
            "require_project_write_actor": reject_actor,
            "resolve_project_parent": lambda *_args, **_kwargs: project_calls.append(True),
            "require_project_parent_access": lambda *_args: None,
            "journal_write_roles": ("прораб",),
            "full_view_roles": ("директор",),
        }

        with self.assertRaises(HTTPException) as raised:
            resolve_work_journal_create_scope(
                object(), {}, "Лицей",
                x_company_id=None,
                x_company_mode="all_companies",
                deps=deps,
            )

        self.assertEqual(raised.exception.status_code, 409)
        self.assertEqual(project_calls, [])

    def test_ownerless_project_fails_closed(self):
        deps = {
            "resolve_work_company_context": lambda *_args, **_kwargs: {},
            "effective_company_actors": lambda *_args: [{"companyId": 4, "role": "прораб"}],
            "require_project_write_actor": lambda actors, _roles: actors[0],
            "resolve_project_parent": lambda *_args, **_kwargs: {"id": 14, "companyId": None, "name": "Лицей"},
            "require_project_parent_access": lambda *_args: None,
            "journal_write_roles": ("прораб",),
            "full_view_roles": ("директор",),
        }

        with self.assertRaises(HTTPException) as raised:
            resolve_work_journal_create_scope(
                object(), {}, "Лицей",
                x_company_id="4",
                x_company_mode="company",
                deps=deps,
            )
        self.assertEqual(raised.exception.status_code, 409)

    def test_explicit_parent_must_match_selected_project_owner(self):
        with self.assertRaises(HTTPException) as raised:
            require_work_journal_parent_owner(
                {"companyId": 8, "projectId": 80},
                {"companyId": 4, "id": 14},
                "Смета",
            )
        self.assertEqual(raised.exception.status_code, 409)

        require_work_journal_parent_owner(
            {"companyId": 4, "projectId": 14},
            {"companyId": 4, "id": 14},
            "Смета",
        )

    def test_visibility_uses_effective_role_per_company(self):
        sql, params, actors = work_journal_visibility_filter(
            [
                {"companyId": 4, "role": "директор"},
                {"companyId": 8, "role": "мастер", "id": 19, "name": "Иванов", "assignedPackages": ["Фасад"]},
            ],
            full_view_roles=("директор",),
            scoped_roles=("прораб", "технадзор", "стройконтроль"),
            worker_roles=("мастер", "бригадир", "субподрядчик"),
            customer_roles=("заказчик",),
            package_limit_roles=("прораб", "мастер", "бригадир", "субподрядчик"),
        )
        self.assertIn("wj.company_id=%s", sql)
        self.assertIn("wj.master_id", sql)
        self.assertNotIn("wj.work_package", sql)
        self.assertEqual(params, [4, 8, 19, "Иванов"])
        self.assertEqual([actor["companyId"] for actor in actors], [4, 8])

    def test_customer_visibility_requires_project_and_confirmed_status(self):
        sql, params, _actors = work_journal_visibility_filter(
            [{"companyId": 4, "role": "заказчик", "assignedProjects": ["Лицей"]}],
            full_view_roles=("директор",),
            scoped_roles=("прораб", "технадзор", "стройконтроль"),
            worker_roles=("мастер",),
            customer_roles=("заказчик",),
            package_limit_roles=("прораб", "мастер"),
        )
        self.assertIn("p.name = ANY(%s)", sql)
        self.assertIn("wj.status='Подтверждено'", sql)
        self.assertEqual(params, [4, 4, ["Лицей"]])

    def test_journal_staff_fallback_ignores_inactive_historical_link(self):
        sql = journal_staff_id_sql("wj")
        self.assertIn("COALESCE(assigned.active, TRUE) IS TRUE", sql)
        self.assertIn("assigned.staff_id=wj.master_id", sql)
        self.assertIn("COALESCE(link.active, TRUE) IS TRUE", sql)

    def test_journal_submission_and_replay_hide_customer_prices_in_both_schemas(self):
        row = dict(id=19, customer_price_per_unit=150, customer_total=300, customerPricePerUnit=150,
                   customerTotal=300, customer_price_per_unit_money=150, customer_total_money=300,
                   execution_price_per_unit=90, execution_total=180)
        roles = ("мастер", "субподрядчик", "бригадир")
        for role in (*roles, "прораб"):
            result = mask_journal_submission(row, role, roles)
            self.assertEqual(result["execution_total"], 180)
            for key in row:
                if key.startswith("customer"):
                    self.assertFalse(result.get(key))
                    if role == "прораб":
                        self.assertNotIn(key, result)
        self.assertEqual(row["customer_total_money"], 300)
        self.assertEqual(mask_journal_submission(row, "директор", roles), row)

    def test_money_mask_uses_row_company_actor_role(self):
        row = {
            "pricePerUnit": 100, "total": 200,
            "customerPricePerUnit": 120, "customerTotal": 240,
            "executionPricePerUnit": 80, "executionTotal": 160,
        }
        worker = mask_work_journal_money(row, {"role": "мастер"}, ("мастер",))
        customer = mask_work_journal_money(row, {"role": "заказчик"}, ("мастер",))
        self.assertEqual((worker["pricePerUnit"], worker["total"]), (80, 160))
        self.assertEqual((worker["customerPricePerUnit"], worker["customerTotal"]), (0, 0))
        self.assertEqual(customer["executionTotal"], 0)
        self.assertEqual(customer["customerTotal"], 0)

    def test_customer_projection_hides_internal_metadata(self):
        row = {'id': 9, 'companyId': 4, 'projectId': 3, 'description': 'Work',
               'quantity': 5, 'photoUrl': '/tenant-files/2/content',
               'estimateItemKey': '7:0:0', 'materialsUsed': [{'internal': True}],
               'settlementContractId': 80, 'settlementVersion': 3,
               'responsibleItr': 'Internal', 'comment': 'Private', 'futurePrivateField': 'secret'}
        customer = mask_work_journal_money(row, {'role': 'заказчик'}, ('мастер',))
        for key in ('materialsUsed', 'settlementContractId', 'settlementVersion',
                    'responsibleItr', 'comment', 'futurePrivateField'):
            self.assertNotIn(key, customer)
        for key in ('id', 'companyId', 'projectId', 'description', 'quantity', 'photoUrl', 'estimateItemKey'):
            self.assertEqual(customer[key], row[key])
        self.assertEqual(mask_work_journal_money(row, {'role': 'директор'}, ('мастер',)), row)

    def test_mutation_direct_id_requires_stored_company_actor(self):
        class Cursor:
            def execute(self, _sql, _params=()):
                pass
            def fetchone(self):
                return {"id": 7, "company_id": 8, "project": "Лицей", "work_package": "Основная"}

        deps = {
            "resolve_work_company_context": lambda *_args, **_kwargs: {},
            "effective_company_actors": lambda *_args: [{"companyId": 4, "role": "директор"}],
            "require_project_write_actor": lambda actors, _roles: actors[0],
            "resolve_project_parent": lambda *_args, **_kwargs: {"id": 14, "companyId": 4, "name": "Лицей"},
            "require_project_parent_access": lambda *_args: None,
            "full_view_roles": ("директор",),
        }
        with self.assertRaises(HTTPException) as raised:
            resolve_work_journal_mutation_scope(
                Cursor(), {}, 7,
                action_mode="update",
                x_company_id="4",
                x_company_mode="company",
                allowed_roles=("директор",),
                deps=deps,
            )
        self.assertEqual(raised.exception.status_code, 404)

    def test_mutation_uses_stored_project_id_without_a_stale_name(self):
        seen = {}

        class Cursor:
            def execute(self, sql, _params=()):
                seen["sql"] = sql

            def fetchone(self):
                return {
                    "id": 7, "company_id": 4, "project": "Старое", "project_id": 14,
                    "work_package": "Основная", "master_id": 3, "master_name": "Иванов",
                }

        def resolve(_cur, _actor, **kwargs):
            seen["resolve"] = kwargs
            return {"id": 14, "companyId": 4, "name": "Новое"}

        deps = {
            "resolve_work_company_context": lambda *_args, **_kwargs: {},
            "effective_company_actors": lambda *_args: [{"companyId": 4, "role": "директор"}],
            "require_project_write_actor": lambda actors, _roles: actors[0],
            "resolve_project_parent": resolve,
            "require_project_parent_access": lambda *_args: None,
            "full_view_roles": ("директор",),
        }
        resolve_work_journal_mutation_scope(
            Cursor(), {}, 7,
            action_mode="update",
            x_company_id="4",
            x_company_mode="company",
            allowed_roles=("директор",),
            deps=deps,
        )
        self.assertIn("project_id", seen["sql"])
        self.assertEqual(seen["resolve"]["project_id"], 14)
        self.assertEqual(seen["resolve"]["project_name"], "")

    def test_ambiguous_legacy_marker_is_not_guessed_by_name(self):
        class Cursor:
            def execute(self, *_args):
                pass

            def fetchone(self):
                return {"id": 7, "company_id": 4, "project": "Лицей", "project_id": 0, "work_package": "Основная"}

        deps = {
            "resolve_work_company_context": lambda *_args, **_kwargs: {},
            "effective_company_actors": lambda *_args: [{"companyId": 4, "role": "директор"}],
            "require_project_write_actor": lambda actors, _roles: actors[0],
            "resolve_project_parent": lambda *_args, **_kwargs: (_ for _ in ()).throw(AssertionError("name must not be guessed")),
            "require_project_parent_access": lambda *_args: None,
            "full_view_roles": ("директор",),
        }
        with self.assertRaises(HTTPException) as raised:
            resolve_work_journal_mutation_scope(
                Cursor(), {}, 7,
                action_mode="update",
                x_company_id="4",
                x_company_mode="company",
                allowed_roles=("директор",),
                deps=deps,
            )
        self.assertEqual(raised.exception.status_code, 409)


class WorkJournalProjectLinkTests(unittest.TestCase):
    def test_list_joins_by_project_id_and_company(self):
        sql = work_journal_project_join_sql()
        self.assertIn("p.company_id = wj.company_id", sql)
        self.assertIn("wj.project_id IS NOT NULL AND p.id = wj.project_id", sql)
        self.assertIn("wj.project_id IS NULL", sql)
        self.assertIn("same_name.company_id = wj.company_id", sql)
        self.assertIn("same_name.id <> p.id", sql)
        self.assertNotIn("HAVING COUNT(*)=1", sql)

    def test_exact_project_id_wins_over_a_shared_name(self):
        clauses, params = work_journal_project_conditions(18, "Лицей")
        self.assertEqual(clauses, ["p.id=%s"])
        self.assertEqual(params, [18])

    def test_pending_status_filter_is_exact(self):
        self.assertEqual(work_journal_status_condition(""), ([], []))
        self.assertEqual(work_journal_status_condition("  На проверке  "), (["wj.status=%s"], ["На проверке"]))

    def test_name_request_stays_empty_when_the_name_is_shared(self):
        clauses, params = work_journal_project_conditions(None, "Лицей")
        self.assertEqual(params, ["Лицей"])
        self.assertIn("NOT EXISTS", clauses[0])
        self.assertIn("same_name.company_id = p.company_id", clauses[0])

    def test_journal_list_in_main_uses_the_project_id_join(self):
        source = (Path(__file__).resolve().parents[0] / "routes.py").read_text(encoding="utf-8")
        self.assertIn("work_journal_project_join_sql()", source)
        self.assertIn("work_journal_project_conditions(project_id, project_name)", source)
        self.assertNotIn("GROUP BY company_id,name", source)

    def test_rename_attaches_only_a_unique_old_name_inside_the_company(self):
        class Cursor:
            def __init__(self, count):
                self.count = count
                self.calls = []
                self.rowcount = 1

            def execute(self, sql, params=()):
                self.calls.append((" ".join(sql.split()), tuple(params)))

            def fetchone(self):
                return {"same_name_count": self.count}

        unique = Cursor(1)
        sync_work_journal_project_rename(
            unique, company_id=4, project_id=17, old_name="Старое", new_name="Новое",
        )
        legacy = next(call for call in unique.calls if "project_id IS NULL" in call[0])
        self.assertEqual(legacy[1], ("Новое", 17, 4, "Старое"))
        self.assertIn("company_id=%s", legacy[0])
        linked = unique.calls[-1]
        self.assertIn("project_id=%s", linked[0])
        self.assertEqual(linked[1], ("Новое", 4, 17, "Новое"))
        self.assertNotIn(8, legacy[1] + linked[1])

        shared = Cursor(2)
        sync_work_journal_project_rename(
            shared, company_id=4, project_id=17, old_name="Лицей", new_name="Лицей 2",
        )
        frozen = next(call for call in shared.calls if "project_id=0" in call[0])
        self.assertEqual(frozen[1], (4, "Лицей"))
        self.assertIn("project_id IS NULL", frozen[0])
        self.assertFalse(any(params[:2] == ("Лицей 2", 17) for _sql, params in shared.calls))
        self.assertIn("project_id=%s", shared.calls[-1][0])

    def test_get_projection_returns_contract_item_id_for_manual_items(self):
        source = Path(__file__).with_name("routes.py").read_text(encoding="utf-8")
        self.assertIn('wj.contract_item_id as "contractItemId"', source)

    def test_get_projection_restores_only_estimate_assignment_lineage(self):
        source = Path(__file__).with_name("routes.py").read_text(encoding="utf-8")
        self.assertIn('COALESCE(wj.estimate_id, (', source)
        self.assertIn("bci.source_type='estimate'", source)
        self.assertIn("COALESCE(NULLIF(wj.estimate_item_key,''), (", source)
        self.assertIn('bci.source_item_key', source)

    def test_rename_does_not_touch_rows_when_the_name_or_company_is_missing(self):
        class Cursor:
            def execute(self, *_args):
                raise AssertionError("rename must not query")

        for kwargs in (
            {"company_id": None, "project_id": 17, "old_name": "Старое", "new_name": "Новое"},
            {"company_id": 4, "project_id": None, "old_name": "Старое", "new_name": "Новое"},
            {"company_id": 4, "project_id": 17, "old_name": "Лицей", "new_name": "Лицей"},
            {"company_id": 4, "project_id": 17, "old_name": "Лицей", "new_name": "  "},
        ):
            self.assertEqual(sync_work_journal_project_rename(Cursor(), **kwargs), {"linked": 0, "legacy": 0})


if __name__ == "__main__":
    unittest.main()
