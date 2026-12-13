import { moscowTime } from '../../utils/moscowTime';

const text = value => String(value ?? '').trim().toLowerCase();

export function workflowNotifications(user, tasks, changes) {
  if (!user?.id || !user.companyId) return [];
  const result = [];
  const ownCompany = row => Number(row.companyId) === Number(user.companyId);
  const identities = [user.id, user.name, user.email].map(text).filter(Boolean);
  for (const task of tasks.filter(ownCompany)) {
    if (task.systemGenerated || task.status === 'В архиве') continue;
    const author = Number(task.createdById) === Number(user.id);
    const recipient = text(task.assignedTo) ? identities.includes(text(task.assignedTo)) : task.assignedRole === user.role;
    const report = task.latestReport;
    if (author ? (!report && ['Новое', 'Новая', ''].includes(task.status || ''))
      || Number(report?.authorId) === Number(user.id) : !recipient) continue;
    const time = report?.createdAt || task.updatedAt || task.createdAt;
    result.push({
      id: ['assignment',task.companyId,task.id,task.status,report?.id,time].join(':'),
      type:'assignment',recipientUserId:user.id,taskId:task.id,read:false,
      time: time ? moscowTime(time) : '',
      text: [task.title, task.status, report?.text].filter(Boolean).join(' · '),
    });
  }
  const reviewers = ['директор','зам_директора','сметчик','главный_инженер','прораб'];
  for (const change of changes.filter(ownCompany)) {
    const pending = ['На рассмотрении','Ожидает согласования'].includes(change.status);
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
