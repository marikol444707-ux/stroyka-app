import base64
import os
import subprocess
import sys
import unittest
from contextlib import contextmanager
from datetime import date
from pathlib import Path

from backend.features.personal_data.crypto import (
    decrypt_field,
    encrypt_field,
    is_encrypted,
    reset_crypto_warnings,
)
from backend.features.personal_data.masking import (
    mask_bank_account,
    mask_inn,
    mask_passport,
    mask_passport_parts,
    mask_personal_text,
)
from backend.features.personal_data.records import (
    encryption_plan,
    merge_secret,
    staff_write_values,
)


@contextmanager
def encryption_env(**updates):
    names = ("PD_ENCRYPTION_KEY", "PD_ENCRYPTION_KEY_ID", "PD_ENCRYPTION_KEYS")
    saved = {name: os.environ.get(name) for name in names}
    for name in names:
        os.environ.pop(name, None)
    for name, value in updates.items():
        if value is not None:
            os.environ[name] = value
    reset_crypto_warnings()
    try:
        yield
    finally:
        for name, value in saved.items():
            if value is None:
                os.environ.pop(name, None)
            else:
                os.environ[name] = value
        reset_crypto_warnings()


def new_key():
    return base64.urlsafe_b64encode(os.urandom(32)).decode("ascii")


