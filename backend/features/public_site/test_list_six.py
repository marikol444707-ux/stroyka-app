from pathlib import Path
import unittest

from scripts import check_site_404


class MissingPage(unittest.TestCase):
    def test_http_status_and_static_body_must_both_match(self):
        body = (Path(__file__).resolve().parents[3] / 'public/404.html').read_bytes()
        check_site_404.verify(404, body)
        for code, data in ((200, body), (302, body), (404,b'Not Found')):
            with self.assertRaises(ValueError):
                check_site_404.verify(code, data)
