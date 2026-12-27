import React from 'react';
import {CalendarDays, UserRound} from 'lucide-react';
import useAsyncSubmit from '../../hooks/useAsyncSubmit';
import {businessDate, moscowTime, useCompanyZone} from '../../utils/moscowTime';
import {positiveStoredId} from '../estimates/projectEstimateOwnership';
import {createProjectStageForm} from '../project-operations/projectOperationInitialForms';
import './projectStages.css';

const companyOf = row => positiveStoredId(row?.companyId ?? row?.company_id);
const projectOf = row => positiveStoredId(row?.projectId ?? row?.project_id);

export default function ProjectStagesTab({
  C, Check, Plus, STAGE_STATUSES, Trash2, X, badge, btnG, btnO, btnR, card, inp, isProrab,
  newStage, project, projectStages, saveProjectStage, setNewStage, setShowForm, showForm,
  updateStage, deleteStage,
}) {
  const zone = useCompanyZone();
  const today = businessDate(new Date(), zone);
  const companyId = companyOf(project);
  const projectId = positiveStoredId(project.id);
  const matches = row => companyId && projectId && companyOf(row) === companyId && projectOf(row) === projectId;
  const stages = (projectStages || []).filter(matches);
  const writable = Boolean(companyId && projectId && isProrab());
  const editing = writable && showForm === 'stages' && matches(newStage);
  const toggle = () => {
    setNewStage(editing ? createProjectStageForm() : createProjectStageForm({projectId,companyId}));
    setShowForm(editing ? false : 'stages');
  };
  const statusColors = {
    'Не начат': [C.textSec,C.bgGray,C.border],
    'В работе': [C.info,C.infoLight,C.infoBorder],
    'Завершён': [C.success,C.successLight,C.successBorder],
    'Заморожен': [C.warning,C.warningLight,C.warningBorder],
    'Просрочен': [C.danger,C.dangerLight,C.dangerBorder],
  };
  const field = {...inp,minWidth:0,width:'100%',marginBottom:0,minHeight:44,fontSize:16};
  const done = stages.filter(s=>s.status==='Завершён').length;
  return <section className="project-stages" aria-label="Этапы проекта" style={{color:C.text}}>
    <div className="stage-toolbar">
      <strong>Этапы проекта</strong>
      {stages.length > 0 && <span style={{color:C.textSec}}>Завершено {done} из {stages.length}</span>}
      {writable && !editing && <button type="button" onClick={toggle} style={btnO}><Plus size={16}/>Добавить этап</button>}
    </div>
    {editing && <StageEditor key={companyId+'-'+projectId}
      {...{C, Check, X, STAGE_STATUSES, btnG, btnO, card, field, newStage, project, saveProjectStage, setNewStage, toggle}}/>}
    {stages.map(stage=>{
      const end = businessDate(stage.endDate || '',zone);
      const late = end && end < today && stage.status !== 'Завершён';
      const colors = statusColors[stage.status] || statusColors['Не начат'];
      const amount = Math.max(0, Math.min(100, Number(stage.progress) || 0));
      const dates = [stage.startDate && 'с ' + moscowTime(stage.startDate,false,zone),
        stage.endDate && 'до ' + moscowTime(stage.endDate,false,zone)].filter(Boolean).join(' ');
      return <article key={stage.id} className="stage-record" style={{...card,borderInlineStart:'3px solid '+(late ? C.danger : colors[0])}}>
        <div className="stage-info">
          <div className="stage-title"><strong>{stage.name}</strong><span style={badge(...colors)}>{stage.status}</span></div>
          <div className="stage-details" style={{color:C.textSec}}>
            <span style={{color:late ? C.danger : undefined}}><CalendarDays size={16}/>{dates || 'Сроки не указаны'}{late && stage.status !== 'Просрочен' && ' · срок истёк'}</span>
            {Object.prototype.hasOwnProperty.call(stage,'responsible') && <span><UserRound size={16}/>{stage.responsible?.trim() || 'Ответственный не назначен'}</span>}
          </div>
          <div className="stage-completion">
            <progress aria-label={'Выполнено · '+stage.name} max={100} value={amount} style={{accentColor:colors[0]}}/>
            <b>{amount}%</b>
          </div>
        </div>
        {writable && <div className="stage-controls">
          <select aria-label={'Статус этапа '+stage.name} value={stage.status}
            onChange={e=>updateStage({id:stage.id,status:e.target.value})} style={field}>
            {STAGE_STATUSES.map(status=><option key={status}>{status}</option>)}
          </select>
          <button type="button" aria-label={'Удалить этап '+stage.name} title="Удалить этап" onClick={()=>deleteStage(stage.id)} style={btnR}><Trash2 size={16}/></button>
        </div>}
      </article>;
    })}
    {!stages.length && !editing && <p style={{color:C.textSec}}>Этапов пока нет.</p>}
  </section>;
}

function StageEditor({
  C, Check, X, STAGE_STATUSES, btnG, btnO, card, field, newStage, project, saveProjectStage, setNewStage, toggle,
}) {
  const {pending, submit, error} = useAsyncSubmit(()=>saveProjectStage(project.id, project.name));
  const invalidDates = newStage.startDate && newStage.endDate && newStage.endDate < newStage.startDate;
  const change = (key, value) => setNewStage({...newStage,[key]:value});
  return <fieldset disabled={pending} style={{...card,background:C.bg}} className="stage-editor">
      <b>Новый этап · {project.name}</b>
      <div className="stage-fields">
        <label>Название этапа<input style={field} required maxLength={255} value={newStage.name}
          onChange={e=>change('name',e.target.value)}/></label>
        <label>Статус<select style={field} value={newStage.status} onChange={e=>change('status',e.target.value)}>
          {STAGE_STATUSES.map(status=><option key={status}>{status}</option>)}
        </select></label>
        <label>Начало<input type="date" style={field} value={newStage.startDate}
          onChange={e=>change('startDate',e.target.value)}/></label>
        <label>Окончание<input type="date" style={field} value={newStage.endDate} min={newStage.startDate || undefined}
          aria-invalid={Boolean(invalidDates)} onChange={e=>change('endDate',e.target.value)}/></label>
        <label>Ответственный<input style={field} maxLength={255} value={newStage.responsible}
          onChange={e=>change('responsible',e.target.value)}/></label>
        <label>Выполнено · {newStage.progress}%<input type="range" min="0" max="100" value={newStage.progress}
          onChange={e=>change('progress',Number(e.target.value))}/></label>
      </div>
      {invalidDates && <p role="alert" style={{color:C.danger}}>Окончание этапа раньше начала. Проверьте даты.</p>}
      <div className="stage-controls">
        <button type="button" aria-busy={pending} disabled={!newStage.name.trim() || Boolean(invalidDates)} onClick={submit} style={btnO}>
          {pending ? 'Сохраняем…' : <><Check size={16}/>Сохранить</>}
        </button>
        <button type="button" onClick={toggle} style={btnG}><X size={16}/>Отмена</button>
      </div>
      {error && <p role="alert" style={{color:C.danger}}>{error}</p>}
  </fieldset>;
}
