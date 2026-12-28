import { buildTimesheetDraft } from './timesheetDraft';
const profile={companyId:2,fullName:'<ООО>',okpo:'12345678'};
const staff=[{id:5,companyId:2,name:'<Анна>',role:'Рабочий'},{id:6,companyId:2,name:'Уволен',firedDate:'2023-01-01'}];
const mark={staffId:5,day:'2024-02-29',month:'2024-02'};
const args={form:'Т-12',companyId:2,month:'2024-02',profile,staff,marks:[mark,mark]};
test('leap date, escaped text, duplicate marks count once, no payroll fabrication',()=>{
  const text=buildTimesheetDraft(args);
  expect(text).toContain('&lt;Анна&gt;');
  expect(text).not.toContain('Уволен');
  expect(text.match(/✓/g)).toHaveLength(2); // legend and one data mark
  expect(text).toContain('<th>29</th>');
  expect(text).not.toContain('<th>30</th>');
  expect(text).toContain('Раздел 2.');
  expect(text).toContain('Не заполнен');
});
test.each([{profile:{...profile,companyId:3}},{marks:[{...mark,day:'2024-03-01'}]},{marks:[{...mark,staffId:9}]}])('rejects inconsistent source %p',patch=>{
  expect(()=>buildTimesheetDraft({...args,...patch})).toThrow();
});
