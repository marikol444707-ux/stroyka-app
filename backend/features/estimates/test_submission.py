import unittest
from fastapi import HTTPException
from . import progress


class SubmissionTest(unittest.TestCase):
    def test_worker_delta_is_not_cumulative(self):
        sections = [{'name':'Rows','items':[{'name':'Work','doneQuantity':99,'quantity':100},
                                             {'name':'Work','quantity':100}]}]
        self.assertEqual(progress.submissions(12,sections,{'12:0:0':'0.1'},lambda *_:True),{(0,0):0.1})
        self.assertEqual(sections[0]['items'][0]['doneQuantity'],99)
        for values in ({'12:0:0':99.1},{'other':1},{'12:0:0':-1}):
            with self.assertRaises(HTTPException):
                progress.submissions(12,sections,values,lambda *_:True)
        with self.assertRaises(HTTPException):
            progress.submissions(12,sections,{'12:0:0':0.1},lambda *_:False)

    def test_progress_roundtrip(self):
        row={'quantity':100,'doneQuantity':99,'name':'Work'}
        def update(**changes):
            return progress.progress_sections([{'items':[row]}],{'sections':[{'_idx':0,'items':[{**row,**changes}]}]}, {})
        self.assertEqual(update(_idx=0,doneQuantity=100,comment='ok')[0]['items'],[{**row,'doneQuantity':100,'comment':'ok'}])
        for changes in ({'doneQuantity':1},{'quantity':101},{'priceWork':0}):
            with self.assertRaises(HTTPException):
                update(**changes)
