import React from 'react';

async function request(url, companyId, body) {
  const headers = companyId ? {'X-Company-Id':String(companyId), 'X-Company-Mode':'company'} : {};
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(url, {method:body?'POST':'GET', headers,
    body:body ? JSON.stringify(body) : undefined, cache:'no-store'});
  const result = await response.json();
  if (!response.ok) throw new Error(result.detail || 'Не удалось получить заявку');
  return result;
}

export function SupplierSignupStatus({API}) {
  const [row, setRow] = React.useState(null);
  const [buyerInn, setBuyer] = React.useState('');
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const url = API+'/supplier/registration-request';
  React.useEffect(()=>{
    let active = true;
    request(url).then(data=>{if(active) setRow(data);})
      .catch(()=>{if(active) setError('Не удалось загрузить статус заявки');});
    return ()=>{active=false;};
  },[url]);
  async function send() {
    setBusy(true);
    setError('');
    try { setRow(await request(url,null,{buyerInn})); }
    catch (e) {setError(e.message);}
    finally {setBusy(false);}
  }
  if (!row?.state) return error ? <p role="alert">{error}</p> : null;
  if (row.state==='approved') return <p role="status">Покупатель подтвердил привязку поставщика.</p>;
  if (row.state==='pending') return <p role="status">Заявка покупателю с ИНН {row.buyerInn} ожидает подтверждения. Доступ пока закрыт.</p>;
  return <fieldset>
    <legend>Привязка поставщика с ИНН {row.inn}</legend>
    {row.state==='declined' && <p>Покупатель отклонил заявку. Сверьте реквизиты.</p>}
    <label>ИНН покупателя <input inputMode="numeric" value={buyerInn} onChange={e=>setBuyer(e.target.value)}/></label>
    <p>Покупатель увидит ваше имя, почту, название и ИНН поставщика.</p>
    <button type="button" disabled={busy || !buyerInn.trim()} onClick={send}>Отправить заявку на привязку</button>
    {error && <p role="alert">{error}</p>}
  </fieldset>;
}

export function SupplierSignupReview({API, companyId, loadAll}) {
  const [items, setItems] = React.useState(null);
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [checked, setChecked] = React.useState(null);
  const url = API+'/suppliers/registration-requests';
  async function run(row, action) {
    if (busy) return;
    setBusy(true);
    setError('');
    setChecked(null);
    try {
      if (!row) {
        setItems((await request(url,companyId)).items);
        return;
      }
      await request(url,companyId,{id:row.id,revision:row.revision,companyId,action,cardId:row.cards?.[0]?.id ?? null});
      setItems(old=>old.filter(item=>item.id!==row.id));
      if (action==='approve') await loadAll?.();
    } catch (e) {setError(e.message);}
    finally {setBusy(false);}
  }
  return <section aria-label="Заявки поставщиков">
    <button type="button" disabled={busy} onClick={()=>run()}>Проверить заявки поставщиков</button>
    {error && <p role="alert">{error}</p>}
    {items?.length===0 && <p role="status">Новых заявок нет</p>}
    {items?.map(row=><fieldset key={row.id}>
      <legend>{row.supplierName} · ИНН {row.inn}</legend>
      <p>{row.name} · {row.email}</p>
      {row.cards?.length>1 ? <p>Несколько карточек с этим ИНН. Сначала сверьте каталог.</p> : <>
        <p>{row.cards?.length ? 'Привязать к карточке «'+row.cards[0].name+'»' : 'Создать карточку после проверки ИНН'}</p>
        <label><input type="checkbox" checked={checked===row.id} onChange={e=>setChecked(e.target.checked?row.id:null)}/>
          Проверил полномочия представителя и разрешаю доступ к данным этой карточки</label>
        <button type="button" disabled={busy || checked!==row.id} onClick={()=>run(row,'approve')}>Подтвердить привязку</button>
      </>}
      <button type="button" disabled={busy} onClick={()=>run(row,'decline')}>Отклонить заявку</button>
    </fieldset>)}
  </section>;
}
