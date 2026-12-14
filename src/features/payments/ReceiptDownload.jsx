import React,{useState} from 'react';
import {API} from '../../api';

export default function ReceiptDownload({companyId,receipt}) {
  const [notice,setNotice]=useState('');
  if (!Number.isSafeInteger(receipt?.fileId) || !(Number(companyId)>0)) return null;
  const download=async()=>{
    setNotice('Загрузка…');
    try {
      const response=await fetch(API+'/tenant-files/'+receipt.fileId+'/content',{
        headers:{'X-Company-Id':String(companyId),'X-Company-Mode':'company'},
      });
      if (!response.ok) throw Error();
      const file=await response.blob();
      const url=URL.createObjectURL(file);
      const link=document.createElement('a');
      link.href=url;
      link.download='NPD-'+receipt.fileId+({'application/pdf':'.pdf','image/png':'.png','image/jpeg':'.jpg'}[file.type]||'');
      try {link.click();} finally {setTimeout(()=>URL.revokeObjectURL(url),30000);}
      setNotice('');
    } catch {setNotice('Не удалось скачать чек');}
  };
  return <span><button type="button" disabled={notice==='Загрузка…'} onClick={download}>Скачать чек</button>
    {notice && <span role="status">{notice}</span>}</span>;
}
