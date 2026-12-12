import tempfile
import unittest
from pathlib import Path

from backend.features.company_data_export.storage_reader import read_local_upload, read_owned_file


class LocalUploadTests(unittest.TestCase):
    def test_reads_the_company_file_and_refuses_a_path_outside_uploads(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "a" / "local.txt"
            target.parent.mkdir()
            target.write_bytes(b"own-bytes")
            secret = Path(directory).parent / "secret.txt"
            content, error = read_local_upload("/uploads/a/local.txt", directory)
            self.assertEqual(content, b"own-bytes")
            self.assertIsNone(error)
            escaped, escaped_error = read_local_upload("/uploads/../secret.txt", directory)
            self.assertIsNone(escaped)
            self.assertEqual(escaped_error, "небезопасный путь файла")
            self.assertFalse(secret.exists())

    def test_refuses_a_file_owned_by_another_company(self):
        content, error = read_owned_file({"company_id": 20, "storage_key": "other", "file_url": ""}, 10)
        self.assertIsNone(content)
        self.assertEqual(error, "файл другой компании пропущен")


if __name__ == "__main__":
    unittest.main()
