import os
import unittest
from contextlib import closing
from unittest.mock import Mock

import psycopg2
from psycopg2.extras import RealDictCursor

from ..supplier_access.test_postgres_chain_support import connection_settings
from .reliability import load_supplier_reliability


class SupplierReliabilityTests(unittest.TestCase):
    def test_no_history_and_rounded_scores(self):
        cursor = Mock()
        self.assertEqual(load_supplier_reliability(cursor, 9, []), {})
        cursor.execute.assert_not_called()
        cursor.fetchall.return_value = [{
            "supplier_id": 1, "sample_size": 3, "on_time_count": 2,
            "claim_count": 1, "successful_count": 1,
        }]
        self.assertEqual(load_supplier_reliability(cursor, 9, [1, 1, 2]), {
            1: {"score": 1.7, "sampleSize": 3, "onTimeCount": 2, "withClaimsCount": 1},
        })
        self.assertEqual(cursor.execute.call_args.args[1], (9, [1, 2]))


@unittest.skipUnless(os.getenv("SUPPLY_CHAIN_RUN_POSTGRES") == "1", "isolated PostgreSQL")
class SupplierReliabilityPostgresTests(unittest.TestCase):
    def test_counts_only_scheduled_receipts_and_claims_with_the_full_company_chain(self):
        with closing(psycopg2.connect(**connection_settings(os.environ))) as conn, conn, conn.cursor(
            cursor_factory=RealDictCursor,
        ) as cur:
            cur.execute("""
                CREATE TABLE supply_requests (id int PRIMARY KEY, company_id int, project text);
                CREATE TABLE supplier_offers (id int PRIMARY KEY, request_id int, company_id int,
                    supplier_id int, delivery_days int);
                CREATE TABLE supplier_offer_events (offer_id int, event_type text, created_at timestamp);
                CREATE TABLE supply_deliveries (id int PRIMARY KEY, offer_id int, request_id int,
                    company_id int, supplier_id int, project text, work_package text,
                    received_at timestamp, shipped_at timestamp);
                CREATE TABLE supply_claims (delivery_id int, offer_id int, request_id int,
                    supplier_id int, project text, work_package text);
                INSERT INTO supply_requests VALUES (1,9,'A'), (2,11,'B');
                INSERT INTO supplier_offers VALUES (1,1,9,7,2), (2,2,11,7,2), (3,1,9,8,2);
                INSERT INTO supplier_offer_events VALUES
                    (1,'selected','2026-01-01'), (2,'selected','2026-01-01'), (3,'responded','2026-01-01');
                INSERT INTO supply_deliveries VALUES
                    (1,1,1,9,7,'A','x','2026-01-03','2026-01-02'),
                    (2,1,1,9,7,'A','x','2026-01-04','2026-01-02'),
                    (3,1,1,9,7,'A','x','2026-01-02','2026-01-02'),
                    (4,2,2,11,7,'B','x','2026-01-03','2026-01-02'),
                    (5,1,1,9,7,'A','x',NULL,'2026-01-02'),
                    (6,3,1,9,8,'A','x','2026-01-02','2026-01-02'),
                    (7,2,2,9,7,'B','x','2026-01-02','2026-01-02');
                INSERT INTO supply_claims VALUES (3,1,1,7,'A','x'),
                    (3,1,1,7,'A','x'), (1,2,2,7,'B','x');
            """)
            self.assertEqual(load_supplier_reliability(cur, 9, [7, 8]), {
                7: {"score": 1.7, "sampleSize": 3, "onTimeCount": 2, "withClaimsCount": 1},
            })
            self.assertEqual(load_supplier_reliability(cur, 11, [7]), {
                7: {"score": 5.0, "sampleSize": 1, "onTimeCount": 1, "withClaimsCount": 0},
            })
