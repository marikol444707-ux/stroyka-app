import CustomerReconciliationPanel from '../features/accounting/CustomerReconciliationPanel';
import VatBookPanel from './VatBookPanel';
import CustomerSalesDraftPanel from '../features/accounting/CustomerSalesDraftPanel';
import SignedKsOriginalsPanel from '../features/documents/SignedKsOriginalsPanel';
import M2DraftPanel from '../features/accounting/M2DraftPanel';
import { API } from '../api';
import React, { useState } from 'react';
import {statementToday} from '../utils/print/signedStatements';
import {journalRowMatchesProject} from '../features/work-journal/journalProjectMatch';
import { Eye, FileText } from 'lucide-react';
import { estimateHasLoadedSections, estimateKind } from '../utils/estimateUtils';
import { materialPlanProof } from '../utils/materialPlanProof';
import { sameStoredProjectOwner, uniqueStoredProjectForName } from '../features/estimates/projectEstimateOwnership';
import { contractsForProject } from '../features/projects/projectContractScope';
import { expenseBasis, financeRowMatchesProject, portfolioTotals, projectProfit } from '../utils/projectEconomyUtils';
import { isDirectObjectExpense, projectPaymentCostBesideDirectExpenses } from '../utils/projectPaymentUtils';
import { accountableOutflow, formatRub } from '../utils/formatMoney';
import { actLabel, isDailyReport } from '../utils/actSettlement';

async function readPrintProfile(companyId, signal) {
  if (!Number.isSafeInteger(companyId) || companyId <= 0) throw new Error('company');
  const response = await fetch(API + '/company-requisites', {
    headers:{'X-Company-Mode':'company','X-Company-Id':String(companyId)}, signal, cache:'no-store',
  });
  if (!response.ok) throw new Error('profile unavailable');
  const profile = await response.json();
  if (Number(profile?.companyId) !== companyId
      || !String(profile?.fullName || profile?.shortName || '').trim()
      || !/^\d{10}(?:\d{2})?$/.test(String(profile?.inn || '').trim())) throw new Error('profile incomplete');
  return profile;
}

const DOC_GROUPS = [
  ['Объект и приёмка', [['Паспорт','Паспорт объекта'],['КС-2','Подписанные акты'],['КС-3','Подписанные справки'],['КС-11','Приёмка объекта'],['КС-14','Приёмочная комиссия']]],
  ['Материалы и учёт', [['М-29','Расход материалов'],['М-2','Доверенность'],['М-8','Лимитно-заборная карта'],['📦 Потребность','Потребность в материалах']]],
  ['Исполнительные документы', [['ЖПР','Журнал производства работ'],['АОСК','Ответственные конструкции'],['ИГД','Исполнительная геодезия'],['📦 Пакет','Комплект исполнительной документации']]],
  ['Журналы работ', [['🔥 Свар','Сварочные работы'],['🧱 Бет','Бетонные работы'],['⚙️ Монт','Монтаж'],['🛡 АКЗ','Антикоррозионная защита'],['❄️ Изол','Изоляция'],['⛓ Свай','Свайные работы']]],
];

