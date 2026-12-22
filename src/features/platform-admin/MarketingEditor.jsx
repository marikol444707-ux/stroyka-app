import { confirmAction } from '../../utils/actionDialogs';
import { useCallback, useEffect, useRef, useState } from 'react';
import { sections } from './sectionCatalog';
import MarketingPartners from './MarketingPartners';
import MarketingPilot from './MarketingPilot';
import MarketingAssistant from './MarketingAssistant';
import './MarketingEditor.css';

const root = '/system/marketing/drafts';
const empty = {
  name:'', title:'', description:'', conditions:'', button:'Узнать условия', theme:'pine',
  topic:'jev_procurement', advertiser:'', photo:'', logo:'',
};
const topics = [...sections, ['partner','Партнёрская реклама']];
const themeNames = {pine:'Хвойный', blue:'Индиго', clay:'Терракота'};
const dateLabel = date => new Date(date).toLocaleString('ru-RU', {dateStyle:'short', timeStyle:'short'});

async function resize(file, logo) {
  if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 4*1024*1024) {
    throw new Error('Выберите JPG, PNG или WebP до 4 МБ.');
  }
  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(1, (logo ? 240 : 1200) / image.width, (logo ? 240 : 900) / image.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width*scale));
    canvas.height = Math.max(1, Math.round(image.height*scale));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL(logo ? 'image/png' : 'image/jpeg', .83);
    if (url.length > (logo ? 140000 : 650000)) throw new Error('Уменьшите изображение.');
    return url;
  } finally {
    image.close();
  }
}

function Preview({data}) {
  const [phone, setPhone] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [destination, setDestination] = useState(false);
  const partner = data.topic === 'partner';
  const name = topics.find(([code])=>code === data.topic)?.[1];
  return <section className="mk-card mk-preview" aria-label="Предпросмотр баннера">
    <div className="mk-row">
      <h3>Глазами клиента</h3>
      <div className="mk-actions">{['ПК','Телефон'].map((label,i)=>
        <button type="button" key={label} aria-pressed={phone === !!i} onClick={()=>setPhone(!!i)}>{label}</button>)}</div>
    </div>
    <div className="mk-stage">
      {hidden ? <button type="button" onClick={()=>setHidden(false)}>Вернуть баннер</button>
        : <div className={'mk-banner mk-' + data.theme + (phone ? ' mk-mobile' : '')}>
          {data.photo && <img className="mk-photo" src={data.photo} alt="" />}
          <button  title="Скрыть баннер" type="button" className="mk-close" onClick={()=>setHidden(true)} aria-label="Скрыть баннер">×</button>
          {data.logo && <img className="mk-logo" src={data.logo} alt="Логотип"/>}
          <small>Реклама · {partner ? data.advertiser || 'Партнёр' : 'Стройка'} · макет</small>
          <strong>{data.title || 'Заголовок предложения'}</strong>
          <p>{data.description || 'Здесь появится описание'}</p>
          {data.conditions && <p><b>{data.conditions}</b></p>}
          <button type="button" onClick={()=>setDestination(true)}>{data.button || 'Кнопка'}</button>
        </div>}
    </div>
    {destination && <p role="status">{partner ? 'Запрос партнёру' : 'Обсуждение услуги «'+name+'»'}. Это пример. Заявка не отправлена.</p>}
    <p>Предпросмотр не подключает услуги и не передаёт данные клиентов.</p>
  </section>;
}

