"""Warn on schema operations that may break the previous application after rollback."""
import ast
from pathlib import Path
import re
import subprocess
import sys


SQL = re.compile(r"""\b(?:DROP\s+(?:TABLE|COLUMN|TYPE|INDEX|CONSTRAINT|VIEW|FUNCTION|TRIGGER|SCHEMA)
    |RENAME\s+(?:\w+\s+)?(?:\S+\s+)?TO
    |ALTER\s+(?:COLUMN\s+)?\S+\s+(?:SET\s+DATA\s+)?TYPE)\b
    |\bALTER\s+TABLE\b[^;]*?\bDROP\s+""",re.I | re.X)


def compatibility_warning(code):
    if re.search(r'^# rollback-compatible:[ \t]+\S', code, re.M):
        return False
    tree = ast.parse(code)
    tree.body = [node for node in tree.body if getattr(node, 'name', '') != 'downgrade']
    for node in ast.walk(tree):
        if isinstance(node, ast.Constant) and isinstance(node.value, str) and SQL.search(node.value):
            return True
        if isinstance(node, ast.Call):
            name = getattr(node.func, 'attr', '') or getattr(node.func, 'id', '')
            if name.startswith(('drop_', 'rename_')) or (name=='alter_column' and any(
                    field.arg in ('type_', 'new_column_name') for field in node.keywords)):
                return True
    return False


if __name__ == '__main__':
    base, = sys.argv[1:]
    if not re.fullmatch('[a-f0-9]{40}',base):
        raise SystemExit('Expected PR base SHA')
    added = subprocess.check_output(['git','diff','--no-renames','--diff-filter=A','--name-only','-z',
                                     base,'HEAD','--','migrations/versions/*.py'])
    for path in added.decode().split('\0'):
        if path and compatibility_warning(Path(path).read_text()):
            safe = path.replace('%','%25').replace('\n','%0A').replace('\r','%0D').replace(',','%2C')
            print(f'::warning file={safe}::Проверьте обратную совместимость миграции при откате приложения')
