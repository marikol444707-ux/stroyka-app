import {useLayoutEffect, useRef} from 'react';
import {privateStorageKey, RECORD_KEYS} from './privateBrowserStorage';

const finance = ['директор','бухгалтер'];
const weather = ['директор','зам_директора','главный_инженер','прораб'];
const field = ['мастер','бригадир','субподрядчик'];
const roleCanImport = (role,key) => (key==='weatherLog'?weather:key==='geoCheckins'?field:finance).includes(role);
const dictionary = x => x && typeof x==='object' && !Array.isArray(x);

export function legacyRecords(key, value, scope) {
  const valid = condition => { if (!condition) throw Error('Проверьте старые записи на этом устройстве'); };
  if (key==='weatherLog' || key==='geoCheckins') {
    valid(Array.isArray(value));
    return value.map(row=>{
      valid(dictionary(row) && (row.companyId==null || Number(row.companyId)===scope.companyId));
      if (key==='geoCheckins') {
        valid(Number(row.userId)===scope.userId);
        return {kind:'geo',userId:scope.userId,sourceId:row.id,lat:row.lat,lng:row.lng,
          projectId:row.projectId,time:row.time,date:row.date};
      }
      return {kind:'weather',projectId:row.projectId,projectName:row.projectName,date:row.date,
        condition:row.condition,temperature:row.temperature,windSpeed:row.windSpeed,notes:row.notes};
    });
  }
  valid(dictionary(value));
  const rows=[];
  for (const [month, entries] of Object.entries(value)) {
    valid(/^\d{4}-(0[1-9]|1[0-2])$/.test(month));
    if (key==='payrollExtras') {
      valid(Array.isArray(entries));
      if (entries.length) rows.push({kind:'extras',month,items:entries});
    } else {
      valid(dictionary(entries));
      for (const [staffId, fields] of Object.entries(entries)) {
        valid(dictionary(fields) && /^[1-9]\d*$/.test(staffId));
        for (const [kind,amount] of Object.entries(fields)) {
          valid(['bonus','deduct'].includes(kind));
          rows.push({kind,month,staffId:Number(staffId),value:amount});
        }
      }
    }
  }
  return rows;
}

// Only remove an unchanged, explicitly scoped snapshot after every row was acknowledged.
// The server treats an identical replay as a no-op and never overwrites conflicting values.
export async function migrateRecords(scope, send, storage, current) {
  let pending=RECORD_KEYS.some(key=>storage.getItem(key)!==null);
  for (const key of RECORD_KEYS) {
    if (!current()) return false;
    if (!roleCanImport(scope.role,key)) continue;
    try {
      const name=privateStorageKey(key,scope);
      const raw=storage.getItem(name);
      if (raw===null) continue;
      const rows=legacyRecords(key,JSON.parse(raw),scope);
      let complete=true;
      for (const row of rows) {
        if (!current()) return false;
        try { await send({...row,imported:true}); }
        catch (e) {
          complete=false;
          if (!e.status || e.status>=500 || e.status===401) break;
        }
      }
      if (complete && current() && storage.getItem(name)===raw) storage.removeItem(name);
      else pending=true;
    } catch { pending=true; }
  }
  return pending;
}

const recordKey = row => [row.kind,row.month,row.staffId].join('/');
export function partitionRecords(rows,companyId) {
  const salary={},extras={},weatherLog=[],geo=[],versions={};
  if(!Array.isArray(rows)) throw Error('Данные журнала не получены');
  for (const row of rows) {
    if(row.companyId!==companyId) throw Error('Не совпадает компания журнала');
    switch(row.kind) {
      case 'bonus':
      case 'deduct': {
        const month=salary[row.month] ||= {};
        const fields=month[row.staffId] ||= {};
        fields[row.kind]=row.value;
        fields[row.kind+'Revision']=row.revision;
        break;
      }
      case 'extras':
        // A dialog replaces the whole list. Keep the revision of the list the user actually saw.
        extras[row.month]={items:row.items,revision:row.revision};
        break;
      case 'weather': weatherLog.push(row); break;
      case 'geo': geo.push(row); break;
      default: throw Error('Неизвестный журнал');
    }
    if (['bonus','deduct'].includes(row.kind)) versions[recordKey(row)]=row.revision;
  }
  return {salary,extras,weatherLog,geo,versions};
}

