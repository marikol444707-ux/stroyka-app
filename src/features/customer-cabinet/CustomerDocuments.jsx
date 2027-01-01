import React, {useState} from 'react';
import { companyStamp, useCompanyZone } from '../../utils/moscowTime';
import useCustomerCommands from './useCustomerCommands';
import CustomerFileSubmission from './CustomerFileSubmission';
import { customerProjectRecord } from './projectSelection';
import { customerRecordsScope } from './useCustomerRecordsLoader';

export function recordLoadIssue(state, kind, project, user) {
  const entry = state?.[kind];
  if (entry?.scope !== customerRecordsScope(user, project.companyId ?? project.company_id, project.id)) return 'Загрузка данных…';
  if (entry.status === 'error') return entry.error || 'Данные временно недоступны.';
  return entry.status === 'ready' ? '' : 'Загрузка данных…';
}

export function CustomerAttachment({ value, fileSrc, label = 'Открыть вложение', color }) {
  if (!value) return null;
  // External storage URLs must first be registered and published through the API.
  const safe = typeof value === 'string' && (/^\/tenant-files\/[1-9]\d*\/content$/.test(value)
    || /^\/uploads\/[^?#]+$/.test(value));
  return safe ? <a style={{color}} href={fileSrc(value)} target="_blank" rel="noopener noreferrer">{label}</a>
    : <p>Для вложения требуется защищённая ссылка. Обратитесь к подрядчику.</p>;
}

export default function CustomerDocuments(props) {
  return <DocumentLibrary key={customerRecordsScope(props.user, props.project.companyId ?? props.project.company_id, props.project.id)} {...props}/>;
}
function DocumentLibrary({ project, user, documents = [], letters = [], loadState, refresh, fileSrc, C, card, btnG }) {
  const zone = useCompanyZone();
  const [kindFilter, setKindFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState(null);
  const [signing, setSigning] = useState(null);
  const [success, setSuccess] = useState('');
  const [sent, setSent] = useState(new Set());
  const companyId = project.companyId ?? project.company_id;
  const command = useCustomerCommands({ scope: customerRecordsScope(user, companyId, project.id), companyId, refresh });
  const correction = draft?.correction;
  const canReplace = row => customerProjectRecord(row, project) && row.side === 'customer'
    && row.direction === 'incoming' && row.status !== 'Аннулировано' && row.correctionReason
    && row.canSubmitCorrection === true && !row.correctedByLetterId && !sent.has(row.id);
  let correctionIssue = '';
  if (correction) {
    correctionIssue = recordLoadIssue(loadState, 'letters', project, user);
    if (!correctionIssue && !letters.some(row => row.id === correction.id && canReplace(row)
        && row.correctionRequestedAt === correction.correctionRequestedAt && row.correctionReason === correction.correctionReason)) {
      correctionIssue = 'Запрос на исправление больше не актуален. Закройте форму и проверьте переписку.';
    }
  }
  function startDraft(original) {
    if (draft || command.blocked) return;
    setSuccess('');
    setDraft({ correction: original });
  }
  function submit(body) {
    if (correctionIssue) return;
    return command.run('/project-letters/customer-files', {
      method: 'POST', body,
      onSuccess: () => {
        if (correction) setSent(previous => new Set(previous).add(correction.id));
        setDraft(null);
        setSuccess(correction ? 'Исправленная версия отправлена. Старый файл сохранён в истории.'
          : 'Файл отправлен. Он доступен в переписке объекта.');
      },
    });
  }
  function submitSignedCopy(body) {
    if (!signing) return;
    return command.run('/project-documents/' + signing.id + '/customer-sign', {
      method: 'POST', body: { fileId: body.fileId },
      onSuccess: () => {
        setSigning(null);
        setSuccess('Подписанный КС передан. Он ждёт подтверждения директора.');
      },
    });
  }
  const query = search.trim().toLocaleLowerCase('ru-RU');
  const renderRows = (kind, rows) => {
    const issue = recordLoadIssue(loadState, kind, project, user);
    if (issue) return <p role="status">{issue}</p>;
    const visible = rows.filter(row => customerProjectRecord(row, project) && row.side === 'customer'
      && (row.docType !== 'Сверка смет' || row.signStatus === 'Подписан')
      && (!['Акт КС-2','Акт КС-3'].includes(row.docType)
        || (row.scanUrl && ['Не подписан','На подписи','Подписан'].includes(row.signStatus)))
      && row.signStatus !== 'Аннулирован' && row.status !== 'Аннулировано')
      .filter(row => kindFilter !== 'contracts' || ['Договор', 'Доп.соглашение'].includes(row.docType))
      .filter(row => !query || [row.docType, row.number, row.subject, row.body].filter(Boolean).join(' ').toLocaleLowerCase('ru-RU').includes(query));
    if (!visible.length) return <p style={{ color: C.textMuted }}>{query ? 'По вашему запросу ничего не найдено.' : kindFilter === 'contracts' ? 'Опубликованных договоров пока нет.' : kind === 'documents' ? 'Опубликованных документов пока нет.' : 'Писем по объекту пока нет.'}</p>;
    return visible.map(row => <article key={row.id} style={{ padding: '12px 0', borderBottom: `1px solid ${C.border}`, overflowWrap: 'anywhere' }}>
      <b>{kind === 'documents' ? [row.docType || 'Документ', row.number].filter(Boolean).join(' № ') : row.subject || 'Письмо'}</b>
      <p style={{ color: C.textSec, fontSize: 12 }}>{[kind === 'letters' ? (row.direction === 'incoming' ? 'От заказчика' : row.direction === 'outgoing' ? 'От компании' : '') : '', (row.docDate || row.letterDate) && companyStamp(row.docDate || row.letterDate, zone), row.signStatus || row.status].filter(Boolean).join(' · ')}</p>
      {kind === 'documents' && row.partySnapshot?.documentKind === 'customerWorkAct' &&
        <p style={{color:C.textSec,fontSize:12}}>
          {[row.partySnapshot.executor?.fullName,row.partySnapshot.customer?.fullName].filter(Boolean).join(' → ')}
          {row.partySnapshot.contractBasis?.number ? ` · договор № ${row.partySnapshot.contractBasis.number}` : ''}
        </p>}
      {kind === 'letters' && row.direction === 'outgoing' && row.deliveryStatus === 'sent' &&
        <div style={{color:C.success || C.primary || C.text}}>
          <p style={{fontWeight:700}}>Получено от {row.partySnapshot?.sender?.fullName || 'компании'}
            {row.publishedByName?` · отправил: ${row.publishedByName}`:''}</p>
          {row.partySnapshot?.recipient?.fullName &&
            <p style={{fontSize:12}}>Для {row.partySnapshot.recipient.fullName}
              {row.partySnapshot.sender?.inn?` · ИНН отправителя ${row.partySnapshot.sender.inn}`:''}</p>}
        </div>}
      {kind === 'letters' && row.replacesLetterId && <p style={{fontWeight:700,color:C.textSec}}>Исправленная версия</p>}
      {kind === 'letters' && row.correctionReason && <div style={{padding:12,margin:'8px 0',border:`1px solid ${C.warning || C.border}`,borderRadius:8}}>
        <b>Нужно исправить: {row.correctionReason}</b>
        {row.correctedByLetterId || sent.has(row.id)
          ? <p style={{margin:'6px 0 0'}}>Исправленная версия отправлена</p>
          : canReplace(row) ? <button type="button" style={{...btnG,marginTop:8}}
            disabled={Boolean(draft) || command.blocked} onClick={() => startDraft(row)}>Загрузить исправленный файл</button>
          : <p>{row.canSubmitCorrection === false ? 'Исправление может отправить автор исходного письма.'
            : 'Обновите документы, чтобы проверить возможность исправления.'}</p>}
      </div>}
      {kind === 'letters' && row.body && <p style={{ whiteSpace: 'pre-wrap' }}>{row.body}</p>}
      {row.scanUrl || row.fileUrl ? <CustomerAttachment value={row.scanUrl || row.fileUrl} fileSrc={fileSrc} color={C.primary || C.text} /> : kind === 'documents' && <p>Файл документа ещё не опубликован.</p>}
      {kind === 'documents' && !signing && ['Акт КС-2','Акт КС-3'].includes(row.docType) && row.signStatus !== 'Подписан' && row.scanUrl &&
        <button type="button" style={{...btnG,marginTop:8}} disabled={command.blocked || Boolean(signing)}
          onClick={() => { setSuccess(''); setSigning(row); }}>
          Передать подписанный КС
        </button>}
      {kind === 'documents' && ['Акт КС-2','Акт КС-3'].includes(row.docType) && row.signStatus === 'Подписан' && !row.partySnapshot &&
        <p role="status" style={{color:C.textSec}}>Подписанный КС передан. Ожидается подтверждение директора.</p>}
    </article>);
  };
  return <section style={{ ...card, padding: 20, marginBottom: 16 }} aria-label="Документы и письма">
    <h3 style={{ marginTop: 0 }}>Документы и письма</h3>
    {draft ? <CustomerFileSubmission project={project} C={C} btnG={btnG} correction={correction}
      correctionIssue={correctionIssue} blocked={command.blocked} onSubmit={submit} onClose={() => setDraft(null)}/>
      : signing ? <CustomerFileSubmission project={project} C={C} btnG={btnG} correction={null}
        prompt="Загрузите подписанный экземпляр КС. После передачи директор подтвердит обе подписи."
        submitLabel="Передать подписанный КС" correctionIssue="" blocked={command.blocked}
        onSubmit={submitSignedCopy} onClose={() => setSigning(null)}/>
      : <button type="button" style={btnG} disabled={command.blocked} onClick={() => startDraft(null)}>Отправить файл</button>}
    {command.error && <p role="alert">{command.error}</p>}
    {success && <p role="status">{success}</p>}
    <button type="button" style={btnG} onClick={() => refresh().catch(() => {})}>Обновить документы</button>
    <div role="group" aria-label="Вид документов" style={{display:'flex',gap:8,flexWrap:'wrap',margin:'16px 0'}}>
      {[['all','Все документы'],['contracts','Договоры'],['letters','Письма']].map(([value,label]) =>
        <button type="button" key={value} aria-pressed={kindFilter===value} onClick={()=>setKindFilter(value)}
          style={{...btnG,minHeight:44,border: `1px solid ${kindFilter===value ? C.primary || C.text : C.border}`,fontWeight:kindFilter===value ? 700 : 400}}>{label}</button>)}
    </div>
    <label style={{display:'block'}}>Поиск по номеру или названию
      <input type="search" value={search} onChange={event=>setSearch(event.target.value)}
        style={{display:'block',boxSizing:'border-box',width:'100%',minHeight:44,marginTop:8,padding:10,borderRadius:8,border:`1px solid ${C.border}`,background:C.bg,color:C.text}}/>
    </label>
    {kindFilter !== 'letters' && <><h4>{kindFilter==='contracts' ? 'Договоры и допсоглашения' : 'Документы объекта'}</h4>{renderRows('documents', documents)}</>}
    {kindFilter !== 'contracts' && <><h4>Переписка по объекту</h4>{renderRows('letters', letters)}</>}
  </section>;
}