class PersonalDataCryptoTest(unittest.TestCase):
    def test_missing_key_keeps_plaintext_and_warns_once(self):
        with encryption_env():
            with self.assertLogs("personal_data", level="WARNING") as logs:
                self.assertEqual(encrypt_field("4510 123456"), "4510 123456")
                self.assertEqual(encrypt_field("ещё строка"), "ещё строка")
                self.assertEqual(decrypt_field("4510 123456"), "4510 123456")
            self.assertEqual(len(logs.output), 1)
            self.assertIn("PD_ENCRYPTION_KEY", logs.output[0])

    def test_round_trip_and_legacy_plaintext(self):
        key = new_key()
        with encryption_env(PD_ENCRYPTION_KEY=key, PD_ENCRYPTION_KEY_ID="v1"):
            secret = "4510 123456 выдан ОВД"
            stored = encrypt_field(secret)
            self.assertTrue(is_encrypted(stored))
            self.assertNotIn("4510", stored)
            self.assertEqual(decrypt_field(stored), secret)
            self.assertEqual(decrypt_field("старая открытая запись"), "старая открытая запись")
            self.assertEqual(encrypt_field(""), "")
            self.assertEqual(encrypt_field(None), "")
            self.assertEqual(decrypt_field(date(2020, 5, 4)), "2020-05-04")
            self.assertEqual(encrypt_field(stored), stored)

    def test_rotation_keeps_old_ciphertext_readable(self):
        first = new_key()
        second = new_key()
        with encryption_env(PD_ENCRYPTION_KEY=first, PD_ENCRYPTION_KEY_ID="v1"):
            stored = encrypt_field("770708389312")
        self.assertTrue(stored.startswith("pd1:v1:"))
        with encryption_env(
            PD_ENCRYPTION_KEY_ID="v2",
            PD_ENCRYPTION_KEYS=f"v1:{first},v2:{second}",
        ):
            self.assertEqual(decrypt_field(stored), "770708389312")
            fresh = encrypt_field("40802810000000001234")
            self.assertTrue(fresh.startswith("pd1:v2:"))
            self.assertEqual(decrypt_field(fresh), "40802810000000001234")

    def test_invalid_key_does_not_crash_and_keeps_plaintext(self):
        with encryption_env(PD_ENCRYPTION_KEY="not-a-key"):
            with self.assertLogs("personal_data", level="ERROR"):
                self.assertEqual(encrypt_field("4510 123456"), "4510 123456")

    def test_masks_and_migration_plan_are_stable(self):
        self.assertEqual(mask_passport("4510 123412"), "45 ** ****12")
        self.assertEqual(mask_passport_parts("4510", "123412"), ("45 **", "****12"))
        self.assertEqual(mask_bank_account("40802810000000001234"), "40802…1234")
        self.assertEqual(mask_inn("770708389312"), "7707******12")
        self.assertEqual(mask_inn("7707083893"), "7707****93")
        key = new_key()
        with encryption_env(PD_ENCRYPTION_KEY=key, PD_ENCRYPTION_KEY_ID="v1"):
            rows = [{
                "id": 4,
                "passport_series": "4510",
                "passport_number": "",
                "passport_issued_by": None,
                "passport_issued_date": date(2019, 1, 2),
            }]
            columns = (
                "passport_series",
                "passport_number",
                "passport_issued_by",
                "passport_issued_date",
            )
            plan = encryption_plan(rows, columns)
            self.assertEqual([item[0] for item in plan], [4])
            changed = plan[0][1]
            self.assertIn("passport_series", changed)
            self.assertIn("passport_issued_date", changed)
            self.assertNotIn("passport_number", changed)
            self.assertEqual(decrypt_field(changed["passport_issued_date"]), "2019-01-02")
            again = encryption_plan(
                [{"id": 4, **{column: changed.get(column, rows[0][column]) for column in columns}}],
                columns,
            )
            self.assertEqual(again, [])
            kept = merge_secret("45 **", "4510")
            self.assertEqual(kept, "4510")
            self.assertEqual(merge_secret("4520", "4510"), "4520")

    def test_model_text_hides_personal_numbers_and_keeps_company_inn(self):
        source = (
            "Паспорт 45 10 123456, ИНН 770708389312, р/с 40817810099910004312, "
            "СНИЛС 112-233-445 95, тел. +7 (900) 123-45-67, ИНН организации 7707083893"
        )
        masked = mask_personal_text(source)
        self.assertNotIn("123456", masked)
        self.assertNotIn("770708389312", masked)
        self.assertNotIn("40817810099910004312", masked)
        self.assertNotIn("112-233-445", masked)
        self.assertNotIn("900", masked)
        self.assertIn("7707083893", masked)
        self.assertIn("[скрыто]", masked)

    def test_staff_write_keeps_stored_value_when_form_sends_mask(self):
        class Form:
            passportSeries = "45 **"
            passportNumber = "****12"
            passportIssuedBy = "••••"
            passportIssuedDate = "••••"

        series, number, issued_by, issued_date = staff_write_values(Form(), {
            "passportSeries": "4510",
            "passportNumber": "123412",
            "passportIssuedBy": "ОВД",
            "passportIssuedDate": "2019-01-02",
        })
        self.assertEqual((series, number, issued_by, issued_date), ("4510", "123412", "ОВД", "2019-01-02"))

    def test_startup_schema_widens_columns_that_cannot_hold_ciphertext(self):
        root = Path(__file__).resolve().parents[3]
        schema = (root / "backend/features/db_startup/schema.py").read_text(encoding="utf-8")
        self.assertIn("WIDEN_PERSONAL_COLUMNS_SQL", schema)
        sql = (root / "backend/features/personal_data/records.py").read_text(encoding="utf-8")
        for name in (
            "passport_series",
            "passport_number",
            "passport_issued_by",
            "passport_issued_date TYPE TEXT",
            "master_profiles",
            "bank_account",
        ):
            self.assertIn(name, sql)

    def test_encryption_script_runs_from_the_repository_root(self):
        root = Path(__file__).resolve().parents[3]
        result = subprocess.run(
            [sys.executable, "scripts/encrypt_personal_data.py", "--dry-run"],
            cwd=root,
            capture_output=True,
            text=True,
            env={key: value for key, value in os.environ.items() if not key.startswith("PD_ENCRYPTION_")},
        )
        self.assertEqual(result.returncode, 2, result.stderr)
        self.assertIn("Ключ PD_ENCRYPTION_KEY не задан", result.stdout)
        self.assertNotIn("ModuleNotFoundError", result.stderr)


if __name__ == "__main__":
    unittest.main()
