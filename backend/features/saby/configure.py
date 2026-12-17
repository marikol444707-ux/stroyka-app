"""One-time setup on the application host. Never accept credentials in command arguments."""
import argparse
from datetime import datetime, timedelta, timezone
from getpass import getpass
import os
from pathlib import Path
import stat
import sys
import tempfile

from .client import Saby
from .documents import addressed
from .inbox import organization, transaction

DIRECTORY = Path('/etc/stroyka/saby')


def value(text):
    if not text or text!=text.strip() or len(text)>4096 or any(not ch.isprintable() for ch in text):
        raise ValueError('Invalid credential')
    return '"' + text.replace('\\','\\\\').replace('"','\\"') + '"'


def store(directory, company, fields):
    """Create once, atomically, in a private directory. Never overwrite an existing tenant file."""
    directory.mkdir(mode=0o700,parents=True,exist_ok=True)
    meta = directory.lstat()
    if not stat.S_ISDIR(meta.st_mode) or meta.st_uid!=os.geteuid() or stat.S_IMODE(meta.st_mode)&0o077:
        raise PermissionError('Unsafe permissions')
    with tempfile.NamedTemporaryFile(mode='w',dir=directory) as out:
        for key, secret in fields.items():
            out.write(f'SABY_{company}_{key.upper()}={value(secret)}\n')
        out.flush()
        os.fsync(out.fileno())
        os.link(out.name,directory/f'{company}.env')


def setup(company, get_db):
    if not 0<company<2**31:
        raise ValueError()
    with transaction(get_db) as cur:
        owner = organization(cur,company)
    tax = next(iter(owner.values()))
    prefix = f'SABY_{company}_'
    if (DIRECTORY/f'{company}.env').exists() or any(key.startswith(prefix) for key in os.environ):
        raise FileExistsError()
    print('Компания №',company,'ИНН',tax['ИНН'],'КПП',tax.get('КПП','—'))
    if input('Для подтверждения введите ИНН компании\n').strip()!=tax['ИНН']:
        raise ValueError()
    keys = {name:getpass(name+' (ввод скрыт) ') for name in ('app_client_id','app_secret','secret_key')}
    for item in keys.values():
        value(item)
    end = datetime.now(timezone(timedelta(hours=3))).date()
    result = Saby(keys).incoming(owner,'ДокОтгрВх',end-timedelta(days=30),end,None)
    docs = result.get('Документ')
    if not isinstance(docs,list) or any(not isinstance(d,dict) or not addressed(d,owner) for d in docs):
        raise ValueError()
    if not docs:
        print('За 31 день входящих нет. Адресата в СБИС подтвердить пока нельзя.')
    else:
        print('Доступ к списку входящих подтверждён. Адресат совпал.')
    if input('Для сохранения настроек введите номер компании в Стройке\n').strip()!=str(company):
        raise ValueError()
    with transaction(get_db) as cur:
        if organization(cur,company)!=owner:
            raise ValueError()
    store(DIRECTORY,company,dict(keys,inn=tax['ИНН'],**({'kpp':tax['КПП']} if 'КПП' in tax else {})))
    print('Настройки сохранены. Для запуска используйте инструкцию администратора.')


def main():
    from ...db import get_db
    import warnings
    from getpass import GetPassWarning
    parser=argparse.ArgumentParser()
    parser.add_argument('--company',type=int,required=True)
    args=parser.parse_args()
    if not sys.stdin.isatty() or os.geteuid()!=0:
        sys.exit('Требуется защищённый терминал администратора на сервере.')
    warnings.simplefilter('error',GetPassWarning)
    try:
        setup(args.company,get_db)
    except FileExistsError:
        sys.exit('Настройки компании уже существуют. Перезапись запрещена.')
    except Exception:
        sys.exit('Сохранение прервано. Проверьте компанию, доступ к ЭДО и права на каталог.')


if __name__=='__main__':
    main()
