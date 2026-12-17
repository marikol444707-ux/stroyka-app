"""Periodic, read-only Saby import. Run as a separate process, once per configured company."""
import argparse
from contextlib import closing, contextmanager
from datetime import datetime, timedelta, timezone
import time

from fastapi import HTTPException
from psycopg2.extras import RealDictCursor

from .client import Saby, credentials, identity, unavailable
from .documents import attachments, describe, stamp, xml_preview


@contextmanager
def transaction(get_db):
    with closing(get_db()) as conn:
        conn.autocommit = False
        with conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            yield cur


def organization(cur,cid):
    cur.execute("""SELECT r.inn,r.kpp FROM companies c JOIN company_requisites r ON r.company_id=c.id
                   WHERE c.id=%s AND COALESCE(c.active,true)""",(cid,))
    row = cur.fetchone()
    if not row:
        raise HTTPException(409,'Нет активной организации')
    return identity(row['inn'],row['kpp'])


def known(cur,cid,key):
    cur.execute("""SELECT 1 FROM saby_exchange WHERE company_id=%s AND direction='in' AND source_key=%s
                   UNION ALL SELECT 1 FROM saby_inbox WHERE company_id=%s AND source_key=%s LIMIT 1""",
                (cid,key,cid,key))
    return bool(cur.fetchone())


def collect(get_db,api,cid,owner,remote):
    doc = api.read(remote)
    if doc.get('Идентификатор')!=remote or doc.get('Тип')!='ДокОтгрВх':
        raise HTTPException(409,'Документ изменился')
    added = skipped = 0
    for row,file in attachments(doc,owner):
        if not row['filename'].lower().endswith('.xml'):
            continue
        key = stamp([remote,row['attachment'],row['version']])
        with transaction(get_db) as cur:
            if known(cur,cid,key):
                continue
        data = api.download(file)
        try:
            meta = xml_preview(row['filename'],data,owner)
        except HTTPException:
            skipped += 1
            continue
        with transaction(get_db) as cur:
            if organization(cur,cid)!=owner or not credentials(cid,owner):
                raise HTTPException(409,'Изменились реквизиты')
            cur.execute("""INSERT INTO saby_inbox
                (company_id,owner_key,source_key,remote_id,digest,filename,party,number,doc_date,amount,original)
                SELECT %s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s
                WHERE NOT EXISTS (SELECT 1 FROM saby_exchange WHERE company_id=%s AND direction='in'
                                  AND (digest=%s OR source_key=%s))
                ON CONFLICT DO NOTHING""",
                (cid,stamp(owner),key,remote,meta['stamp'],meta['filename'],meta['party'],meta['number'],
                 meta['doc_date'],meta['amount'],data,cid,meta['stamp'],key))
            added += cur.rowcount
    return added,skipped


def synchronize(get_db,cid,days=7):
    if not 0<cid<2**31 or not 1<=days<=31:
        raise ValueError('Invalid company or window')
    with transaction(get_db) as cur:
        owner = organization(cur,cid)
    api = Saby(credentials(cid,owner))
    end = datetime.now(timezone(timedelta(hours=3))).date()
    position = None
    seen = set()
    counts = dict(added=0,skipped=0,errors=0)
    for _ in range(100):
        batch = api.incoming(owner,'ДокОтгрВх',end-timedelta(days=days-1),end,position)
        for doc in batch.get('Документ') or []:
            remote = doc.get('Идентификатор')
            if not isinstance(remote,str) or not remote or remote in seen:
                continue
            seen.add(remote)
            try:
                describe(doc,owner)
                if doc['Тип']!='ДокОтгрВх':
                    continue
                count,skipped = collect(get_db,api,cid,owner,remote)
                counts['added'] += count
                counts['skipped'] += skipped
            except HTTPException as error:
                counts['errors' if error.status_code>=500 else 'skipped'] += 1
        nav = batch.get('Навигация') or {}
        if nav.get('ЕстьЕще')!='Да':
            return counts
        new = nav.get('СледующаяПозиция')
        if not new or new==position:
            raise unavailable()
        position = new
    raise unavailable()


def main():
    from ...db import get_db
    parser = argparse.ArgumentParser()
    parser.add_argument('--company',type=int,required=True)
    parser.add_argument('--days',type=int,default=7,choices=range(1,32))
    parser.add_argument('--loop',action='store_true')
    args = parser.parse_args()
    while True:
        try:
            counts = synchronize(get_db,args.company,args.days)
            print(counts,flush=True)
            failed = bool(counts['errors'])
        except Exception as error:
            print('Saby inbox failed',type(error).__name__,flush=True)
            failed = True
        if not args.loop:
            return int(failed)
        time.sleep(900)


if __name__=='__main__':
    raise SystemExit(main())
