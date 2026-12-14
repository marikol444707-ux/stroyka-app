import {renderHook, waitFor} from '@testing-library/react';
import {useMaxAlerts} from './useMaxAlerts';
import {notificationPageForType} from '../../utils/notificationUtils';

test.each(['директор','зам_директора'])('%s одна просроченная попытка, никакой автоматической отправки или показа в чужой компании',async(initialProps)=>{
  const original=global.fetch;
  global.fetch=jest.fn(async()=>({ok:true,json:async()=>({items:[{id:9,version:'t',overdue:true},{id:5,overdue:false}]})}));
  try {
    const {result,rerender}=renderHook(role=>useMaxAlerts('',{id:1,role},{mode:'company',selectedCompanyId:2}),{initialProps});
    await waitFor(()=>expect(result.current).toHaveLength(1));
    expect(notificationPageForType(result.current[0].type)).toBe('settings');
    expect(result.current[0].text).toContain('№9');
    rerender('прораб');
    expect(result.current).toEqual([]);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.fetch.mock.calls[0][1].method).toBe('GET');
  } finally {global.fetch=original;}
});