export function useCompanyRecords(API, user, companyContext, state) {
  const companyId=Number(companyContext?.selectedCompanyId);
  const userId=Number(user?.id);
  const role=companyContext?.selectedCompany?.role || user?.role;
  const enabled=companyContext?.mode==='company' && !user?.supportDataSession && companyId>0 && userId>0
    && [...finance,...weather,...field].includes(role);
  const {setSalaryEdits,setPayrollExtras,setWeatherLog,setGeoCheckins}=state;
  const active=useRef(null);
  const token=[companyId,userId,role,enabled].join('/');
  useLayoutEffect(()=>{
    const session={token,ready:false,pending:false,versions:{}};
    active.current=session;
    const current=()=>active.current===session;
    const apply=rows=>{
      if(!current()) return;
      const data=partitionRecords(rows,companyId);
      session.versions=data.versions;
      setSalaryEdits(data.salary);
      setPayrollExtras(data.extras);
      setWeatherLog(data.weatherLog);
      setGeoCheckins(data.geo);
    };
    apply([]);
    setSalaryEdits(null);
    if(!enabled) return ()=>{active.current=null;};
    const headers={'Content-Type':'application/json','X-Company-Mode':'company','X-Company-Id':String(companyId)};
    const request=async body=>{
      if(!current()) throw Error('Сменился пользователь или компания');
      const res=await fetch(API+'/tb-journal/company-records',{method:body?'POST':'GET',headers,
        ...(body?{body:JSON.stringify({...body,companyId})}:{})});
      const result=await res.json();
      if(!res.ok) throw Object.assign(Error(typeof result?.detail==='string'?result.detail:'Ошибка сервера'),{status:res.status});
      if(body && (result?.companyId!==companyId || !result?.id || !result?.revision)) throw Error('Нет подтверждения записи');
      return result;
    };
    const load=async initial=>{
      if(session.pending) return;
      session.pending=true;
      try {
        if(initial) {
          let pending=true;
          try {pending=await migrateRecords({userId,companyId,role},request,window.localStorage,current);}
          catch { /* Storage is unavailable. Continue with the server copy. */ }
          if(pending && current()) window.alert('Не все старые записи удалось перенести. Записи без владельца и несовпадающие данные остались на устройстве. Сверьте их до очистки браузера.');
        }
        apply(await request());
        session.ready=true;
      } catch {
        session.ready=false;
        if(current()) setSalaryEdits(null);
        if(current()) window.alert('Не удалось обновить журнал компании. Проверьте соединение, затем обновите страницу.');
      } finally {session.pending=false;}
    };
    session.save=async body=>{
      if(!current()) return false;
      if(session.pending || !session.ready) {
        window.alert('Дождитесь загрузки журнала компании и повторите действие.');
        return false;
      }
      session.pending=true;
      let confirmed=false;
      try {
        await request({...body,revision:body.revision ?? session.versions[recordKey(body)] ?? 0});
        confirmed=true;
        apply(await request());
        return current();
      } catch(e) {
        if(!current()) return false;
        if(confirmed || !e.status) {
          session.ready=false;
          setSalaryEdits(null);
        }
        window.alert(confirmed?'Запись сохранена. Обновите страницу, чтобы увидеть новые данные.':
          e.status?e.message:'Нет подтверждения записи. Проверьте данные на сервере перед повтором.');
        return confirmed;
      } finally {session.pending=false;}
    };
    const refresh=()=>load(false);
    load(true);
    window.addEventListener('focus',refresh);
    return ()=>{active.current=null;window.removeEventListener('focus',refresh);};
  },[API,companyId,userId,role,enabled,token,setSalaryEdits,setPayrollExtras,setWeatherLog,setGeoCheckins]);
  return body=>{
    if(!enabled || active.current?.token!==token) {
      window.alert('Выберите компанию с правами записи.');
      return false;
    }
    return active.current.save(body);
  };
}
