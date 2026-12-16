from datetime import datetime, timezone
from hashlib import sha256
import unittest
from unittest.mock import Mock, patch

from fastapi import HTTPException

from . import review


class ReviewTests(unittest.TestCase):
    def test_order_and_return(self):
        self.assertEqual([review.next_role(r, "approve", "") for r in review.ORDER],
                         ["главный_инженер", "директор", ""])
        for role in review.ORDER:
            self.assertEqual(review.next_role(role, "return", "Исправить"), "прораб")
            with self.assertRaises(HTTPException):
                review.next_role(role, "return", "")
            with self.assertRaises(HTTPException):
                review.next_role(role, "resubmit", "")
        self.assertEqual(review.next_role("прораб", "resubmit", ""), "технадзор")
        with self.assertRaises(HTTPException):
            review.next_role("прораб", "approve", "")

    def test_content_revision_restarts_unless_foreman_still_has_to_resubmit(self):
        old_hash = sha256(b"before").hexdigest()
        def snapshot(data, role):
            return review.state(3, (32, 12, 33, data, 51, old_hash, role, "Сверить", datetime.now(timezone.utc)))
        signed_off = snapshot("before", "")
        self.assertTrue(signed_off["complete"])
        amended = snapshot("after", "")
        self.assertNotEqual(signed_off["version"], amended["version"])
        self.assertEqual(amended["nextRole"], "технадзор")
        self.assertTrue(amended["changed"])
        returned = snapshot("after", "прораб")
        self.assertEqual(returned["nextRole"], "прораб")
        self.assertEqual(returned["reason"], "Сверить")

    def test_only_current_reviewer_and_version_can_record_a_decision(self):
        cur = Mock()
        actor = dict(id=27, companyId=8, role="технадзор")
        current = dict(nextRole="технадзор", version="17.0.hash", complete=False, projectId=51)
        cmd = dict(decision="approve", version=current["version"])
        with patch.object(review, "states", return_value={17: (current, 28)}):
            for who, data, status in [
                ({**actor, "role": "директор"}, cmd, 403),
                (actor, {**cmd, "version": "old"}, 409),
                (actor, {**cmd, "signedSupervisor": "someone"}, 400),
                (actor, {**cmd, "decision": "return", "reason": " "}, 400),
            ]:
                with self.assertRaises(HTTPException) as err:
                    review.record(cur, who, 17, data)
                self.assertEqual(err.exception.status_code, status)
            cur.execute.assert_not_called()
        next_state = dict(nextRole="главный_инженер", changed=False)
        with patch.object(review, "states", side_effect=[{17: (current, 28)}, {17: (next_state, 28)}]):
            self.assertEqual(review.record(cur, actor, 17, cmd), next_state)
        query, values = cur.execute.call_args.args
        self.assertIn("INSERT INTO hidden_act_reviews", query)
        self.assertEqual(values, (8, 51, 17, 28, "hash", 27, "технадзор", "approve", "главный_инженер", ""))

    def test_missing_migration_keeps_existing_list_readable(self):
        cur = Mock()
        cur.fetchone.return_value = (None,)
        self.assertEqual(review.states(cur, 2, [31]), {})
        self.assertEqual(cur.execute.call_count, 1)
