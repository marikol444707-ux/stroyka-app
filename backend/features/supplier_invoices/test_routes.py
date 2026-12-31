import re
import unittest
from pathlib import Path


ROUTES_SOURCE = (Path(__file__).with_name("routes.py")).read_text(encoding="utf-8")


class SupplierInvoiceDestinationQueryTests(unittest.TestCase):
    def test_supplier_projection_uses_one_unambiguous_target_for_all_linked_shipments(self):
        """Keep split shipments from falling back to the procurement project."""
        self.assertIn("shipment_destination.target", ROUTES_SOURCE)
        self.assertRegex(
            ROUTES_SOURCE,
            r"(?s)bool_and.*?WHERE d\.id = ANY\(shipments\.ids\)",
        )
        self.assertIn("bool_and(lower(trim(COALESCE(to_jsonb(d)->>'delivery_warehouse_target'", ROUTES_SOURCE)
        self.assertIn("IN ('main', 'основной склад')", ROUTES_SOURCE)
        self.assertIn("IN ('object', 'склад объекта')", ROUTES_SOURCE)

    def test_single_delivery_projection_remains_a_safe_fallback(self):
        self.assertRegex(
            ROUTES_SOURCE,
            r"LEFT JOIN supply_deliveries sd ON cardinality\(shipments\.ids\) = 1",
        )
        self.assertIn("to_jsonb(sd)->>'delivery_warehouse_target'", ROUTES_SOURCE)

    def test_internal_projection_does_not_reference_supplier_only_join(self):
        self.assertIn(
            'delivery_target_sql = "shipment_destination.target" if is_supplier else "NULL"',
            ROUTES_SOURCE,
        )

