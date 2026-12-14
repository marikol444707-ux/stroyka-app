import unittest
from scripts.check_migration_compat import compatibility_warning


class Compatibility(unittest.TestCase):
    def test_only_warn_about_dangerous_upgrade(self):
        for command in ('DROP TABLE a','alter table a drop column if exists b',
                        'alter table a RENAME\n COLUMN b to c',
                        'alter table a alter b type numeric',
                        'alter table a alter column b set data type int',
                        'op.drop_index("idx")','op.rename_table("a","b")',
                        'op.alter_column("a","b",type_=sa.Numeric())',
                        'op.alter_column("a","b",new_column_name="c")'):
            with self.subTest(command=command):
                body = command if command.startswith('op.') else f'op.execute({command!r})'
                code = 'def upgrade():\n    '+body
                self.assertTrue(compatibility_warning(code))
                self.assertFalse(compatibility_warning('# rollback-compatible: old code reads view\n'+code))
        self.assertFalse(compatibility_warning('def upgrade():\n    op.add_column("a", c)\ndef downgrade():\n    op.drop_column("a","b")'))
