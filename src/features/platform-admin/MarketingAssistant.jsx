import { useEffect, useRef, useState } from 'react';

const root = '/system/marketing/ai';
const fields = {name:'Название', title:'Заголовок', description:'Описание', button:'Кнопка'};
const money = n => (n / 100).toLocaleString('ru-RU',{minimumFractionDigits:2})+'\u00a0₽';
const unresolved = job => ['pending','unknown'].includes(job?.status);

export default function MarketingAssistant({sendJson, data, change}) {
  const [open,setOpen] = useState(false);
  const [config,setConfig] = useState(null);
  const [topic,setTopic] = useState('');
  const [tone,setTone] = useState('Деловой');
  const [background,setBackground] = useState('');
  const [pinned,setPinned] = useState({});
  const [undo,setUndo] = useState(null);
  const [job,setJob] = useState(null);
  const [copy,setCopy] = useState(null);
  const [picture,setPicture] = useState(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const lock = useRef(false);
  const latest = useRef(data);
  useEffect(()=>{latest.current=data;},[data]);

  async function run(task) {
    if (lock.current) return;
    lock.current=true;
    setBusy(true);
    setError('');
    try { await task(); }
    catch (err) { setError(err.message); }
    finally { lock.current=false; setBusy(false); }
  }
  function refresh() {
    run(async()=>{
      const response=await sendJson(root);
      if (!response.ok) {
        setConfig(null);
        throw new Error('Генерация недоступна. Вы можете заполнить баннер вручную.');
      }
      const options=await response.json();
      setConfig(options);
      setJob(options.last);
    });
  }
  function request(kind, check=false) {
    run(async()=>{
      const id=check ? job.id : window.crypto.randomUUID();
      const before=data;
      const payload={kind, brief:kind==='copy'?topic:background, tone, reserveKop:config[kind]};
      const uncertain='Нет подтверждения. Проверьте операцию без повторной оплаты.';
      let response, item;
      try {
        response=await sendJson(root+'/'+id,check ? {method:'GET'} : {method:'PUT',body:JSON.stringify(payload)});
        item=await response.json();
      } catch {
        setJob({id,kind,status:'unknown'});
        throw new Error(uncertain);
      }
      if (response.status>=500 || (response.ok && item?.id!==id)) {
        setJob({id,kind,status:'unknown'});
        throw new Error(uncertain);
      }
      if (!response.ok) throw new Error(typeof item?.detail==='string'?item.detail:'Обновите условия и проверьте последнюю операцию.');
      setJob(item);
      if (item.status==='ready') {
        const result={...item.result,before:check ? null : before};
        if (kind==='copy') {
          const changed=Object.keys(fields).filter(k=>before[k]!==latest.current[k]);
          setPinned(old=>({...old,...Object.fromEntries(changed.map(k=>[k,true]))}));
          setCopy(result);
        } else setPicture(result);
      }
    });
  }
  function apply(patch) {
    const restore=Object.fromEntries(Object.keys(patch).map(k=>[k,data[k]]));
    setUndo({patch,restore});
    change(patch);
  }
  function revert() {
    // A later manual correction always wins over undo.
    const restore=Object.fromEntries(Object.entries(undo.restore).filter(([k])=>data[k]===undo.patch[k]));
    if (Object.keys(restore).length) change(restore);
    setUndo(null);
  }
  function generate(kind, label, brief) {
    return <button type="button" className="mk-save"
      disabled={busy || unresolved(job) || !brief.trim() || config[kind]>config.task}
      onClick={()=>request(kind)}>{label} · резерв {money(config[kind])}</button>;
  }
  const keep=k=>!!pinned[k];
  const editable=Object.keys(fields).filter(k=>!keep(k));
  return <section className="mk-ai" aria-label="Помощник редактора">
    <button type="button" aria-expanded={open} onClick={()=>{
      if (!open && !config) refresh();
      setOpen(!open);
    }}>Идеи и фон с ИИ {open?'−':'+'}</button>
    {open && <>
      <p>Яндекс получит только задание и выбранный тон. Введите публичное описание без цен, дат, контактов и данных клиентов. Точные условия останутся в баннере.</p>
      {busy && <p role="status">Ждём ответ… Можно продолжать ручную правку.</p>}
      {error && <p role="alert">{error}</p>}
      <div className="mk-actions">
        <button type="button" onClick={refresh} disabled={busy}>Обновить условия</button>
        {config && job && <button type="button" disabled={busy} onClick={()=>request(job.kind,true)}>
          {unresolved(job)?'Проверить операцию':'Открыть последний результат'}
        </button>}
        {undo && <button type="button" onClick={revert}>Отменить вставку</button>}
      </div>
      {config && <>
        {job && <small>Операция {job.id}{job.estimateKop!=null?' · расчёт '+money(job.estimateKop):''}</small>}
        {job?.status==='pending' && <p>Запрос уже принят. Проверьте результат позже.</p>}
        {job?.status==='unknown' && <p>Расход не подтверждён. Резерв удерживается до сверки. Новый запрос заблокирован.</p>}
        {job?.status==='rejected' && <p role="alert">Ответ не прошёл проверку. Запрос мог быть оплачен.</p>}
        {Math.max(config.copy,config.image)>config.task && <p>Резерв сверх лимита {money(config.task)} недоступен.</p>}
        <label>Тема для ИИ<input maxLength={160} value={topic} placeholder="Например, доставка бетона на объект"
          onChange={e=>setTopic(e.target.value)}/></label>
        <div className="mk-actions">
          <label>Тон<select value={tone} onChange={e=>setTone(e.target.value)}>
            {config.tones.map(t=><option key={t}>{t}</option>)}
          </select></label>
          {generate('copy','Предложить три варианта',topic)}
        </div>
        {copy && <>
          <p>Проверьте факты перед вставкой. Закрепите поля, которые нужно сохранить.</p>
          <div className="mk-actions">{Object.entries(fields).map(([key,label])=>
            <button type="button" key={key} aria-pressed={keep(key)} onClick={()=>setPinned({...pinned,[key]:!keep(key)})}>
              {keep(key)?'✓ ':''}{label}</button>)}</div>
          {copy.before!==data && <p role="status">Сравните результат с текущей версией. Текст не заменён автоматически.</p>}
          {copy.variants.map((v,i)=><article key={i}>
            <small>{v.name}</small>
            <strong>{v.title}</strong><p>{v.description}</p>
            <span>Кнопка «{v.button}»</span>
            <p>Фон · {v.background}</p>
            <div className="mk-actions">
              <button type="button" disabled={!editable.length} onClick={()=>apply(Object.fromEntries(editable.map(k=>[k,v[k]])))}>
                Вставить вариант {i+1}</button>
              <button type="button" onClick={()=>setBackground(v.background)}>Взять идею фона</button>
            </div>
          </article>)}
        </>}
        <label>Сюжет фона<textarea value={background} maxLength={260} placeholder="Бетономешалка на стройке"
          onChange={e=>setBackground(e.target.value)}/></label>
        <div className="mk-actions">{generate('image','Создать один фон',background)}</div>
        {picture && <article>
          <img src={picture.photo} alt="Предложенный фон"/>
          {picture.before?.photo!==data.photo && <p>Сравните с текущим фоном перед заменой.</p>}
          <button type="button" onClick={()=>apply({photo:picture.photo})}>Вставить фон</button>
        </article>}
      </>}
    </>}
  </section>;
}
