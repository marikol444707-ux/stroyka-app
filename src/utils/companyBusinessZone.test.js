import {companyBusinessZone,businessDate} from './moscowTime';
test('only the exact selected company chooses the calendar',()=>{
 const profile={companyId:2,timeZone:'Asia/Omsk'};
 const timestamp=new Date('2026-12-28T19:00:00Z');
 expect(businessDate(timestamp,companyBusinessZone('2',profile))).toBe('2026-12-29');
 expect(businessDate(timestamp,companyBusinessZone(1,profile))).toBe('2026-12-28');
 expect(companyBusinessZone(null,profile)).toBe('Europe/Moscow');
 expect(companyBusinessZone(2,{...profile,timeZone:'invalid zone'})).toBe('Europe/Moscow');
 expect(companyBusinessZone(2,{})).toBe('Europe/Moscow');
});
