"""Buyer-connection inbox stays on the supplier prefix nginx already proxies."""
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]


class SupplierConnectionPrefixTests(unittest.TestCase):
    def test_inbox_is_covered_by_the_supplier_prefix(self):
        prefixes = {
            line.strip()
            for line in (ROOT / "docs" / "nginx-proxied-prefixes.txt").read_text(encoding="utf-8").splitlines()
            if line.strip() and not line.strip().startswith("#")
        }
        self.assertIn("supplier", prefixes)
        self.assertIn("auth", prefixes)
        route = (ROOT / "backend/features/participant_support/connection_routes.py").read_text(encoding="utf-8")
        self.assertIn("@app.get('/supplier/connection-requests'", route)
        self.assertIn("@app.post('/supplier/connection-requests/{request_id}/accept'", route)
        self.assertIn("@app.post('/supplier/connection-requests/{request_id}/decline'", route)