export default function AccountingDocumentsPanel({
  C,
  card,
  btnO,
  btnG,
  btnB,
  canSeeProfit=true,
  materialPlanPricesHidden=false,
  accountingDocProject,
  setAccountingDocProject,
  projects,
  projectPayments, expByCategory, estimatesList,
  manualExpenses,
  projectPlanDone,
  ownExpenses,
  accountablePayments,
  supplierInvoices,
  brigadeContracts,
  materialControlSummaryForProject,
  loadEstimateDetails,
  activeEstimatesForProject,
  invoices,
  warehouseInvoiceEstimateControl,
  badge,
  showPreview,
  buildPassportContent,
  showStatement,
  statementCompanyId, fileSrc,
  buildJPRContent,
  buildM29Content,
  buildAOSKContent,
  buildKS11Content,
  buildKS14Content,
  buildIGDContent,
  buildExecPackageContent,
  vatCompanyId, vatScope, buildVATBookContent,
  suppliers,
  staff = [],
  buildM2Content,
  buildM8Content,
  buildMaterialRequirementContent,
  buildSpecJournalContent,
  interimActs,
  buildActContent,
}) {
  const [journalError, setJournalError] = useState(null);
  const selectedProject = uniqueStoredProjectForName(projects, accountingDocProject);
  const scope = selectedProject && [selectedProject.companyId ?? selectedProject.company_id,selectedProject.id].join('/');
  const pendingEstimateDetails = React.useMemo(() => (estimatesList || []).filter(estimate => (
    selectedProject
    && sameStoredProjectOwner(selectedProject, estimate)
    && estimate.status === 'Активная'
    && !estimate.isTemplate
    && ['Заказчик','Материалы'].includes(estimateKind(estimate))
    && (estimate.sectionsLoaded === false || !estimateHasLoadedSections(estimate) || !Array.isArray(estimate.sections))
  )), [estimatesList, selectedProject]);
  const [planRetry, setPlanRetry] = useState(0);
  const [planLoad, setPlanLoad] = useState(null);
  const detailLoader = React.useRef(loadEstimateDetails);
  React.useLayoutEffect(() => { detailLoader.current = loadEstimateDetails; }, [loadEstimateDetails]);
  // The runtime recreates the loader on render. Start only for a new plan
  // snapshot or an explicit retry, and invalidate synchronously on scope change.
  React.useLayoutEffect(() => {
    if (!pendingEstimateDetails.length || typeof detailLoader.current !== 'function') return undefined;
    let active = true;
    const loader = detailLoader.current;
    const update = phase => {
      if (active) setPlanLoad({pending:pendingEstimateDetails, scope, vatScope, phase});
    };
    update('loading');
    Promise.resolve().then(() => active && loader(pendingEstimateDetails, () => active, {materialReconciliation: true}))
      .then(() => update('waiting'), () => update('error'));
    return () => { active = false; };
  }, [pendingEstimateDetails, scope, vatScope, planRetry]);

  const [statement, setStatement] = useState({});
  const statementScope = scope && Number(statementCompanyId)>0
    && Number(statementCompanyId)===Number(selectedProject.companyId??selectedProject.company_id)
    && typeof fileSrc==='function' ? vatScope+'/'+scope : null;
  const [signedSelection,setSignedSelection]=useState(null);
  React.useLayoutEffect(()=>{setSignedSelection(null);},[statementScope]);
  const activeSigned=statementScope&&signedSelection?.scope===statementScope?signedSelection.kind:null;
  const [m2Scope,setM2Scope] = useState(null);
  const m2Request = React.useRef(null);
  const [m2Busy,setM2Busy] = useState(false);
  const [m2Error,setM2Error] = useState(false);
  const closeM2 = () => {
    m2Request.current?.abort();
    m2Request.current=null;
    setM2Busy(false);
    setM2Error(false);
    setM2Scope(null);
  };
  const currentScope = React.useRef(null);
  React.useLayoutEffect(()=>{
    currentScope.current=scope;
    setM2Scope(null);
    setM2Busy(false);
    setM2Error(false);
    return ()=>{
      currentScope.current=null;
      m2Request.current?.abort();
      m2Request.current=null;
    };
  },[scope,vatScope]);
  const fields = statement.scope===scope ? statement : {scope, date:statementToday()};
  const [reportMonth, setReportMonth] = useState({});
  const month = reportMonth.scope === scope ? reportMonth.value : statementToday().slice(0,7);
  const validMonth = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month);
  const reportRequest = React.useRef(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [reportError, setReportError] = useState(false);
  React.useLayoutEffect(() => {
    setLoadingReport(false);
    setReportError(false);
    return () => {
      reportRequest.current?.abort();
      reportRequest.current = null;
    };
  }, [scope, month, vatScope]);
  const handleDocAction = async (doc, project) => {
    if (doc === 'Паспорт') showPreview(buildPassportContent(project), 'Паспорт объекта');
    if (['КС-2','КС-3'].includes(doc)) {
      if(statementScope) setSignedSelection({scope:statementScope,kind:doc});
      return;
    }
    if (doc === 'ЖПР') {
      setJournalError(null);
      try {
        await showPreview(profile => buildJPRContent(project, profile), 'ЖПР', project,
          message => setJournalError({project, message}));
      } catch (error) {
        setJournalError({ project, message: error?.message || 'Данные журнала не подтверждены. Печать недоступна.' });
      }
    }
    if (doc === 'М-29' || doc === 'М-8') {
      if (!validMonth || reportRequest.current) return;
      const [year, monthNumber] = month.split('-').map(Number);
      const from = month + '-01';
      const to = month + '-' + new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
      const companyId = Number(project.companyId ?? project.company_id);
      const projectId = Number(project.id);
      if (![projectId, companyId].every(id => Number.isSafeInteger(id) && id > 0)) {
        setReportError(doc);
        return;
      }
      const request = new AbortController();
      reportRequest.current = request;
      setLoadingReport(true);
      setReportError(false);
      try {
        // Accounting can open M-29 without loading the warehouse page. Read
        // the issue register for this report, just as for M-8.
        const loadRows = async path => {
          const response = await fetch(API + path, {
            headers:{'X-Company-Mode':'company', 'X-Company-Id':String(companyId)},
            signal:request.signal, cache:'no-store',
          });
          if (!response.ok) throw new Error('report source unavailable');
          const records = await response.json();
          if (!Array.isArray(records) || records.some(row => Number(row?.companyId) !== companyId)) {
            throw new Error('report company mismatch');
          }
          return records;
        };
        const query = new URLSearchParams({project_id:projectId, date_from:from, date_to:to});
        const [rows,transfers,profile] = await Promise.all([
          doc === 'М-29' ? loadRows('/work-journal?' + query) : [],
          loadRows('/material-transfers'),
          readPrintProfile(companyId,request.signal),
        ]);
        if (request.signal.aborted || currentScope.current!==scope || reportRequest.current!==request) return;
        if (rows.some(row => Number(row.projectId) !== projectId)) {
          throw new Error('journal scope mismatch');
        }
        const periodLabel = new Intl.DateTimeFormat('ru-RU', {
          month: 'long', year: 'numeric', timeZone: 'UTC',
        }).format(Date.UTC(year, monthNumber - 1, 1));
        if (doc === 'М-8') {
          showPreview(buildM8Content(project, '', from, to, transfers, profile), 'М-8 Лимитно-заборная — ' + project.name + ' · ' + periodLabel);
        } else {
          showPreview(buildM29Content(project, from, to, rows, profile, transfers), 'М-29 — ' + project.name + ' · ' + periodLabel);
        }
      } catch {
        if (!request.signal.aborted && reportRequest.current===request) setReportError(doc);
      } finally {
        if (reportRequest.current === request) {
          reportRequest.current = null;
          setLoadingReport(false);
        }
      }
    }
    if (doc === 'АОСК') showPreview(profile => buildAOSKContent(project, profile), 'АОСК — ' + project.name, project);
    if (doc === 'КС-11') showPreview(profile => buildKS11Content(project, profile), 'КС-11 — ' + project.name, project);
    if (doc === 'КС-14') showPreview(profile => buildKS14Content(project, profile), 'КС-14 — ' + project.name, project);
    if (doc === 'ИГД') showPreview(buildIGDContent(project.name), 'ИГД — ' + project.name);
    if (doc === '📦 Пакет') showPreview(profile => buildExecPackageContent(project, profile), 'Пакет исполнительной — ' + project.name, project);
    if (doc === 'М-2' && scope && !m2Request.current) {setM2Error(false);setM2Scope(scope);}
    if (doc === '📦 Потребность') {
      const proof = materialPlanProof(project, estimatesList, activeEstimatesForProject);
      if (proof.ready && !materialControlSummaryForProject(project).unavailable)
        showPreview(buildMaterialRequirementContent(project.name), 'Потребность материалов — ' + project.name);
    }
    if (doc === '🔥 Свар') showPreview(buildSpecJournalContent(project.name, 'welding'), 'Журнал сварочных работ — ' + project.name);
    if (doc === '🧱 Бет') showPreview(buildSpecJournalContent(project.name, 'concrete'), 'Журнал бетонных работ — ' + project.name);
    if (doc === '⚙️ Монт') showPreview(buildSpecJournalContent(project.name, 'assembly'), 'Журнал монтажа — ' + project.name);
    if (doc === '🛡 АКЗ') showPreview(buildSpecJournalContent(project.name, 'anticorrosion'), 'Журнал антикоррозийной защиты — ' + project.name);
    if (doc === '❄️ Изол') showPreview(buildSpecJournalContent(project.name, 'insulation'), 'Журнал изоляционных работ — ' + project.name);
    if (doc === '⛓ Свай') showPreview(buildSpecJournalContent(project.name, 'piling'), 'Журнал свайных работ — ' + project.name);
  };

  const renderSelectedProject = () => {
    if (!selectedProject) return null;

    const planDone = projectPlanDone(selectedProject);
    const totals = portfolioTotals([selectedProject], estimatesList, expByCategory || (() => ({})));
    const budget = totals.budget;
    const onThisObject = row => financeRowMatchesProject(row, selectedProject);
    const ownExp = (ownExpenses || [])
      .filter(expense => onThisObject(expense) && expense.status === 'Возмещено')
      .reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
    const directRows = (manualExpenses || [])
      .filter(expense => onThisObject(expense) && isDirectObjectExpense(expense));
    const directExp = directRows.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
    const accExp = (accountablePayments || []).filter(onThisObject).reduce((sum, payment) => sum + accountableOutflow(payment), 0);
    const supExp = (supplierInvoices || []).filter(onThisObject).reduce((sum, invoice) => sum + Number(invoice.paidAmount || 0), 0);
    const brigExp = contractsForProject(brigadeContracts, selectedProject).reduce((sum, contract) => sum + Number(contract.paidAmount || 0), 0);
    const paymentJournalOut = (projectPayments || [])
      .filter(onThisObject)
      .reduce((sum, payment) => sum + projectPaymentCostBesideDirectExpenses(payment, directRows), 0);
    const factCost = expByCategory ? totals.expenses : accExp + paymentJournalOut + directExp;
    const margin = expByCategory ? totals.profit : projectProfit(selectedProject, factCost);
    const materialControl = materialControlSummaryForProject(selectedProject);
    // Use the same complete-plan proof as the printable requirements report.
    const proof = materialPlanProof(selectedProject, estimatesList, activeEstimatesForProject);
    const planReady = !materialControl.unavailable && proof.ready;
    const planAmount = !planReady ? '—'
      : materialPlanPricesHidden ? 'цены скрыты' : formatRub(materialControl.planSum || 0);
    const loadPhase = pendingEstimateDetails.length && planLoad?.pending === pendingEstimateDetails
      && planLoad.scope === scope && planLoad.vatScope === vatScope ? planLoad.phase : '';
    const loadingPlan = loadPhase === 'loading';
    const planMessage = loadingPlan ? 'Загружаем строки активных смет заказчика и материалов…'
      : loadPhase === 'error' ? 'Не удалось загрузить строки активных смет. План и расхождения недоступны.'
      : (materialControl.error || proof.reason || 'Для сверки нужны строки активной сметы. Сейчас план и расхождения недоступны.');
    const materialRiskRows = materialControl.outsideRows.length + materialControl.stockMismatchRows.length;
    const moneyText = (value) => formatRub(Number(value || 0));
    const projectInvoices = (invoices || []).filter(invoice => {
      const place = String(invoice?.project || '').trim()
        || (invoice?.location === 'Основной склад' ? '' : (invoice?.location || ''));
      return Boolean(place) && Number(invoice.companyId ?? invoice.company_id) === Number(selectedProject.companyId)
        && journalRowMatchesProject({...invoice, project:place}, selectedProject, projects);
    });
    const invoiceBasisRows = projectInvoices.map(invoice => {
      const controls = typeof warehouseInvoiceEstimateControl === 'function' ? warehouseInvoiceEstimateControl(invoice).filter(control => control.name) : [];
      const riskControls = controls.filter(control => ['danger', 'warning'].includes(control.severity));
      const confirmedControls = controls.filter(control => control.severity === 'success');
      const lineSum = controls.reduce((sum, control) => sum + Number(control.lineSum || 0), 0);
      const amount = Number(invoice.total || invoice.totalAmount || invoice.amount || invoice.sum || 0) || lineSum;
      const dangerCount = riskControls.filter(control => control.severity === 'danger').length;
      const warningCount = riskControls.filter(control => control.severity === 'warning').length;
      const outsideCount = riskControls.filter(control => control.status === 'Вне сметы').length;
      const overCount = riskControls.filter(control => control.status === 'Сверх сметы').length;
      const unitMismatchCount = riskControls.filter(control => control.status === 'Ед. не совпала').length;
      const priceOverCount = riskControls.filter(control => control.status === 'Цена выше плана').length;
      return {
        invoice,
        controls,
        riskControls,
        confirmedControls,
        amount,
        dangerCount,
        warningCount,
        outsideCount,
        overCount,
        unitMismatchCount,
        priceOverCount,
      };
    }).sort((a, b) => String(b.invoice.date || '').localeCompare(String(a.invoice.date || '')) || Number(b.invoice.id || 0) - Number(a.invoice.id || 0));
    const invoiceIssueRows = !planReady ? [] : invoiceBasisRows
      .flatMap(({invoice, riskControls}) => riskControls.map(control => ({ invoice, control })))
      .slice(0, 12);

    return (
      <div>
        {canSeeProfit && <details style={{...card,padding:14,marginBottom:12}}>
          <summary style={{cursor:'pointer',fontWeight:600}}>Черновики КС-2 и КС-3 · период и реквизиты</summary>
          <p>Черновики для заказчика рассчитываются по смете и подписанным актам, полностью входящим в период. Уже подписанные КС открываются отдельно в разделе «Объект и приёмка». Оставьте даты периода пустыми, чтобы включить все акты объекта.</p>
          <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(195px,100%),1fr))',gap:12}}>
            {[
              ['from','Начало периода','date'],['to','Конец периода','date'],
              ['date','Дата документа','date'],['number','Номер документа'],
              ['contract','Договор', 'text',selectedProject.contractNumber],
              ['customer','Заказчик','text',selectedProject.client],
              ['contractDate','Дата договора','date'],['customerOkpo','ОКПО заказчика'],
              ['investor','Инвестор'],['investorOkpo','ОКПО инвестора'],
              ['sender','Сдал'],['receiver','Принял'],
            ].map(([key,label,type='text',placeholder])=><label key={key} style={{fontSize:13}}>
              {label}<input type={type} maxLength={160} placeholder={placeholder || ''} value={fields[key] || ''}
                style={{display:'block',marginTop:5,padding:9,border:'1px solid #94a3b8',borderRadius:7,width:'100%',boxSizing:'border-box'}}
                onChange={e=>setStatement({...fields,[key]:e.target.value})}/>
            </label>)}
            <label style={{fontSize:13}}>НДС в сумме по договору
              <select value={fields.vatRate || ''} onChange={e=>setStatement({...fields,vatRate:e.target.value})}
                style={{display:'block',marginTop:5,padding:9,border:'1px solid #94a3b8',borderRadius:7,width:'100%'}}>
                <option value="">Не указан</option>
                <option value="none">Без НДС</option>
                {['0','5','7','10','20','22'].map(rate=><option key={rate} value={rate}>{rate}%</option>)}
              </select>
            </label>
          </div>
          <p>Ставка выделяет НДС из суммы и не увеличивает её. Для разных ставок подготовьте отдельные расчёты.</p>
          <div style={{display:'flex',gap:8,flexWrap:'wrap',marginBottom:8}}>
            <button type="button" style={btnB} onClick={()=>showStatement('КС-2',selectedProject,fields)}>Черновик КС-2 для заказчика</button>
            <button type="button" style={btnB} onClick={()=>showStatement('КС-3',selectedProject,fields)}>Черновик КС-3 для заказчика</button>
          </div>
          <p>Для внутренней сверки по ставкам исполнителей за тот же период</p>
          <div style={{alignItems:'center',display:'flex',gap:8,flexWrap:'wrap'}}>
            <button style={btnO} onClick={()=>showStatement('КС-2',selectedProject,fields,'performer')}>Детализация по исполнителям</button>
            <button style={btnO} onClick={()=>showStatement('КС-3',selectedProject,fields,'performer')}>Итоги по актам исполнителей</button>
          </div>
        </details>}
        {vatCompanyId>0 && Number(vatCompanyId)===Number(selectedProject.companyId??selectedProject.company_id)
          && scope && <CustomerSalesDraftPanel key={vatScope+'/'+scope} companyId={vatCompanyId} project={selectedProject}
            card={card} button={btnB} showPreview={showPreview}/>}
        {DOC_GROUPS.map(([category,docs])=><details key={category} style={{...card,marginBottom:8,padding:12}}>
          <summary style={{cursor:'pointer',fontWeight:600}}>{category}</summary>
          {category === 'Материалы и учёт' && <label style={{display:'block',marginTop:10,fontSize:13}}>
            Месяц отчёта М-29 и М-8
            <input type="month" value={month} required placeholder="ГГГГ-ММ"
              onChange={event=>setReportMonth({scope,value:event.target.value})}
              style={{display:'block',maxWidth:'100%',boxSizing:'border-box',marginTop:4,padding:8,borderRadius:6,border:'1px solid #94a3b8'}}/>
            {!validMonth && <span role="alert">Укажите месяц в формате ГГГГ-ММ</span>}
          </label>}
          <div style={{display:'flex',alignItems:'center',flexWrap:'wrap',gap:8,marginTop:10}}>
            {docs.filter(([doc])=>canSeeProfit || !['КС-2','КС-3'].includes(doc)).map(([doc,label])=>{
              const monthly = doc === 'М-29' || doc === 'М-8';
              // Keep the opener focused during loading so the dialog can return focus to it.
              const pending = monthly && loadingReport;
              return <button key={doc}
                disabled={(monthly && !validMonth) || (['КС-2','КС-3'].includes(doc) && !statementScope) || (doc === '📦 Потребность' && !planReady)}
                aria-disabled={pending || undefined}
                onClick={pending ? undefined : () => handleDocAction(doc,selectedProject)}
                style={{...btnB,fontSize:12,...(pending ? {opacity:0.6,cursor:'wait'} : {})}}>
                <FileText size={13}/><span>{doc}</span> · {label}
              </button>;
            })}
          </div>
          {category==='Объект и приёмка' && activeSigned && <SignedKsOriginalsPanel
            key={statementScope+'/'+activeSigned} companyId={statementCompanyId} project={selectedProject}
            kind={activeSigned} card={card} button={btnB} fileSrc={fileSrc} onClose={()=>setSignedSelection(null)}/>}
          {category === 'Материалы и учёт' && m2Scope === scope && scope && <M2DraftPanel
            key={scope} project={selectedProject} projects={projects} suppliers={suppliers} staff={staff}
            supplierInvoices={supplierInvoices} invoices={invoices} C={C} card={card} button={btnB}
            busy={m2Busy}
            onClose={closeM2}
            onPreview={async (...args)=>{
              if(currentScope.current!==scope || m2Request.current) return;
              const companyId=Number(selectedProject.companyId ?? selectedProject.company_id);
              if(Number(args[0]?.companyId ?? args[0]?.company_id)!==companyId) return;
              const request=new AbortController();
              m2Request.current=request;
              setM2Busy(true);setM2Error(false);
              try {
                const profile=await readPrintProfile(companyId,request.signal);
                if(request.signal.aborted || currentScope.current!==scope || m2Request.current!==request) return;
                showPreview(buildM2Content(...args,profile), 'М-2 Доверенность');
                setM2Scope(null);
              } catch {
                if(!request.signal.aborted && m2Request.current===request) setM2Error(true);
              } finally {
                if(m2Request.current===request){m2Request.current=null;setM2Busy(false);}
              }
            }}/>}
          {category === 'Материалы и учёт' && m2Error && <p role="alert">Не удалось подтвердить реквизиты выбранной компании. Проверьте ИНН и наименование, затем повторите предпросмотр М-2.</p>}
          {category === 'Материалы и учёт' && !planReady && <p>Ведомость потребности доступна после подтверждения полного плана. Статус загрузки — в карточке «Материалы по смете» ниже.</p>}
          {category === 'Материалы и учёт' && <p>М-8 отражает выдачу исполнителям; перемещение на объект (М-11) не является такой выдачей.</p>}
          {category === 'Материалы и учёт' && loadingReport && <p role="status">Проверяем данные отчёта и реквизиты…</p>}
          {category === 'Материалы и учёт' && reportError && <p role="alert">
            Не удалось проверить {reportError === 'М-8' ? 'выдачи исполнителям' : 'журнал'} или реквизиты выбранной компании за указанный месяц. Печать {reportError} недоступна. Повторите запрос.
          </p>}
        </details>)}
        {vatCompanyId>0 && Number(vatCompanyId)===Number(selectedProject.companyId??selectedProject.company_id)
          && scope && <CustomerReconciliationPanel key={'reconciliation/'+vatScope+'/'+scope} companyId={vatCompanyId} project={selectedProject}
            card={card} button={btnB} showPreview={showPreview}/>}
        {journalError?.project === selectedProject && <p role="alert" style={{ color: C.warning }}>{journalError.message}</p>}

        <div style={{ ...card, padding: '14px', marginBottom: '14px', backgroundColor: C.bg, border: '1.5px solid ' + C.border }}>
          <b style={{ color: C.text, fontSize: '13px', display: 'block', marginBottom: '10px' }}>💰 Себестоимость объекта (план vs факт)</b>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: '10px' }}>
            <div><p style={{ color: C.textSec, fontSize: '10px', margin: '0 0 4px' }}>Бюджет (договор)</p><b style={{ color: C.text, fontSize: '14px' }}>{formatRub(budget)}</b></div>
            <div><p style={{ color: C.textSec, fontSize: '10px', margin: '0 0 4px' }}>Выполнено по смете</p><b style={{ color: C.accent, fontSize: '14px' }}>{formatRub(planDone.done)}</b></div>
            <div><p style={{ color: C.textSec, fontSize: '10px', margin: '0 0 4px' }}>Факт расходов</p><b style={{ color: C.warning, fontSize: '14px' }}>{formatRub(factCost)}</b></div>
            {canSeeProfit && <div><p style={{ color: C.textSec, fontSize: '10px', margin: '0 0 4px' }}>{expByCategory ? 'Прибыль' : 'Маржа'}</p><b style={{ color: margin === null ? C.warning : margin >= 0 ? C.success : C.danger, fontSize: '14px' }}>{margin===null ? 'Нужна сверка выполнения' : formatRub(margin)}</b></div>}
          </div>
          <p style={{ color: C.textMuted, fontSize: '10px', margin: '8px 0 0', lineHeight: 1.4 }}>
            {expByCategory ? <>{expenseBasis}. {canSeeProfit && 'Прибыль — подтверждённое выполнение по смете за вычетом затрат, включая начисления мастерам. Без подтверждённой суммы нужна сверка. Поступления отдельно.'}</> : <>Факт = платежный журнал ({formatRub(paymentJournalOut)}) + прямые расходы ({formatRub(directExp)}) + подотчётные ({formatRub(accExp)}). Расшифровка: возмещения ({formatRub(ownExp)}), поставщики ({formatRub(supExp)}), бригады ({formatRub(brigExp)}).</>}
          </p>
        </div>

        <div style={{ ...card, padding: '14px', marginBottom: '14px', backgroundColor: C.bg, border: '1.5px solid ' + (!planReady ? C.border : materialControl.toBuyRows.length ? C.warningBorder : C.successBorder) }}>
          <b style={{ color: C.text, fontSize: '13px', display: 'block', marginBottom: '10px' }}>📦 Материалы по смете: контроль для бухгалтерии</b>
          {!planReady && <p role={loadPhase === 'error' ? 'alert' : 'status'}>{planMessage}</p>}
          {pendingEstimateDetails.length > 0 && !loadingPlan && typeof loadEstimateDetails === 'function'
            && <button type="button" style={btnO} onClick={() => setPlanRetry(value => value + 1)}>Повторить загрузку смет</button>}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: '10px' }}>
            <div><p style={{ color: C.textSec, fontSize: '10px', margin: '0 0 4px' }}>План материалов</p><b style={{ color: C.text, fontSize: '14px' }}>{planAmount}</b></div>
            <div><p style={{ color: C.textSec, fontSize: '10px', margin: '0 0 4px' }}>Получено/накладные</p><b style={{ color: C.success, fontSize: '14px' }}>{materialControl.unavailable ? '—' : formatRub(materialControl.suppliedSum || 0)}</b></div>
            <div><p style={{ color: C.textSec, fontSize: '10px', margin: '0 0 4px' }}>Позиций к закупке</p><b style={{ color: materialControl.toBuyRows.length ? C.warning : C.success, fontSize: '14px' }}>{planReady ? materialControl.toBuyRows.length : '—'}</b></div>
            <div><p style={{ color: C.textSec, fontSize: '10px', margin: '0 0 4px' }}>Вне сметы/расх.</p><b style={{ color: materialRiskRows ? C.danger : C.success, fontSize: '14px' }}>{planReady ? materialRiskRows : '—'}</b></div>
          </div>
          <p style={{ color: C.textMuted, fontSize: '10px', margin: '8px 0 0', lineHeight: 1.4 }}>
            Счета поставщиков нужно сверять с ведомостью потребности: материал должен быть в смете или в утверждённом изменении, а в печатной ведомости видно, к какой работе относится ресурс.
          </p>
          <div style={{ marginTop: '12px', paddingTop: '10px', borderTop: '1px solid ' + C.border }}>
            <b style={{ color: C.text, fontSize: '12px', display: 'block', marginBottom: '6px' }}>Накладные: объект → поставщик → материал → основание по смете</b>
            {invoiceBasisRows.length === 0 ? (
              <p style={{ color: C.textMuted, fontSize: '11px', margin: 0 }}>По выбранному объекту прямых приходных накладных пока нет. Материалы могут поступать также перемещениями со склада.</p>
            ) : (
              <div style={{ display: 'grid', gap: '8px' }}>
                {invoiceBasisRows.slice(0, 20).map(row => {
                  const riskColor = row.dangerCount ? C.danger : row.warningCount ? C.warning : C.success;
                  const riskBg = row.dangerCount ? C.dangerLight : row.warningCount ? C.warningLight : C.successLight;
                  const riskBorder = row.dangerCount ? C.dangerBorder : row.warningCount ? C.warningBorder : C.successBorder;
                  const verified = planReady && row.controls.length > 0 && row.confirmedControls.length === row.controls.length;
                  const riskText = row.riskControls.length
                    ? [
                      row.outsideCount ? 'вне сметы ' + row.outsideCount : '',
                      row.overCount ? 'сверх ' + row.overCount : '',
                      row.unitMismatchCount ? 'ед. изм. ' + row.unitMismatchCount : '',
                      row.priceOverCount ? 'цена ' + row.priceOverCount : '',
                    ].filter(Boolean).join(' · ')
                    : verified ? 'подтверждено сметой' : '';

                  return (
                    <div key={row.invoice.id || row.invoice.number || row.invoice.date} style={{ ...card, padding: '10px', backgroundColor: C.bgAlt, border: '1px solid ' + C.border }}>
                      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(180px,0.9fr) minmax(180px,1fr) minmax(150px,1fr) auto', gap: '10px', alignItems: 'start' }}>
                        <div>
                          <b style={{ color: C.text, fontSize: '12px' }}>№ {row.invoice.number || row.invoice.id || '—'} · {row.invoice.date || 'без даты'}</b>
                          <p style={{ color: C.textMuted, fontSize: '10px', margin: '3px 0 0' }}>{row.invoice.supplierName || row.invoice.supplier || 'Поставщик не указан'}</p>
                          <p style={{ color: C.accent, fontSize: '11px', margin: '3px 0 0', fontWeight: 800 }}>{moneyText(row.amount)}</p>
                        </div>
                        <div>
                          <p style={{ color: C.textSec, fontSize: '10px', margin: '0 0 4px' }}>Строки накладной</p>
                          <b style={{ color: C.text, fontSize: '12px' }}>{row.controls.length}</b>
                          {planReady && <span style={{ color: C.textMuted, fontSize: '11px' }}> · по смете {row.confirmedControls.length}</span>}
                          <p style={{ color: C.textMuted, fontSize: '10px', margin: '4px 0 0' }}>
                            {row.controls.slice(0, 3).map(control => control.canonicalName || control.name).join(' · ') || 'Строки не распознаны'}
                            {row.controls.length > 3 ? ' · +' + (row.controls.length - 3) : ''}
                          </p>
                        </div>
                        <div>
                          <p style={{ color: C.textSec, fontSize: '10px', margin: '0 0 4px' }}>Основание</p>
                          <p style={{ color: C.textMuted, fontSize: '10px', margin: 0, lineHeight: 1.35 }}>
                            {!planReady ? '—' : row.controls.slice(0, 3).map(control => {
                              const sections = control.sectionsList?.slice(0, 2).join(' · ') || control.sections || '';
                              return sections || (control.planSourceCount ? 'сметных строк: ' + control.planSourceCount : control.status);
                            }).join(' / ') || 'Нет сметного основания'}
                          </p>
                        </div>
                        {planReady && riskText
                          ? <span style={badge(riskColor, riskBg, riskBorder)}>{riskText}</span>
                          : <span style={{ color: C.textSec }}>Сверка недоступна</span>}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          {invoiceIssueRows.length > 0 && (
            <div style={{ marginTop: '10px', paddingTop: '10px', borderTop: '1px solid ' + C.border }}>
              <b style={{ color: C.warning, fontSize: '12px', display: 'block', marginBottom: '6px' }}>Накладные требуют проверки перед оплатой</b>
              {invoiceIssueRows.map(({ invoice, control }, index) => (
                <div key={(invoice.id || 'inv') + '-' + index} style={{ display: 'grid', gridTemplateColumns: 'minmax(180px,1fr) minmax(160px,1fr) auto', gap: '8px', alignItems: 'center', padding: '6px 0', borderBottom: '1px solid ' + C.border }}>
                  <div>
                    <b style={{ color: C.text, fontSize: '11px' }}>№ {invoice.number || invoice.id} · {invoice.date || ''}</b>
                    <p style={{ color: C.textMuted, fontSize: '10px', margin: '2px 0 0' }}>{invoice.supplierName || '—'}</p>
                  </div>
                  <div>
                    <b style={{ color: C.text, fontSize: '11px' }}>{control.canonicalName || control.name}</b>
                    <p style={{ color: C.textMuted, fontSize: '10px', margin: '2px 0 0' }}>{control.planSourceCount ? 'сметных строк: ' + control.planSourceCount + ' · ' : ''}{control.sectionsList?.slice(0, 2).join(' · ')}</p>
                  </div>
                  <span style={badge(control.severity === 'danger' ? C.danger : C.warning, control.severity === 'danger' ? C.dangerLight : C.warningLight, control.severity === 'danger' ? C.dangerBorder : C.warningBorder)}>{control.status}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div>
          <b style={{ color: C.text, fontSize: '13px', display: 'block', marginBottom: '10px' }}>Акты и дневные отчёты по проекту</b>
          {(interimActs || []).filter(act => Number(act.companyId)===Number(selectedProject.companyId)
            && journalRowMatchesProject(act,selectedProject,projects)).map(act => (
            <div key={act.id} style={{ ...card, padding: '12px', marginBottom: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <b style={{ fontSize: '13px', color: C.text }}>{actLabel(act) + ' №' + act.id + ' · ' + act.masterName}</b>
                <p>{isDailyReport(act) && act.status !== 'Аннулирован' ? 'Для проверки объёма. Оплата по отдельному акту.' : act.status}</p>
                <p style={{ color: C.textSec, margin: '2px 0', fontSize: '12px' }}>{formatRub((act.totalAmount || 0)) + ' · ' + act.periodStart + ' — ' + act.periodEnd}</p>
              </div>
              <button  title={actLabel(act) + ' №' + act.id} aria-label={actLabel(act) + ' №' + act.id} onClick={() => showPreview(buildActContent(act), actLabel(act))} style={btnB}>
                <Eye size={13} />
              </button>
            </div>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div>
      {vatCompanyId>0 && <VatBookPanel key={vatScope} companyId={vatCompanyId} card={card} button={btnB}
        build={buildVATBookContent} showPreview={showPreview}/>}
      <label style={{display:'grid',gap:6,marginBottom:12}}>Объект для документов
        <select value={accountingDocProject||''} onChange={event=>setAccountingDocProject(event.target.value)}
          style={{padding:10,borderRadius:8,maxWidth:'100%'}}>
          <option value="">Выберите объект</option>
          {(projects||[]).map(project=><option key={project.id} value={project.name}>{project.name}</option>)}
        </select>
      </label>
      {accountingDocProject ? renderSelectedProject() : <p style={{ color: C.textMuted, textAlign: 'center', padding: '30px' }}>Выберите проект</p>}
    </div>
  );
}
