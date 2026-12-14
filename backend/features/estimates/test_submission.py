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

    def test_foreman_projected_edit_preserves_hidden_prices(self):
        from .calculations import project_sections, _sanitize_worker_estimate_total
        old = [{'name':'A','items':[]}, {'name':'B','items':[
            {'name':'Test','priceWork':32,'lineTotal':64,'quantity':2,'workKey':'x'}]}]
        visible = project_sections('прораб', old)
        self.assertEqual(_sanitize_worker_estimate_total({'role':'прораб'},64), 0)
        self.assertNotIn('priceWork', visible[1]['items'][0])
        self.assertNotIn('lineTotal', visible[1]['items'][0])
        visible[1]['items'][0].update(doneQuantity=1, comment='готово')
        saved = progress.progress_sections(old, {'sections':visible}, {}, projected=True)
        self.assertEqual(saved[1]['items'][0], dict(old[1]['items'][0],doneQuantity=1,comment='готово'))
        visible[1]['items'][0]['priceWork'] = 5
        with self.assertRaises(HTTPException):
            progress.progress_sections(old, {'sections':visible}, {}, projected=True)

    def test_progress_only_requires_exact_order_and_does_not_replace_the_plan(self):
        old=[{'items':[dict(name='QA',quantity=4,priceWork=2.01,estimateItemKey='q',workKey='old')]}]
        row=dict(estimateItemKey='q',doneQuantity='2',comment='готово')
        def apply(line):
            return progress.progress_sections(old,dict(expectedRevision=3,progressOnly=True,sections=[{'items':[line]}]),{},projected=True)
        self.assertEqual(apply(row),[{'items':[dict(old[0]['items'][0],doneQuantity=2,comment='готово')]}])
        for patch in (dict(priceWork=4),dict(quantity=5),dict(estimateItemKey='other'),dict(doneQuantity='NaN')):
            with self.assertRaises(HTTPException):
                apply(dict(row,**patch))
