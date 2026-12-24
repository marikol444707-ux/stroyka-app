import unittest
from unittest.mock import Mock

from backend.features.estimates.active_version import (
    APPLY_ONE_ACTIVE_SQL,
    CREATE_UNIQUE_INDEX_SQL,
    REPAIR_DUPLICATE_ACTIVE_SQL,
    apply_one_active_estimate_schema,
    estimate_folder,
    lock_estimate_project,
    supersede_other_active_estimates,
)


class ActiveEstimateVersionTests(unittest.TestCase):
    def test_folder_defaults_match_existing_estimate_groups(self):
        self.assertEqual(estimate_folder(None, None), ("Заказчик", "Основная"))
        self.assertEqual(estimate_folder("Материалы", "  "), ("Материалы", "Основная"))
        self.assertEqual(estimate_folder("  ", " Основная "), ("Заказчик", "Основная"))
        self.assertEqual(estimate_folder("", ""), ("Заказчик", "Основная"))

    def test_supersede_locks_the_object_and_archives_only_the_same_folder(self):
        cursor = Mock()
        cursor.fetchall.return_value = [
            {"id": 9, "revision": 4, "previous_revision": 3},
        ]

        affected = supersede_other_active_estimates(
            cursor,
            company_id=4,
            project_id=17,
            smeta_type="Заказчик",
            work_package="Основная",
            keep_id=12,
        )

        lock_sql, lock_params = cursor.execute.call_args_list[0].args
        self.assertIn("pg_advisory_xact_lock", lock_sql)
        self.assertEqual(lock_params, (4, 17))
        update_sql, update_params = cursor.execute.call_args_list[1].args
        self.assertIn("SET status='Архив'", update_sql)
        self.assertIn("company_id=%s", update_sql)
        self.assertIn("project_id=%s", update_sql)
        self.assertIn("AND id<>%s", update_sql)
        self.assertEqual(update_params, (4, 17, "Заказчик", "Основная", 12))
        self.assertEqual(affected, [{
            "id": 9,
            "revision": 4,
            "previousRevision": 3,
            "status": "Архив",
        }])

    def test_project_lock_is_taken_before_any_estimate_row_lock(self):
        cursor = Mock()
        cursor.fetchone.return_value = {"company_id": 4, "project_id": 17}

        locked = lock_estimate_project(cursor, 12)

        peek_sql, peek_params = cursor.execute.call_args_list[0].args
        lock_sql, lock_params = cursor.execute.call_args_list[1].args
        self.assertIn("SELECT company_id, project_id FROM estimates WHERE id=%s", peek_sql)
        self.assertEqual(peek_params, (12,))
        self.assertNotIn("FOR UPDATE", peek_sql)
        self.assertIn("pg_advisory_xact_lock", lock_sql)
        self.assertEqual(lock_params, (4, 17))
        self.assertEqual(locked, (4, 17))

    def test_supersede_is_a_no_op_without_company_or_project(self):
        cursor = Mock()
        self.assertEqual(
            supersede_other_active_estimates(
                cursor,
                company_id=4,
                project_id=None,
                smeta_type="Заказчик",
                work_package="Основная",
            ),
            [],
        )
        cursor.execute.assert_not_called()

    def test_schema_sql_is_idempotent_and_company_scoped(self):
        self.assertIn("ROW_NUMBER()", REPAIR_DUPLICATE_ACTIVE_SQL)
        self.assertIn("status = 'Архив'", REPAIR_DUPLICATE_ACTIVE_SQL)
        self.assertIn("CREATE UNIQUE INDEX IF NOT EXISTS uq_estimates_one_active_group", CREATE_UNIQUE_INDEX_SQL)
        self.assertIn("BTRIM", CREATE_UNIQUE_INDEX_SQL)
        self.assertIn("BTRIM", REPAIR_DUPLICATE_ACTIVE_SQL)
        self.assertIn("smeta_type", APPLY_ONE_ACTIVE_SQL)
        self.assertIn("is_template", APPLY_ONE_ACTIVE_SQL)
        self.assertIn("company_id", CREATE_UNIQUE_INDEX_SQL)
        self.assertIn("project_id", CREATE_UNIQUE_INDEX_SQL)
        cursor = Mock()
        apply_one_active_estimate_schema(cursor)
        sql = cursor.execute.call_args.args[0]
        self.assertIn("IF NOT EXISTS", sql)
        self.assertIn("uq_estimates_one_active_group", sql)
        self.assertIn(REPAIR_DUPLICATE_ACTIVE_SQL.strip().splitlines()[0], APPLY_ONE_ACTIVE_SQL)


if __name__ == "__main__":
    unittest.main()
