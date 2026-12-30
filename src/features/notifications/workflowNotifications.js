import { moscowTime } from '../../utils/moscowTime';

const text = value => String(value ?? '').trim().toLowerCase();

export function workflowNotifications(user, tasks, changes, acts=[], leads=[]) {
  if (!user?.id || !user.companyId) return [];
  const result = [];
  const ownCompany = row => Number(row.companyId) === Number(user.companyId);
  const identities = [user.id, user.name, user.email].map(text).filter(Boolean);
  for (const task of tasks.filter(ownCompany)) {
    if (task.systemGenerated || task.archivedAt || task.status === 'В архиве') continue;
    const author = Number(task.createdById) === Number(user.id);
    const recipient = text(task.assignedTo) ? identities.includes(text(task.assignedTo)) : task.assignedRole === user.role;
    const report = task.latestReport;
    const returned = task.status === 'На доработке' && report?.status === 'На доработке';
    if (returned ? !recipient : author ? (!report && ['Новое', 'Новая', ''].includes(task.status || ''))
      || Number(report?.authorId) === Number(user.id) : !recipient) continue;
    const time = report?.createdAt || task.updatedAt || task.createdAt;
    result.push({
      id: ['assignment',task.companyId,task.id,task.status,report?.id,time].join(':'),
      type:'assignment',recipientUserId:user.id,taskId:task.id,companyId:task.companyId,read:false,
      time: time ? moscowTime(time) : '',
      text: [task.title, task.status, report?.text].filter(Boolean).join(' · '),
    });
  }
  const mine = row => Number(row.createdById)===Number(user.id) || (text(row.createdBy) && text(row.createdBy)===text(user.name));
  if (['директор','зам_директора','бухгалтер'].includes(user.role)) {
    for (const act of acts.filter(ownCompany)) {
      if (!mine(act) && ['На проверке','На согласовании','На подписи','К оплате','Подписан'].includes(act.status))
        result.push({id:['act',user.companyId,act.id,act.status].join(':'),type:'act',recipientUserId:user.id,
          companyId:act.companyId,actId:act.id,
          read:false,text:['Акт № '+act.id,act.project,act.status].filter(Boolean).join(' · ')});
    }
  }
  if (['директор','зам_директора','менеджер_crm'].includes(user.role)) {
    for (const lead of leads.filter(ownCompany)) {
      if (!mine(lead) && ['новый','новая','новый лид','new'].includes(text(lead.stage)))
        result.push({id:['crm',user.companyId,lead.id].join(':'),type:'crm',recipientUserId:user.id,
          read:false,text:'Новый лид · '+(lead.name || '№ '+lead.id)});
    }
  }
  const reviewers = ['директор','зам_директора','сметчик','главный_инженер','прораб'];
  for (const change of changes.filter(ownCompany)) {
    const pending = ['На рассмотрении','Ожидает согласования'].includes(change.status);
    if (pending && change.approvedAt) {
      const projectId = user.projectId ?? user.project_id;
      if (user.role === 'заказчик' && change.revision && Number(change.price) > 0 && Number(change.total)
          && (projectId ? Number(projectId) === Number(change.projectId)
            : (user.projectName || user.project_name) === change.projectName)) {
        result.push({id:['offer',change.companyId,change.id,change.revision].join(':'),
          type:'unexpected',recipientUserId:user.id,read:false,projectId:change.projectId,
          text:['На согласование',change.projectName,change.description].filter(Boolean).join(' · ')});
      }
      continue;
    }
    const mine = text(change.addedBy) && text(change.addedBy) === text(user.name) && change.addedByRole === user.role;
    if (pending ? mine || !reviewers.includes(user.role) : !mine) continue;
    const assigned = user.assignedProjects || user.assigned_projects || [];
    if (user.role === 'прораб' && !assigned.includes(change.projectName) && user.projectName !== change.projectName) continue;
    result.push({
      id:['unexpected',change.companyId,change.id,change.status].join(':'),
      type:'unexpected',recipientUserId:user.id,read:false,projectId:change.projectId,
      text:['Допработа', change.projectName, change.description, change.status].filter(Boolean).join(' · '),
    });
  }
  return result;
}
