from unittest import TestCase
from unittest.mock import Mock
from .progress import save_history

class EstimateHistory(TestCase):
    def test_unchanged(self):
        db=Mock()
        save_history(db,{'companyId':2},{'id':1,'role':'директор'},1,'1','',[],[])
        db.execute.assert_called_once()
        self.assertIn("INSERT INTO estimate_versions", db.execute.call_args.args[0])
