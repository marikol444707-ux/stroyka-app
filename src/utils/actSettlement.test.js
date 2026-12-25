import { actRegistryRow, actCashPaid, actAdvance, actRemaining } from './actSettlement';
import { buildMasterActDocContent } from './print/contractorActDocumentBuilders';

test('advance is separate from cash and deducted once in remaining and printed act',()=>{
  const act={id:1,status:'Подписан',totalAmount:10000,paidAmount:1000,advanceAmount:6000,remainingAmount:3000};
  expect(actCashPaid(act)).toBe(1000);expect(actAdvance(act)).toBe(6000);expect(actRemaining(act)).toBe(3000);
  expect(actRemaining({...act,remainingAmount:undefined})).toBe(3000);
  const node=document.createElement('div');node.innerHTML=buildMasterActDocContent(act);
  const row=[...node.querySelectorAll('tr')].find(r=>r.textContent.includes('Остаток к выплате:'));
  expect(row.lastElementChild.textContent.replace(/\s/g,'')).toBe('3000,00руб.');
  expect(node.textContent).toContain('Зачтён зарплатный аванс');
});

test('remaining excludes held amount once, release only increases availability',()=>{
  const act={status:'Подписан',totalAmount:10000,paidAmount:9500,retentionAmount:500,retentionReleased:0};
  expect(actRemaining(act)).toBe(0);
  expect(actRemaining({...act,retentionReleased:200})).toBe(200);
  expect(actRemaining({...act,retentionReleased:500})).toBe(500);
  expect(actRemaining({...act,remainingAmount:123})).toBe(123); // server is authoritative
});

test('server allocation for a tool is charged once alongside advance and guarantee',()=>{
  const act={id:1,status:'Подписан',totalAmount:10000,paidAmount:1000,advanceAmount:2000,retentionAmount:500,toolDeductionAmount:700};
  expect(actRemaining(act)).toBe(5800);
  const node=document.createElement('div');node.innerHTML=buildMasterActDocContent(act,{tools:[{masterName:undefined,issueType:'В счёт зарплаты',cost:9999}]});
  const row=[...node.querySelectorAll('tr')].find(r=>r.textContent.includes('Остаток к выплате:'));
  expect(row.lastElementChild.textContent.replace(/\s/g,'')).toBe('5800,00руб.');
});

test('control reports and void acts never leave a payable balance', () => {
  const act = {totalAmount:80,remainingAmount:80,paidAmount:0};
  expect(actRemaining({...act, sourceType:'daily_work'})).toBe(0);
  expect(actRemaining({...act, source_type:'daily_work'})).toBe(0);
  expect(actRemaining({...act, status:'Аннулирован'})).toBe(0);
  expect(actRemaining({...act, status:'Подписан'})).toBe(80);
});

test('draft settlement acts stay a plan and do not become confirmed debt', () => {
  const draft = {id:1, status:'Новый', totalAmount:80000, remainingAmount:80000, paidAmount:0};
  expect(actRemaining(draft)).toBe(0);
  expect(actRegistryRow(draft).slice(7)).toEqual([null,null,null,null,null,null,80000]);
  expect(actRemaining({...draft, status:'Проверен'})).toBe(0);
  expect(actRemaining({...draft, status:'Подписан'})).toBe(80000);
  expect(actRemaining({...draft, status:'Новый', scanUrl:'/signed.pdf'})).toBe(0);
});

test.each([{sourceType:'daily_work'}, {source_type:'daily_work'}, {status:'Аннулирован'}])(
  'reference records do not inflate pay or print payment details %j', marker => {
    const paid = {id:2, masterId:7, totalAmount:800, paidAmount:800, status:'Оплачен'};
    const record = {...paid, id:1, paidAmount:0, status:'Новый', ...marker};
    const rows = [record, paid].map(actRegistryRow);
    expect(rows[0][0]).toBe(record.status === 'Аннулирован' ? 'Акт №1' : 'Дневной отчёт №1');
    expect(rows[0].slice(7)).toEqual([null,null,null,null,null,null,800]);
    expect(rows[1].slice(7)).toEqual([800,800,0,0,0,0,null]);
    const html = buildMasterActDocContent(record, {masterProfiles:[{userId:7,bankAccount:'TEST-BANK'}]});
    expect(html).toContain(record.status === 'Аннулирован' ? 'Аннулирован' : 'ДНЕВНОЙ ОТЧЁТ № 1');
    expect(html).toContain('Стоимость работ справочно');
    expect(html).not.toMatch(/К выплате|Остаток|Оплачено по акту|начислено|TEST-BANK/);
    expect(buildMasterActDocContent(paid)).toContain('АКТ ВЫПОЛНЕННЫХ РАБОТ № 2');
  });
