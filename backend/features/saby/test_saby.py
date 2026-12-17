import json
import os
import unittest
from unittest.mock import patch
from fastapi import HTTPException

from . import client
from .documents import attachments, describe, xml_preview

OWNER = client.identity('2611008712','261101001')
XML = ('''<?xml version="1.0" encoding="windows-1251"?>
<Файл><Документ><СвСчФакт НомерСчФ="77" ДатаСчФ="16.12.2026">
<СвПрод><ИдСв><СвЮЛУч ИННЮЛ="2632090186" НаимОрг="Поставщик"/></ИдСв></СвПрод>
<СвПокуп><ИдСв><СвЮЛУч ИННЮЛ="2611008712" КПП="261101001"/></ИдСв></СвПокуп>
</СвСчФакт><ТаблСчФакт><ВсегоОпл СтТовУчНалВсего="120.10"/></ТаблСчФакт></Документ></Файл>''').encode('cp1251')
CONFIG = {'SABY_2_INN':'2611008712','SABY_2_KPP':'261101001','SABY_2_APP_CLIENT_ID':'test-client',
          'SABY_2_APP_SECRET':'test-app','SABY_2_SECRET_KEY':'test-key'}
DOC = {'Идентификатор':'abc','НашаОрганизация':OWNER,'Тип':'ДокОтгрВх','Направление':'Входящий',
       'Номер':'77','Дата':'16.12.2026','Сумма':'120.10','Название':'УПД',
       'Контрагент':{'СвЮЛ':{'ИНН':'2632090186','КПП':'263201001','Название':'Поставщик'}},
       'Вложение':[{'Идентификатор':'def','Редакция':{'Номер':'1'},'Файл':{'Имя':'upd.xml','Ссылка':client.ORIGIN+'/file/test'}}]}


class SabyTests(unittest.TestCase):
    def test_incoming_exact_organization_only(self):
        self.assertEqual(describe(DOC,OWNER)['number'],'77')
        for change in ({'Удален':'Да'},{'Направление':'Исходящий'},{'НашаОрганизация':{}},
                       {'НашаОрганизация':client.identity('2611008712','261101002')}):
            with self.assertRaises(HTTPException):
                describe({**DOC,**change},OWNER)

    def test_version_is_the_attachment_revision_not_the_invoice_number(self):
        item=DOC['Вложение'][0]
        rows=attachments(DOC,OWNER)
        self.assertEqual(rows[0][0]['version'],'1')
        changed=attachments({**DOC,'Вложение':[{**item,'Редакция':{'Номер':'2'}}]},OWNER)
        self.assertNotEqual(changed[0][0]['stamp'],rows[0][0]['stamp'])
        for key in ('Служебный','Зашифрован','Удален'):
            self.assertFalse(attachments({**DOC,'Вложение':[{**item,key:'Да'}]},OWNER))

    def test_file_preview_checks_xml_buyer_and_encoding(self):
        self.assertEqual(xml_preview('doc.xml',XML,OWNER)['amount'],'120.10')
        for data in [XML.replace(b'261101001',b'261101000'),b'<!DOCTYPE xml>'+XML,b'not XML',XML[:85]]:
            with self.assertRaises(HTTPException):
                xml_preview('doc.xml',data,OWNER)

    def test_keys_are_scoped_and_never_used_for_external_locations(self):
        with patch.dict(os.environ,CONFIG,clear=True):
            self.assertTrue(client.credentials(2,OWNER))
            self.assertFalse(client.credentials(3,OWNER))
            self.assertFalse(client.credentials(2,client.identity('2611008712','261101002')))
        with patch.object(client,'build_opener') as opener:
            for url in ['https://online.sbis.ru.other.invalid/doc','https://invalid@online.sbis.ru/a','http://online.sbis.ru/a']:
                with self.assertRaises(HTTPException) as exc:
                    client.transport(url,token='hidden')
                self.assertNotIn('hidden',str(exc.exception))
            opener.assert_not_called()
            self.assertIsNone(client.NoRedirect().redirect_request(None,None,None,None,None,'https://other.invalid'))

    def test_only_document_operations_and_no_auth_details_in_errors(self):
        with patch.object(client,'transport',return_value={'token':'hidden'}):
            api=client.Saby({'app_client_id':'test'})
            with self.assertRaises(ValueError):
                api.call('СБИС.ВыполнитьДействие',{})
        with patch.object(client,'build_opener') as opener:
            opener.return_value.open.side_effect=ValueError('hidden')
            with self.assertRaises(HTTPException) as exc:
                api.read('abc')
            request=opener.return_value.open.call_args.args[0]
            self.assertEqual(json.loads(request.data)['params'],{'Документ':{'Идентификатор':'abc'}})
            self.assertNotIn('hidden',str(exc.exception))


def invoice(material='Труба 20', unit='006', qty='2'):
    from xml.sax.saxutils import escape
    text=XML.decode('cp1251').replace('windows-1251','UTF-8')
    text=text.replace('</СвСчФакт>','<ДенИзм КодОКВ="643"/></СвСчФакт>')
    text=text.replace('<ВсегоОпл СтТовУчНалВсего="120.10"/>',f"""
        <СведТов НомСтр="1" НаимТов="{escape(material)}" КолТов="{qty}" ОКЕИ_Тов="{unit}"
          ЦенаТов="110.00" НалСт="20%" СтТовБезНДС="220.00" СтТовУчНал="264.00">
          <СумНал><СумНал>44.00</СумНал></СумНал><ДопСведТов ПрТовРаб="1"/>
        </СведТов><ВсегоОпл СтТовУчНалВсего="264.00"/>""")
    return text.encode()


class SellerLineTests(unittest.TestCase):
    def test_strict_decimal_and_currency(self):
        from .upd import unpack
        data=unpack('one.xml',invoice(),OWNER)
        self.assertTrue(data['balanced'])
        self.assertEqual(data['currency'],'643')
        self.assertEqual(data['lines'][0]['unit'],'м')
        for qty in ('NaN','-1','1e9','0',''):
            self.assertTrue(unpack('one.xml',invoice(qty=qty),OWNER)['lines'][0]['reason'])
        self.assertFalse(unpack('one.xml',invoice().replace(b'264.00',b'266.00',1),OWNER)['balanced'])
        with self.assertRaises(HTTPException):
            unpack('one.xml',invoice().replace(b'261101001',b'261101002'),OWNER)

    def test_services_conflicts_and_multiple_estimates_never_price_automatically(self):
        from .upd import compare,unpack
        from decimal import Decimal
        def match(payload,plans):
            return compare(unpack('x.xml',payload,OWNER),lambda n,u:(n,u),plans,{},'net')
        k=('Труба 20','м')
        plan=dict(amount=Decimal('200'),quantity=Decimal('2'))
        for data,plans in [(invoice(),{k:{1:plan,2:plan}}),(invoice(unit='796'),{k:{1:plan}}),
                (invoice().replace(b'643',b'840'),{k:{1:plan}}),
                (invoice().decode().replace('ПрТовРаб="1"','ПрТовРаб="2"').encode(),{k:{1:plan}})]:
            report=match(data,plans)
            self.assertEqual(report['compared'],0)
            self.assertTrue(report['lines'][0]['reason'])
            self.assertEqual(report['over'],'0.00')
