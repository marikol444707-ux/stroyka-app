from contextlib import contextmanager
import os
from pathlib import Path
import stat
import tempfile
import unittest
from unittest.mock import patch

from . import configure
from .test_saby import DOC, OWNER


class SetupTests(unittest.TestCase):
    def test_private_file_never_overwritten(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root)/'saby'
            configure.store(path,2,dict(app_secret='example"with\\slash'))
            target = path/'2.env'
            self.assertEqual(stat.S_IMODE(target.stat().st_mode),0o600)
            self.assertEqual(stat.S_IMODE(path.stat().st_mode),0o700)
            first = target.read_bytes()
            with self.assertRaises(FileExistsError):
                configure.store(path,2,dict(app_secret='new'))
            self.assertEqual(first,target.read_bytes())
            with self.assertRaises(ValueError):
                configure.store(path,3,dict(app_secret='invalid\nOTHER=setting'))
            self.assertEqual(list(path.iterdir()),[target])
            path.chmod(0o755)
            with self.assertRaises(PermissionError):
                configure.store(path,3,dict(app_secret='example'))

    def test_only_matching_address_before_save_and_no_secret_in_output(self):
        @contextmanager
        def db(_):
            yield None
        with tempfile.TemporaryDirectory() as root, patch.object(configure,'DIRECTORY',Path(root)), \
                patch.object(configure,'transaction',db), patch.object(configure,'organization',return_value=OWNER), \
                patch.object(configure,'Saby') as api, patch.object(configure,'getpass',return_value='synthetic-key'), \
                patch.dict(os.environ,{},clear=True),patch('builtins.print') as output:
            for wrong in [[],[{'НашаОрганизация':{}}],[DOC,{}]]:
                api.return_value.incoming.return_value={'Документ':wrong}
                with patch('builtins.input',side_effect=['2611008712','4']),self.assertRaises(ValueError):
                    configure.setup(2,None)
                self.assertEqual(list(Path(root).iterdir()),[])
            api.return_value.incoming.return_value={'Документ':[DOC]}
            with patch('builtins.input',side_effect=['2611008712','2']):
                configure.setup(2,None)
            self.assertNotIn('synthetic-key',str(output.call_args_list))
            self.assertIn('SABY_2_KPP="261101001"',(Path(root)/'2.env').read_text())
            api.return_value.draft.assert_not_called()