export default function MarketingEditor({sendJson, dirtyRef, pilot=false}) {
  const [session,setSession] = useState(0);
  const [partnersEnabled,setPartnersEnabled]=useState(false);
  const [aiAvailable,setAiAvailable] = useState(false);
  const [items, setItems] = useState([]);
  const [offset, setOffset] = useState(0);
  const [more, setMore] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [listError, setListError] = useState(false);
  const [data, setData] = useState(empty);
  const [head, setHead] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [dirty, setDirty] = useState(false);
  const key = useRef(null);
  const lock = useRef(false);
  const current = head?.version || 0;
  const partner = data.topic === 'partner';

  useEffect(()=>{
    let active = true;
    setListError(false);
    sendJson(root+'?offset='+offset).then(async response=>{
      if (!response.ok) throw new Error();
      const page = await response.json();
      if (active) {
        setAiAvailable(!!page.aiAvailable);
        setPartnersEnabled(page.partnersEnabled===true);
        setItems(page.items);
        setMore(page.more);
      }
    }).catch(()=>{ if (active) setListError(true); });
    return ()=>{active=false;};
  }, [sendJson, offset, refresh]);

  useEffect(()=>{
    if (dirtyRef) dirtyRef.current=dirty;
    if (!dirty) return;
    const warn = e => { e.preventDefault(); e.returnValue=''; };
    window.addEventListener('beforeunload',warn);
    return ()=>{ if (dirtyRef) dirtyRef.current=false; window.removeEventListener('beforeunload',warn); };
  },[dirty,dirtyRef]);

  const run = useCallback(async task=>{
    if (lock.current) return;
    lock.current=true;
    setBusy(true);
    setMessage('');
    setError('');
    try { await task(); }
    catch (e) { setError(e instanceof TypeError ? 'Нет связи. Обновите список перед повтором.' : e.message); }
    finally { setBusy(false); lock.current=false; }
  },[]);
  function change(patch) {
    setData(old=>({...old,...patch}));
    setDirty(true);
    setMessage('');
  }
  async function canLeave() {
    return !dirty || (await confirmAction('Отменить несохранённые изменения?'));
  }
  function accept(item) {
    setSession(n=>n+1);
    key.current=item?.id || null;
    setHead(item);
    setViewing(item?.version || null);
    setData(item?.content || empty);
    setDirty(false);
    setConflict(false);
    setMessage('');
    setError('');
  }
  async function open(id, version) {
    if (!await canLeave()) return;
    run(async()=>{
      const response = await sendJson(root+'/'+id+(version ? '?version='+version : ''));
      if (!response.ok) throw new Error('Не удалось открыть черновик. Обновите список.');
      const item = await response.json();
      if (item.id !== id || (version && item.version !== version)) throw new Error('Версия не совпала.');
      if (!version) accept(item);
      else {
        setSession(n=>n+1);
        setViewing(version);
        setData(item.content);
        setDirty(false);
        setMessage('Открыта версия '+version+' от '+dateLabel(item.savedAt)+'. Сохранение создаст новую версию.');
      }
    });
  }
  function reuseAsset(item,kind) {
    run(async()=>{
      const r=await sendJson(root+'/'+item.id+'?version='+item.version);
      if(!r.ok)throw new Error('Версия недоступна. Обновите список.');
      const version=await r.json();
      const source=version.content;
      if(version.id!==item.id || version.version!==item.version || !source?.[kind])
        throw new Error('В этой версии нет выбранного материала.');
      if(source.topic==='partner' || partner){
        if(source.topic!==data.topic || !data.advertiser.trim() || source.advertiser!==data.advertiser)
          throw new Error('Используйте материалы того же рекламодателя.');
      }
      if((await confirmAction('Права на использование подтверждены? Будет заменено только выбранное изображение.')))
        change({[kind]:source[kind]});
    });
  }
  function save(copy=false) {
    if (!data.name.trim()) {setError('Введите название черновика.');return;}
    run(async()=>{
      if (!key.current) key.current=window.crypto.randomUUID();
      const id = copy ? window.crypto.randomUUID() : key.current;
      const version = copy ? 0 : current;
      const response=await sendJson(root+'/'+id,{method:'PUT',body:JSON.stringify({version,content:data})});
      const item=await response.json().catch(()=>null);
      if (response.status===409) setConflict(true);
      if (!response.ok || item?.id!==id || !item?.version) {
        throw new Error(typeof item?.detail==='string' ? item.detail : 'Сохранение не подтверждено. Обновите список.');
      }
      accept(item);
      setMessage('Сохранено · версия '+item.version);
      setOffset(0);
      setRefresh(i=>i+1);
    });
  }
  function field(label, name, maxLength, multiline=false) {
    const Input=multiline ? 'textarea' : 'input';
    return <label>{label}<Input maxLength={maxLength} value={data[name]} onChange={e=>change({[name]:e.target.value})}/></label>;
  }
  function imageField(name,label) {
    return <div>
      <label>{label}<input type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{
        const f=e.target.files[0];
        e.target.value='';
        if (f) run(async()=>change({[name]:await resize(f,name==='logo')}));
      }}/></label>
      {data[name] && <button type="button" onClick={()=>change({[name]:''})}>Убрать {label.toLowerCase()}</button>}
    </div>;
  }
  return <section className="mk-editor" aria-label="Маркетинг">
    <div className="mk-row">
      <div><h2>Маркетинг</h2><p>{pilot?'Тестовые показы только в учебных компаниях.':'Личные черновики. Показ клиентам отключён.'}</p></div>
      <button type="button" disabled={busy} onClick={async ()=>{if(await canLeave())accept(null);}}>＋ Новый баннер</button>
    </div>
    <div className="mk-actions">
      <label>Мои баннеры
        <select value={items.some(x=>x.id===head?.id) ? head.id : ''} disabled={busy}
          onChange={e=>{if(e.target.value)open(e.target.value);}}>
          <option value="">{head?.content.name || 'Выбрать черновик'}</option>
          {items.map(x=><option key={x.id} value={x.id}>{x.name} · v{x.version} · {dateLabel(x.savedAt)}</option>)}
        </select>
      </label>
      {offset>0 && <button onClick={()=>setOffset(offset-25)}>Назад</button>}
      {more && <button onClick={()=>setOffset(offset+25)}>Далее</button>}
      <button type="button" onClick={()=>setRefresh(i=>i+1)}>Обновить список</button>
    </div>
    {listError && <p role="alert">Список не загрузился. Повторите обновление.</p>}
    <div className="mk-columns">
      <fieldset className="mk-card" disabled={busy}>
        <h3>Содержание</h3>
        {field('Название черновика','name',95)}
        <label>Что предлагаем
          <select value={data.topic} onChange={e=>change({topic:e.target.value,advertiser:''})}>
            {topics.map(([code,name])=><option key={code} value={code}>{name}</option>)}
          </select>
        </label>
        {partner && field('Рекламодатель','advertiser',70)}
        {aiAvailable && <MarketingAssistant key={session} sendJson={sendJson} data={data} change={change}/>}
        {field('Заголовок','title',60)}
        {field('Описание','description',115,true)}
        {field('Точные условия и срок','conditions',65)}
        {field('Текст кнопки','button',26)}
        <h3>Оформление</h3>
        <div className="mk-actions">{Object.entries(themeNames).map(([code,label])=>
          <button key={code} type="button" aria-pressed={code===data.theme} onClick={()=>change({theme:code})}>{label}</button>)}
        </div>
        {!!items.length && <details>
          <summary>Мои материалы из сохранённых баннеров</summary>
          <p>Проверьте права на весь новый срок. Текст и условия останутся без изменений.</p>
          {items.filter(item=>item.hasPhoto || item.hasLogo).map(item=><div className="mk-actions" key={item.id}>
            <span>{item.name} · v{item.version}</span>
            {item.hasPhoto && <button type="button" onClick={()=>reuseAsset(item,'photo')}>Взять фон</button>}
            {item.hasLogo && <button type="button" onClick={()=>reuseAsset(item,'logo')}>Взять логотип</button>}
          </div>)}
          {!items.some(item=>item.hasPhoto || item.hasLogo) && <p>На этой странице нет изображений.</p>}
        </details>}
        {imageField('photo','Фон')}
        {imageField('logo','Логотип')}
        <p>JPG, PNG или WebP до 4 МБ. Выбирайте материалы, разрешённые для рекламы.</p>
      </fieldset>
      <div className="mk-side">
        <Preview data={data} key={head?.id || 'new'}/>
        <section className="mk-card" aria-label="Сохранение и версии">
          {head && <div className="mk-actions">
            <b>Версия {viewing} из {current}</b>
            {viewing>1 && <button disabled={busy} onClick={()=>open(head.id,viewing-1)}>Предыдущая</button>}
            {viewing<current && <button disabled={busy} onClick={()=>open(head.id,viewing+1)}>Следующая</button>}
          </div>}
          {message && <p role="status">{message}</p>}
          {error && <p role="alert">{error}</p>}
          {dirty && <p>Есть несохранённые изменения</p>}
          <div className="mk-actions">
            <button type="button" className="mk-save" disabled={busy||conflict||(!dirty&&viewing===current)}
              onClick={()=>save()}>{busy?'Подождите…':viewing && viewing<current?'Восстановить новой версией':'Сохранить черновик'}</button>
            {(head || conflict) && <button disabled={busy} onClick={()=>save(true)}>Сохранить копию</button>}
            {conflict && <button disabled={busy} onClick={()=>open(head?.id || key.current)}>Загрузить актуальную</button>}
          </div>
        </section>
      </div>
    </div>
    {partnersEnabled && <MarketingPartners sendJson={sendJson} head={head} locked={busy || dirty || viewing!==current}/>}
    {pilot && <MarketingPilot sendJson={sendJson} head={head} locked={busy || dirty || viewing!==current}/>}
  </section>;
}
