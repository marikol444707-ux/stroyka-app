"""Plaintext passwords stay usable until a one-time hash, and the hash is not logged."""
import ast
import io
import unittest
from contextlib import redirect_stdout
from pathlib import Path

from backend.auth import PASSWORD_HASH_ITERATIONS, PASSWORD_HASH_PREFIX, hash_password, is_legacy_password, verify_password


ROOT = Path(__file__).resolve().parents[3]
MIGRATION = ROOT / "migrations" / "versions" / "0127_legacy_password_hashes.py"
SECRET = "legacy-director-secret"


class LegacyPasswordHoleTests(unittest.TestCase):
    def test_stored_plaintext_still_matches_the_typed_password(self):
        self.assertTrue(is_legacy_password(SECRET))
        self.assertTrue(verify_password(SECRET, SECRET))
        self.assertFalse(SECRET.startswith(PASSWORD_HASH_PREFIX + "$"))

    def test_batch_upgrade_replaces_plaintext_and_keeps_the_same_password(self):
        from backend.features.auth_login.legacy_passwords import apply_legacy_password_hashes

        kept = hash_password("already-hashed-secret")
        cursor = _Cursor([
            {"id": 4, "password": SECRET},
            {"id": 5, "password": kept},
            {"id": 6, "password": ""},
        ])
        output = io.StringIO()
        with redirect_stdout(output):
            updated = apply_legacy_password_hashes(cursor)
        self.assertEqual(updated, 1)
        self.assertEqual(len(cursor.updates), 1)
        user_id, stored = cursor.updates[0]
        self.assertEqual(user_id, 4)
        self.assertTrue(stored.startswith(f"{PASSWORD_HASH_PREFIX}${PASSWORD_HASH_ITERATIONS}$"))
        self.assertNotEqual(stored, SECRET)
        if SECRET in stored or not verify_password(SECRET, stored):
            self.fail("старый пароль не заменён рабочим хешем")
        self.assertTrue(verify_password("already-hashed-secret", kept))
        self.assertNotIn(SECRET, output.getvalue())
        self.assertNotIn(kept, output.getvalue())

    def test_migration_prints_only_a_count(self):
        source = MIGRATION.read_text(encoding="utf-8")
        tree = ast.parse(source)
        prints = [
            node for node in ast.walk(tree)
            if isinstance(node, ast.Call)
            and isinstance(node.func, ast.Name)
            and node.func.id == "print"
        ]
        self.assertEqual(len(prints), 1)
        printed = ast.unparse(prints[0])
        self.assertNotIn("password", printed)
        self.assertIn("hashed", printed)
        upgrade = next(node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == "upgrade")
        self.assertIn("apply_legacy_password_hashes", ast.unparse(upgrade))
        downgrade = next(node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == "downgrade")
        self.assertIsInstance(downgrade.body[0], ast.Raise)


class _Cursor:
    def __init__(self, rows):
        self.rows = rows
        self.updates = []

    def execute(self, sql, params=()):
        statement = " ".join(sql.split())
        if statement.startswith("UPDATE"):
            digest, user_id = params[0], params[1]
            self.updates.append((user_id, digest))
            for value in params:
                if value == SECRET:
                    raise AssertionError("plaintext password was sent to the database")

    def fetchall(self):
        return self.rows

    def close(self):
        return None


if __name__ == "__main__":
    unittest.main()
