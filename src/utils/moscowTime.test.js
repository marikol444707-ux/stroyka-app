import {moscowTime,warehouseStamp} from './moscowTime';
import {loadAuditPages} from '../components/ActivityLogPage';
test('warehouse server time crosses midnight once, dates without a time are stable',()=>{
 expect(warehouseStamp({dateTime:'13.12.2026, 23:40'})).toContain('14.12.2026 02:40');
 expect(moscowTime('2026-12-14T00:26Z')).toContain('03:26');
 expect(moscowTime('2026-12-14T00:26Z',false,'Asia/Omsk')).toContain('06:26');
 expect(moscowTime('2026-12-14')).toBe('14.12.2026');
});
test('audit export retrieves all matching pages and rejects an interrupted export',async()=>{
 const first=Array.from({length:300},(_,i)=>({id:301-i,action:'update'}));
 const get=jest.fn(async url=>({ok:true,json:async()=>url.includes('offset=300')?[{id:1}]:first}));
 expect(await loadAuditPages({action:'update'},get)).toHaveLength(301);
 expect(get.mock.calls[1][0]).toContain('action=update');
 await expect(loadAuditPages({},async()=>({ok:false}))).rejects.toThrow();
});
