import unittest

from fastapi import HTTPException

from backend.features.public_site.upload_policy import (
    MAX_PUBLIC_LEAD_FILE_BYTES,
    public_upload_rate_exceeded,
    validate_public_lead_file,
)


class PublicLeadUploadPolicyTests(unittest.TestCase):
    def test_accepts_pdf_with_matching_signature(self):
        result = validate_public_lead_file(
            filename="plan.pdf",
            content_type="application/pdf",
            content=b"%PDF-1.7\nexample",
        )

        self.assertEqual(result["filename"], "plan.pdf")
        self.assertEqual(result["contentType"], "application/pdf")

    def test_rejects_executable_renamed_as_pdf(self):
        with self.assertRaises(HTTPException) as error:
            validate_public_lead_file(
                filename="plan.pdf",
                content_type="application/pdf",
                content=b"MZ\x90\x00executable",
            )

        self.assertEqual(error.exception.status_code, 415)

    def test_rejects_disallowed_extension(self):
        with self.assertRaises(HTTPException) as error:
            validate_public_lead_file(
                filename="estimate.xlsx",
                content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                content=b"PK\x03\x04example",
            )

        self.assertEqual(error.exception.status_code, 415)

    def test_rejects_oversized_file(self):
        with self.assertRaises(HTTPException) as error:
            validate_public_lead_file(
                filename="photo.jpg",
                content_type="image/jpeg",
                content=b"\xff\xd8\xff" + b"0" * MAX_PUBLIC_LEAD_FILE_BYTES,
            )

        self.assertEqual(error.exception.status_code, 413)

    def test_strips_path_from_filename(self):
        result = validate_public_lead_file(
            filename="../../house.png",
            content_type="image/png",
            content=b"\x89PNG\r\n\x1a\ncontent",
        )

        self.assertEqual(result["filename"], "house.png")

    def test_upload_rate_is_limited_to_ten_files_per_hour(self):
        self.assertFalse(public_upload_rate_exceeded(9))
        self.assertTrue(public_upload_rate_exceeded(10))


if __name__ == "__main__":
    unittest.main()


class CleanupIsolationTests(unittest.TestCase):
    def test_first_file_deletion_is_committed_before_second_storage_call(self):
        from unittest.mock import MagicMock
        from .routes import _cleanup_expired_public_lead_uploads
        conn = MagicMock()
        cur = conn.cursor.return_value
        rows = [('token-one',1,'one',''),('token-two',2,'two','')]
        cur.fetchall.return_value = rows
        cur.fetchone.side_effect = [*rows, None]
        visits = []
        def delete(path, **kwargs):
            visits.append((path, conn.commit.call_count))
            if path == 'two':
                raise OSError('offline')
        count = _cleanup_expired_public_lead_uploads(lambda: conn, delete, MagicMock())
        self.assertEqual(count, 1)
        self.assertEqual([r[0] for r in visits], ['one','two'])
        self.assertGreater(visits[1][1], visits[0][1])
