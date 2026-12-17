import os
import unittest
from unittest.mock import patch
from . import stroyka_mcp as adapter


class AdapterTests(unittest.TestCase):
    def test_only_scoped_reads(self):
        with patch.dict(os.environ,STROYKA_COMPANY_ID='2',STROYKA_PROJECT_ID='15',
                        STROYKA_ACCESS_TOKEN='fixture'),patch.object(adapter,'build_opener') as opener:
            response=opener.return_value.open.return_value.__enter__.return_value
            response.headers.get_content_type.return_value='application/json'
            response.status=200
            response.read.return_value=b'{"rows":[]}'
            self.assertEqual(adapter.list_documents(),{'rows':[]})
            adapter.compare_invoice(4,'gross')
            request=opener.return_value.open.call_args.args[0]
            self.assertEqual(request.get_method(),'GET')
            self.assertEqual(request.full_url,'https://stroyka26.pro/company-documents/saby/2/15/review/4?basis=gross')
            self.assertEqual(request.get_header('X-company-id'),'2')
            for invalid in [True,0,'../draft',-1]:
                with self.assertRaises(ValueError):
                    adapter.compare_invoice(invalid)
            with self.assertRaises(ValueError):
                adapter.compare_invoice(5,'net&redirect=other')
            self.assertEqual(opener.return_value.open.call_count,2)
            response.status=401
            with self.assertRaises(ValueError) as error:
                adapter.list_documents()
            self.assertNotIn('fixture',str(error.exception))
