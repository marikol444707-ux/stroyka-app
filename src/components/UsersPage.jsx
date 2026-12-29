import SubmitButton from './common/SubmitButton';
import { confirmAction } from '../utils/actionDialogs';
import {companyStamp,useCompanyZone} from '../utils/moscowTime';
import React from 'react';
import { COMPANY_USER_ROLES, PROJECT_OBJECT_ROLES } from '../constants/roles';
import { Check, ChevronDown, ChevronUp, Copy, Edit2, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { createUserForm } from '../features/personnel/personnelInitialForms';
import {
  lifecycleCompanyLabel,
  lifecycleProjectLabel,
  lifecycleRoleLabel,
  lifecycleWarningLines,
  loadStaffLifecycle,
} from '../features/personnel/staffLifecycle';

function invitationDate(value) {
  const date = value && new Date(value);
  return date && Number.isFinite(date.getTime()) ? date.toLocaleDateString('ru-RU') : 'не указана';
}

function InvitationRow({invite, label, C, btnG, btnR, deleteInvite}) {
  const expired = invite.expires_at && new Date(invite.expires_at).getTime() <= Date.now();
  return <div style={{display:'flex',flexWrap:'wrap',justifyContent:'space-between',alignItems:'center',
    gap:10,padding:10,backgroundColor:C.bg,borderRadius:8,marginBottom:8,border:'1.5px solid '+C.border}}>
    <div style={{minWidth:0,overflowWrap:'anywhere'}}>
      <b style={{fontSize:14,letterSpacing:1,color:C.accent}}>{invite.revoked ? 'Отозвано' : expired ? 'Срок истёк' : invite.code}</b>
      <p style={{color:C.textSec,margin:'2px 0',fontSize:12}}>{label} · {invite.created_by || 'Автор не указан'} · {invitationDate(invite.created_at)}</p>
      {!invite.revoked && !expired && <small>{invite.expires_at ? 'Действует до '+invitationDate(invite.expires_at) : 'Без срока действия'}</small>}
    </div>
    {!invite.revoked && !expired && <div style={{alignItems:'center',display:'flex',gap:6,flexWrap:'wrap'}}>
      <button type="button" onClick={()=>navigator.clipboard.writeText(invite.code)} style={btnG}><Copy size={13}/> Скопировать</button>
      <button type="button" onClick={async ()=>{
        if ((await confirmAction('Отозвать приглашение №'+invite.id+' на роль «'+label+'»? Войти по коду больше не получится.'))) deleteInvite(invite.id);
      }} style={btnR}><Trash2 size={13}/> Отозвать</button>
    </div>}
  </div>;
}

function SeatSummary({capacity, users, user, onDisable, accessBusy, card, btnR}) {
  if (!capacity) return null;
  const {used,limit,available}=capacity;
  const inactive=users.filter(u=>u.active!==false && u.id!==user.id && u.lastLoginAt &&
    Date.now()-new Date(u.lastLoginAt).getTime() >= 30*86400000)
    .sort((a,b)=>new Date(a.lastLoginAt)-new Date(b.lastLoginAt));
  return <section aria-label="Места по тарифу" style={{...card,padding:16,marginBottom:14}}>
    <b>{limit == null ? 'Занято '+used+' · Без ограничения мест' : 'Занято '+used+' из '+limit+' · Свободно '+available}</b>
    {available===0 && <>
      <p>Чтобы добавить сотрудника, отключите ненужный доступ или обратитесь к владельцу платформы для смены тарифа.</p>
      <details>
        <summary style={{cursor:'pointer'}}>Давно не входили · от 30 дней ({inactive.length})</summary>
        {!inactive.length && <p>Нет сотрудников с подтверждённым перерывом от 30 дней.</p>}
        {inactive.map(u=><div key={u.id} style={{display:'flex',gap:12,flexWrap:'wrap',alignItems:'center',marginTop:8}}>
          <span>{u.name} · последний вход {invitationDate(u.lastLoginAt)}</span>
          <button type="button" aria-label={'Освободить место — '+u.name} style={btnR}
            disabled={accessBusy(u)} onClick={()=>onDisable(u)}>Отключить</button>
        </div>)}
      </details>
    </>}
  </section>;
}

function UsersPage({
  API,
  C,
  card,
  inp,
  btnO,
  btnG,
  btnGr,
  btnR,
  badge,
  users,
  user,
  companyContext,
  projects,
  estimatesList = [],
  ROLE_LABELS,
  ROLE_GROUPS,
  roleColor,
  searchUser,
  setSearchUser,
  showForm,
  setShowForm,
  editingItem,
  setEditingItem,
  newUser,
  setNewUser,
  saveUser,
  generateTempPassword,
  toggleUserActive,
  deleteUser,
  accessMessage = '',
  resetUserTwoFactor,
  showInvites,
  setShowInvites,
  newInviteRole,
  setNewInviteRole,
  createInvite,
  inviteCodes,
  deleteInvite,
  expandedGroup,
  setExpandedGroup,
}) {
  const [unlockResult,setUnlockResult] = React.useState({});
  const unlock = async u => {
    const key = [u.companyId,u.id].join('/');
    const update = text => setUnlockResult(prev=>({...prev,[key]:text}));
    update('Снимаем блокировку…');
    try {
      const response = await fetch(API+'/users/'+u.id+'/unlock',{method:'POST',
        headers:{'X-Company-Id':String(u.companyId),'X-Company-Mode':'company'}});
      if (!response.ok) throw new Error();
      update('Блокировка снята');
    } catch { update('Не удалось снять блокировку'); }
  };
  const zone=useCompanyZone();
  // Block another confirmation immediately, including clicks before React renders.
  const inFlight = React.useRef(new Set());
  const [busyUsers, setBusyUsers] = React.useState(new Set());
  const accessKey = u => [u.companyId, u.id].join('/');
  const accessBusy = u => busyUsers.has(accessKey(u));
  const changeAccess = async (target, enable, reason) => {
    const key = accessKey(target);
    if (inFlight.current.has(key)) return;
    inFlight.current.add(key);
    setBusyUsers(new Set(inFlight.current));
    try {
      const request = enable ? toggleUserActive(target, true) : deleteUser(target, reason);
      if (request) await request;
    } finally {
      inFlight.current.delete(key);
      setBusyUsers(new Set(inFlight.current));
    }
  };
  const [pendingEnable,setPendingEnable]=React.useState(null);
  const enableTarget=pendingEnable && users.find(u=>u.id===pendingEnable.id &&
    u.companyId===pendingEnable.companyId && u.active===false);
  const [pendingDisable, setPendingDisable] = React.useState(null);
  const [disableReason, setDisableReason] = React.useState('');
  const [accessPreview, setAccessPreview] = React.useState(null);
  const loadAccessPreview = async (target) => {
    setAccessPreview(null);
    if (!API || !(Number(target?.staffId) > 0)) return;
    try {
      setAccessPreview(await loadStaffLifecycle(API, target.staffId));
    } catch {
      setAccessPreview(null);
    }
  };
  const disableTarget = pendingDisable && users.find(u => u.id===pendingDisable.id &&
    u.companyId===pendingDisable.companyId && u.active!==false && u.id!==user.id);
  const requestDisable = u => {
    setPendingDisable(u);
    setDisableReason('');
    loadAccessPreview(u);
  };
  const openNewUser = () => {
    setShowForm(!showForm);
    setEditingItem(null);
    setNewUser(createUserForm());
  };
  const [inviteProjectId, setInviteProjectId] = React.useState('');
  const [inviteProjectIds, setInviteProjectIds] = React.useState([]);
  const [invitePackages, setInvitePackages] = React.useState([]);
  const [messengerAccounts, setMessengerAccounts] = React.useState([]);
  const [maxInternalChannels, setMaxInternalChannels] = React.useState([]);
  const [messengerLoading, setMessengerLoading] = React.useState(false);
  const [maxBindingUser, setMaxBindingUser] = React.useState(null);
  const [maxBindingForm, setMaxBindingForm] = React.useState({externalUserId:'',chatId:'',displayName:'',enabled:true});
  const loadMessengerAccounts = React.useCallback(async () => {
    if (!API) return;
    setMessengerLoading(true);
    try {
      const [accountsRes, channelsRes] = await Promise.all([
        fetch(API + '/messenger-accounts'),
        fetch(API + '/messenger-channels?provider=max&channel_type=internal'),
      ]);
      const accountsData = await accountsRes.json().catch(() => ({}));
      const channelsData = await channelsRes.json().catch(() => ({}));
      setMessengerAccounts(Array.isArray(accountsData.items) ? accountsData.items : []);
      setMaxInternalChannels(Array.isArray(channelsData.items) ? channelsData.items : []);
    } catch (_error) {
      setMessengerAccounts([]);
      setMaxInternalChannels([]);
    } finally {
      setMessengerLoading(false);
    }
  }, [API]);
  React.useEffect(() => {
    loadMessengerAccounts();
  }, [loadMessengerAccounts]);
  const maxAccountByUserId = React.useMemo(() => {
    const map = new Map();
    (messengerAccounts || []).filter(item => item.provider === 'max' && item.userId).forEach(item => {
      if (!map.has(Number(item.userId))) map.set(Number(item.userId), item);
    });
    return map;
  }, [messengerAccounts]);
  const maxBindingCandidates = React.useMemo(() => {
    const linkedUserIds = new Set(
      (messengerAccounts || [])
        .filter(item => item.provider === 'max' && item.externalUserId)
        .map(item => String(item.externalUserId))
    );
    const seen = new Set();
    return (maxInternalChannels || [])
      .map(channel => {
        const metadata = channel?.metadata || {};
        const userId = String(metadata.lastUserId || '').trim();
        if (!userId || seen.has(userId)) return null;
        seen.add(userId);
        const rawChatId = String(channel.chatId || '').trim();
        const safeChatId = rawChatId && !rawChatId.startsWith('-') ? rawChatId : userId;
        return {
          userId,
          chatId: safeChatId,
          displayName: metadata.lastUserName || channel.title || userId,
          title: channel.title || rawChatId || userId,
          source: metadata.isChannel ? 'канал' : rawChatId.startsWith('-') ? 'группа' : 'личный чат',
          updatedAt: channel.updatedAt || '',
          linked: linkedUserIds.has(userId),
        };
      })
      .filter(Boolean)
      .slice(0, 8);
  }, [maxInternalChannels, messengerAccounts]);
  const applyMaxBindingCandidate = (candidate) => {
    if (!candidate) return;
    setMaxBindingForm({
      ...maxBindingForm,
      externalUserId: candidate.userId,
      chatId: candidate.chatId || candidate.userId,
      displayName: candidate.displayName || maxBindingUser?.name || '',
      enabled: true,
    });
  };
  const openMaxBinding = (u) => {
    const existing = maxAccountByUserId.get(Number(u.id)) || null;
    setMaxBindingUser(u);
    setMaxBindingForm({
      externalUserId: existing?.externalUserId || '',
      chatId: existing?.chatId || existing?.externalUserId || '',
      displayName: existing?.displayName || u.name || '',
      enabled: existing ? existing.enabled !== false : true,
    });
  };
  const saveMaxBinding = async (enabledOverride = null) => {
    if (!maxBindingUser?.id) return;
    const enabled = enabledOverride === null ? maxBindingForm.enabled !== false : Boolean(enabledOverride);
    const externalUserId = String(maxBindingForm.externalUserId || '').trim();
    const chatId = String(maxBindingForm.chatId || '').trim();
    if (!externalUserId && !chatId) {
      alert('Укажите MAX userId или chatId');
      return;
    }
    const res = await fetch(API + '/messenger-accounts', {
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify({
        provider:'max',
        userId:maxBindingUser.id,
        externalUserId,
        chatId,
        displayName:maxBindingForm.displayName || maxBindingUser.name || '',
        enabled,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      alert(data.detail || data.error || 'Не удалось сохранить MAX-связку');
      return;
    }
    await loadMessengerAccounts();
    setMaxBindingUser(null);
  };

  const editUser = (u) => {
    setEditingItem(u);
    setNewUser(createUserForm({
      name: u.name,
      email: u.email,
      password: '',
      role: u.role,
      projectId: u.projectId || '',
      projectName: u.projectName || '',
      assignedProjects: Array.isArray(u.assignedProjects) ? u.assignedProjects : [],
      assignedPackages: Array.isArray(u.assignedPackages) ? u.assignedPackages : [],
      active: u.active !== false,
    }));
    setShowForm(true);
  };

  const generatePassword = () => {
    const password = generateTempPassword();
    setNewUser({...newUser, password});
    navigator.clipboard?.writeText(password).catch(() => {});
  };

  const updateProject = (projectId) => {
    const project = projects.find(p => p.id === Number(projectId));
    const projectName = project ? project.name : '';
    const assignedProjects = projectName ? [projectName] : [];
    setNewUser({...newUser, projectId, projectName, assignedProjects, assignedPackages: []});
  };
  const projectScopedRoles = ['снабженец','кладовщик','заказчик','прораб','главный_инженер','технадзор','стройконтроль','мастер','субподрядчик','бригадир'];
  const objectAssignmentRoles = ['снабженец','кладовщик'];
  const toggleAssignedObject = (project) => {
    const current = Array.isArray(newUser.assignedProjects) ? newUser.assignedProjects : [];
    const next = current.includes(project.name) ? current.filter(name => name !== project.name) : [...current, project.name];
    const only = next.length === 1 ? projects.find(item => item.name === next[0]) : null;
    setNewUser({
      ...newUser,
      assignedProjects: next,
      projectId: only ? only.id : '',
      projectName: only ? only.name : '',
    });
  };
  const multiObjectInvite = PROJECT_OBJECT_ROLES.includes(newInviteRole) && newInviteRole !== 'заказчик';
  const selectedInviteProjects = multiObjectInvite
    ? projects.filter(project => inviteProjectIds.includes(project.id))
    : projects.filter(project => String(project.id) === String(inviteProjectId));
  const selectedInviteNames = new Set(selectedInviteProjects.map(project => project.name));
  const invitePackageOptions = Array.from(new Set(estimatesList
    .filter(e => selectedInviteNames.has(e.projectName || e.project_name || e.project || ''))
    .map(e => (e.workPackage || e.work_package || 'Основная').trim() || 'Основная')));
  const companyRoles = COMPANY_USER_ROLES.filter(r => user?.role !== 'зам_директора' || !['директор','зам_директора'].includes(r));
  const packageScopedRoles = ['прораб','мастер','субподрядчик','бригадир'];
  const performerRoles = ['мастер','субподрядчик','бригадир'];
  const canCreateStaffCard = ['директор','зам_директора'].includes(user?.role);
  const projectPackageOptions = Array.from(new Set(
    (estimatesList || [])
      .filter(e => (e.projectName || e.project_name || e.project || '') === (newUser.projectName || ''))
      .map(e => (e.workPackage || e.work_package || 'Основная').trim() || 'Основная')
      .filter(Boolean)
  )).sort((a, b) => a.localeCompare(b, 'ru'));
  const toggleAssignedPackage = (pkg) => {
    const current = Array.isArray(newUser.assignedPackages) ? newUser.assignedPackages : [];
    const next = current.includes(pkg) ? current.filter(x => x !== pkg) : [...current, pkg];
    setNewUser({...newUser, assignedPackages: next});
  };
  const handleRoleChange = (role) => {
    const keepProject = projectScopedRoles.includes(role);
    const keepPackages = packageScopedRoles.includes(role);
    setNewUser({
      ...newUser,
      role,
      createStaffCard: !editingItem && canCreateStaffCard && performerRoles.includes(role),
      projectId: keepProject ? newUser.projectId : '',
      projectName: keepProject ? newUser.projectName : '',
      assignedProjects: keepProject ? (newUser.assignedProjects || []) : [],
      assignedPackages: keepPackages ? (newUser.assignedPackages || []) : [],
    });
  };

  return (
    <div>
      {maxBindingUser&&(
        <div style={{position:'fixed',inset:0,zIndex:1800,background:'rgba(0,0,0,.55)',display:'flex',alignItems:'center',justifyContent:'center',boxSizing:'border-box',paddingTop:'max(18px, var(--safe-top))',paddingRight:'max(18px, var(--safe-right))',paddingBottom:'max(18px, var(--safe-bottom))',paddingLeft:'max(18px, var(--safe-left))'}}>
          <div style={{...card,width:'100%',maxWidth:'520px',padding:'20px',boxShadow:'0 18px 60px rgba(0,0,0,.35)'}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:'12px',marginBottom:'14px'}}>
              <div>
                <h3 style={{color:C.text,margin:'0 0 4px',fontWeight:'800'}}>Привязка MAX</h3>
                <p style={{color:C.textSec,margin:0,fontSize:'12px'}}>{maxBindingUser.name} · {ROLE_LABELS[maxBindingUser.role] || maxBindingUser.role}</p>
                <p style={{color:C.textSec,margin:'6px 0 0',fontSize:'12px'}}>MAX — дополнительный канал по выбору. Повтор доставки не создаёт вторую задачу.</p>
              </div>
              <button aria-label="Закрыть" title="Закрыть" onClick={()=>setMaxBindingUser(null)} style={{...btnG,padding:'6px 8px'}}><X size={14}/></button>
            </div>
            <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,240px),1fr))',gap:'10px'}}>
              <input placeholder="MAX userId" value={maxBindingForm.externalUserId} onChange={e=>setMaxBindingForm({...maxBindingForm,externalUserId:e.target.value})} style={{...inp,marginBottom:0}}/>
              <input placeholder="MAX chatId" value={maxBindingForm.chatId} onChange={e=>setMaxBindingForm({...maxBindingForm,chatId:e.target.value})} style={{...inp,marginBottom:0}}/>
              <input placeholder="Имя в MAX" value={maxBindingForm.displayName} onChange={e=>setMaxBindingForm({...maxBindingForm,displayName:e.target.value})} style={{...inp,marginBottom:0}}/>
              <select value={maxBindingForm.enabled?'on':'off'} onChange={e=>setMaxBindingForm({...maxBindingForm,enabled:e.target.value==='on'})} style={{...inp,marginBottom:0}}>
                <option value="on">Связка активна</option>
                <option value="off">Связка отключена</option>
              </select>
            </div>
            <div style={{marginTop:'12px',padding:'10px',border:'1.5px solid '+C.border,borderRadius:'10px',backgroundColor:C.bg}}>
              <b style={{display:'block',color:C.text,fontSize:'12px',marginBottom:'4px'}}>Mini-app URL для бота</b>
              <code style={{display:'block',color:C.accent,fontSize:'12px',wordBreak:'break-all'}}>{window.location.origin + '/max-app'}</code>
            </div>
            <div style={{marginTop:'12px',padding:'10px',border:'1.5px solid '+C.border,borderRadius:'10px',backgroundColor:C.bg}}>
              <div style={{display:'flex',justifyContent:'space-between',gap:'10px',alignItems:'center',marginBottom:'8px'}}>
                <b style={{display:'block',color:C.text,fontSize:'12px'}}>Последние MAX-контакты</b>
                <button onClick={loadMessengerAccounts} style={{...btnG,padding:'5px 8px',fontSize:'11px'}}><RefreshCw size={11}/>{messengerLoading ? '...' : 'Обновить'}</button>
              </div>
              {maxBindingCandidates.length === 0 && <p style={{color:C.textSec,margin:0,fontSize:'12px'}}>Напишите боту команду <b>id</b> или <b>тест</b>, затем обновите список.</p>}
              {maxBindingCandidates.map(candidate => (
                <div key={candidate.userId} style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:'8px',borderTop:'1px solid '+C.border,padding:'8px 0'}}>
                  <div style={{minWidth:0}}>
                    <b style={{display:'block',color:C.text,fontSize:'12px',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{candidate.displayName || candidate.userId}</b>
                    <span style={{display:'block',color:C.textSec,fontSize:'11px',wordBreak:'break-all'}}>userId {candidate.userId} · {candidate.source}</span>
                    {candidate.linked && <span style={{...badge(C.success,C.successLight,C.successBorder),fontSize:'10px',marginTop:'4px'}}>уже связан</span>}
                  </div>
                  <SubmitButton onClick={()=>applyMaxBindingCandidate(candidate)} disabled={candidate.linked} style={{...btnG,padding:'5px 9px',fontSize:'11px',opacity:candidate.linked?0.55:1}}>Подставить</SubmitButton>
                </div>
              ))}
            </div>
            <div style={{alignItems:'center',display:'flex',gap:'10px',marginTop:'15px',flexWrap:'wrap'}}>
              <SubmitButton onClick={()=>saveMaxBinding()} style={btnO}><Check size={14}/>Сохранить</SubmitButton>
              <SubmitButton onClick={()=>saveMaxBinding(false)} style={btnG}><X size={14}/>Отключить</SubmitButton>
              <button onClick={()=>setMaxBindingUser(null)} style={btnG}>Отмена</button>
            </div>
          </div>
        </div>
      )}
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'20px',flexWrap:'wrap',gap:'10px'}}>
        <div style={{alignItems:'center',display:'flex',gap:'8px',flexWrap:'wrap'}}>
          <button onClick={openNewUser} style={btnO}><Plus size={14}/>Новый пользователь</button>
          <button onClick={()=>setShowInvites(!showInvites)} style={btnG}><Plus size={14}/>Коды приглашений</button>
        </div>
        <input placeholder="Поиск..." value={searchUser} onChange={e=>setSearchUser(e.target.value)} style={{...inp,marginBottom:0,width:'220px'}}/>
      </div>

      <SeatSummary capacity={users.find(u=>u.userCapacity)?.userCapacity} {...{users,user,card,btnR}} onDisable={requestDisable} accessBusy={accessBusy}/>
      {user.role==='директор' && users.filter(u=>u.active!==false && u.loginBlocked).map(u=>{
        const state=unlockResult[[u.companyId,u.id].join('/')];
        return <div key={u.id} role="status" style={{...card,padding:12}}>
          {u.name} · {state || 'Вход заблокирован'}{' '}
          {(!state || state.startsWith('Не удалось')) && <button type="button" style={btnO}
            onClick={()=>unlock(u)}>Снять блокировку</button>}
        </div>;
      })}
      {enableTarget && <div role="dialog" aria-modal="true" aria-label="Включить сотрудника?"
        style={{position:'fixed',inset:0,background:'rgba(0,0,0,.45)',display:'grid',placeItems:'center',zIndex:1850,padding:16}}
        onKeyDown={e=>{if(e.key==='Escape') setPendingEnable(null);}}>
        <div style={{...card,backgroundColor:C.bgWhite||'white',padding:20,maxWidth:460}}>
          <b>Включить вход для {enableTarget.name}?</b>
          <p>Компания: {lifecycleCompanyLabel(accessPreview, companyContext, enableTarget.companyId)}</p>
          <p>Объекты: {lifecycleProjectLabel(accessPreview, enableTarget)}</p>
          <p>Полномочия: {lifecycleRoleLabel(accessPreview, enableTarget, ROLE_LABELS)}</p>
          {lifecycleWarningLines(accessPreview).map(line => <p key={line} role="status">{line}</p>)}
          <p>Вернётся прежний доступ без новых прав. Если сотрудник уволен, сначала восстановите карточку в персонале.</p>
          <button type="button" style={btnGr} onClick={()=>{
            setPendingEnable(null);
            changeAccess(enableTarget, true);
          }}>Да</button>
          <button type="button" autoFocus style={btnG} onClick={()=>setPendingEnable(null)}>Нет</button>
        </div>
      </div>}
      {disableTarget && <div role="dialog" aria-modal="true" aria-label="Отключение доступа"
        style={{position:'fixed',inset:0,background:'rgba(0,0,0,.45)',display:'grid',placeItems:'center',zIndex:1850,padding:16}}
        onKeyDown={e=>{if(e.key==='Escape') setPendingDisable(null);}}>
        <div style={{...card,backgroundColor:C.bgWhite||'white',padding:20,maxWidth:460}}>
          <b>Отключить вход для {disableTarget.name}?</b>
          <p>Это отключение входа, а не увольнение. История, долги и выдачи останутся в системе. Сотрудник увидит причину при входе.</p>
          <p>Компания: {lifecycleCompanyLabel(accessPreview, companyContext, disableTarget.companyId)}</p>
          <p>Объекты: {lifecycleProjectLabel(accessPreview, disableTarget)}</p>
          <p>Полномочия: {lifecycleRoleLabel(accessPreview, disableTarget, ROLE_LABELS)}</p>
          {lifecycleWarningLines(accessPreview).map(line => <p key={line} role="status">{line}</p>)}
          <input autoFocus aria-label="Причина отключения" placeholder="Причина отключения" value={disableReason}
            maxLength={240} onChange={e=>setDisableReason(e.target.value)} style={inp}/>
          <div style={{alignItems:'center',display:'flex',flexWrap:'wrap',gap:8,marginTop:12}}>
            <button type="button" style={btnG} onClick={()=>setPendingDisable(null)}>Отмена</button>
            <button type="button" style={btnR} disabled={!disableReason.trim()} onClick={()=>{
              changeAccess(disableTarget, false, disableReason.trim());
              setPendingDisable(null);
            }}>Подтвердить отключение</button>
          </div>
        </div>
      </div>}
      {accessMessage ? <p role="alert" style={{color:C.danger||'#b91c1c',margin:'0 0 12px'}}>{accessMessage}</p> : null}
      {showForm&&(<div style={{...card,padding:'20px',marginBottom:'20px'}}>
        <h3 style={{color:C.text,marginBottom:'15px',fontWeight:'700'}}>{editingItem?'Редактировать':'Новый пользователь'}</h3>
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,240px),1fr))',gap:'10px'}}>
          <input placeholder="Имя *" value={newUser.name} onChange={e=>setNewUser({...newUser,name:e.target.value})} style={{...inp,marginBottom:0}}/>
          <input type="email" placeholder="Email *" value={newUser.email} onChange={e=>setNewUser({...newUser,email:e.target.value})} style={{...inp,marginBottom:0}}/>
          <div style={{display:'flex',gap:'6px'}}>
            <input type="password" autoComplete="new-password" placeholder={editingItem?'Новый пароль (если меняем)':'Пароль *'} value={newUser.password} onChange={e=>setNewUser({...newUser,password:e.target.value})} style={{...inp,marginBottom:0,flex:1,minWidth:0}}/>
            <button aria-label="Сгенерировать и скопировать пароль" onClick={generatePassword} title="Сгенерировать и скопировать пароль" style={{...btnG,padding:'6px 10px',margin:0}}><RefreshCw size={13}/></button>
          </div>
          <select aria-label="Роль сотрудника" value={newUser.role} onChange={e=>handleRoleChange(e.target.value)} style={{...inp,marginBottom:0}}>{companyRoles.map(r=><option key={r} value={r}>{ROLE_LABELS[r]||r}</option>)}</select>
          {!editingItem && canCreateStaffCard && performerRoles.includes(newUser.role) && (
            <div style={{border:'1px solid '+C.border,borderRadius:8,padding:10}}>
              <label style={{display:'flex',alignItems:'flex-start',gap:8,color:C.text}}>
                <input type="checkbox" checked={newUser.createStaffCard===true}
                  onChange={e=>setNewUser({...newUser,createStaffCard:e.target.checked})}/>
                Создать связанную карточку сотрудника для расчётов
              </label>
              <small style={{color:C.textSec}}>Условия оплаты заполните в «Персонале». Если карточка уже есть, назначьте доступ из неё.</small>
            </div>
          )}
          {projectScopedRoles.includes(newUser.role) && !objectAssignmentRoles.includes(newUser.role) && (<select aria-label="Объект сотрудника" value={newUser.projectId} onChange={e=>updateProject(e.target.value)} style={{...inp,marginBottom:0}}><option value=''>Привязать к проекту *</option>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select>)}
          {objectAssignmentRoles.includes(newUser.role) && (
            <fieldset aria-label="Объекты сотрудника" style={{gridColumn:'1 / -1',border:'1.5px solid '+(C.border||'#ccc'),borderRadius:'8px',padding:'8px 10px'}}>
              <legend style={{fontSize:'12px',color:C.textSec}}>Объекты этой компании</legend>
              {projects.map(project => (
                <label key={project.id} style={{display:'block',fontSize:'13px',color:C.text}}>
                  <input type="checkbox" aria-label={project.name} checked={(newUser.assignedProjects||[]).includes(project.name)} onChange={() => toggleAssignedObject(project)} /> {project.name}
                </label>
              ))}
              {projects.length === 0 && <span style={{color:C.textSec,fontSize:'12px'}}>В компании пока нет объектов.</span>}
            </fieldset>
          )}
          {packageScopedRoles.includes(newUser.role)&&newUser.projectName&&(
            <div style={{gridColumn:'span 2',border:'1.5px solid '+C.border,borderRadius:'10px',padding:'10px',backgroundColor:C.bg}}>
              <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:'10px',marginBottom:'8px'}}>
                <b style={{color:C.text,fontSize:'12px'}}>Пакеты работ по объекту</b>
                <span style={{color:C.textSec,fontSize:'11px'}}>{(newUser.assignedPackages||[]).length || (newUser.role==='прораб' ? 'все для прораба' : 0)} выбрано</span>
              </div>
              <div style={{display:'flex',flexWrap:'wrap',gap:'8px'}}>
                {projectPackageOptions.map(pkg => (
                  <label key={pkg} style={{display:'inline-flex',alignItems:'center',gap:'6px',border:'1.5px solid '+((newUser.assignedPackages||[]).includes(pkg)?C.accent:C.border),borderRadius:'999px',padding:'6px 10px',color:C.text,fontSize:'12px',cursor:'pointer'}}>
                    <input type='checkbox' checked={(newUser.assignedPackages||[]).includes(pkg)} onChange={()=>toggleAssignedPackage(pkg)} style={{width:'14px',height:'14px'}}/>
                    {pkg}
                  </label>
                ))}
                {projectPackageOptions.length===0&&<span style={{color:C.textSec,fontSize:'12px'}}>По объекту пока нет активных смет с пакетами работ.</span>}
              </div>
              <p style={{margin:'8px 0 0',color:C.textSec,fontSize:'11px'}}>
                Мастер, субподрядчик и бригадир видят только выбранные пакеты. Прораб без выбора получает все активные пакеты объекта автоматически.
              </p>
            </div>
          )}
          {editingItem && newUser.active===false && editingItem.active!==false &&
            <input aria-label="Причина отключения" placeholder="Причина отключения для сотрудника" maxLength={240}
              value={newUser.disabledReason||''} onChange={e=>setNewUser({...newUser,disabledReason:e.target.value})} style={inp}/>}
          {editingItem&&(<select value={newUser.active===false?'off':'on'} onChange={e=>setNewUser({...newUser,active:e.target.value==='on'})} style={{...inp,marginBottom:0}}><option value='on'>Аккаунт активен</option><option value='off'>Аккаунт отключён</option></select>)}
        </div>
        <div style={{alignItems:'center',flexWrap:'wrap',display:'flex',gap:'10px',marginTop:'15px'}}><SubmitButton onClick={saveUser} style={btnO}><Check size={14}/>{editingItem?'Сохранить':'Создать'}</SubmitButton><button onClick={()=>{setShowForm(false);setEditingItem(null);}} style={btnG}><X size={14}/>Отмена</button></div>
      </div>)}

      {showInvites&&(<div style={{...card,padding:'20px',marginBottom:'20px'}}>
        <h3 style={{color:C.text,marginBottom:'15px',fontWeight:'700'}}>Коды приглашений</h3>
        <div style={{display:'flex',flexWrap:'wrap',gap:'10px',marginBottom:'15px',alignItems:'center'}}>
          <select aria-label="Роль приглашённого" value={newInviteRole} onChange={e=>{setNewInviteRole(e.target.value);setInviteProjectId('');setInviteProjectIds([]);setInvitePackages([]);}} style={{...inp,marginBottom:0,width:'200px'}}>{companyRoles.map(r=><option key={r} value={r}>{ROLE_LABELS[r]||r}</option>)}</select>
          {projectScopedRoles.includes(newInviteRole) && !multiObjectInvite && <select aria-label="Объект приглашённого" value={inviteProjectId} onChange={e=>{setInviteProjectId(e.target.value);setInvitePackages([]);}} style={inp}>
            <option value="">Выберите объект</option>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
          </select>}
          {multiObjectInvite && <fieldset aria-label="Объекты приглашённого" style={{border:'1.5px solid '+(C.border||'#ccc'),borderRadius:'8px',padding:'8px 10px'}}>
            <legend style={{fontSize:'12px',color:C.textSec}}>Объекты этой компании</legend>
            {projects.map(project=><label key={project.id} style={{display:'block',fontSize:'13px',color:C.text}}>
              <input type="checkbox" aria-label={project.name} checked={inviteProjectIds.includes(project.id)} onChange={()=>{
                setInviteProjectIds(current=>current.includes(project.id)?current.filter(id=>id!==project.id):[...current,project.id]);
                setInvitePackages([]);
              }}/> {project.name}
            </label>)}
            {projects.length===0 && <span style={{color:C.textSec,fontSize:'12px'}}>В компании пока нет объектов.</span>}
          </fieldset>}
          {['мастер','субподрядчик','бригадир'].includes(newInviteRole) && <div>{invitePackageOptions.map(pkg=><label key={pkg} style={{display:'block'}}>
            <input type="checkbox" checked={invitePackages.includes(pkg)} onChange={()=>setInvitePackages(old=>old.includes(pkg)?old.filter(v=>v!==pkg):[...old,pkg])}/>{pkg}
          </label>)}{selectedInviteProjects.length>0 && !invitePackageOptions.length && <span>Добавьте смету с пакетом работ для этого объекта.</span>}</div>}
          <button onClick={()=>{
            if (PROJECT_OBJECT_ROLES.includes(newInviteRole)) {
              const chosen = newInviteRole==='заказчик' ? inviteProjectId : inviteProjectIds.length;
              if (!chosen) { alert('Назначьте хотя бы один объект'); return; }
            }
            createInvite(newInviteRole==='заказчик' || !multiObjectInvite
              ? {projectId:inviteProjectId,assignedPackages:invitePackages}
              : {projectId:'',projectIds:inviteProjectIds,assignedPackages:invitePackages});
          }} style={btnO}><Plus size={14}/>Создать код</button>
        </div>
        {inviteCodes.filter(c=>!c.used||c.revoked).map(c=>(
          <InvitationRow key={c.id} invite={c} label={ROLE_LABELS[c.role]||c.role}
            {...{C,btnG,btnR,deleteInvite}}/>
        ))}
      </div>)}

      {ROLE_GROUPS.map(group=>{
        const groupUsers = users.filter(u=>group.roles.includes(u.role)&&u.name.toLowerCase().includes(searchUser.toLowerCase()));
        if(groupUsers.length===0) return null;
        const isOpen = expandedGroup === group.key;
        return(<div key={group.key} style={{...card,marginBottom:'10px'}}>
          <div style={{padding:'14px 18px',cursor:'pointer',display:'flex',justifyContent:'space-between',alignItems:'center'}} onClick={()=>setExpandedGroup(isOpen?null:group.key)}>
            <div style={{display:'flex',alignItems:'center',gap:'10px'}}><div style={{width:'10px',height:'10px',borderRadius:'50%',backgroundColor:group.color}}/><b style={{color:C.text,fontSize:'14px'}}>{group.label}</b><span style={{...badge(group.color,C.bgWhite,C.border)}}>{groupUsers.length}</span></div>
            {isOpen?<ChevronUp size={16} color={C.textMuted}/>:<ChevronDown size={16} color={C.textMuted}/>}
          </div>
          {isOpen&&(<div style={{borderTop:'1.5px solid '+C.border,padding:'10px 18px'}}>
            {groupUsers.map(u=>(<div key={u.id} style={{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'10px 0',borderBottom:'1px solid '+C.border,opacity:u.active===false?0.58:1}}>
              <div style={{display:'flex',alignItems:'center',gap:'10px'}}>
                <div style={{width:'36px',height:'36px',borderRadius:'10px',backgroundColor:roleColor(u.role),display:'flex',alignItems:'center',justifyContent:'center',color:'white',fontWeight:'700',fontSize:'14px'}}>{u.name.charAt(0)}</div>
                <div>
                  <b style={{fontSize:'13px',color:C.text}}>{u.name}</b>
                  {u.active===false && <p style={{fontSize:12,overflowWrap:'anywhere'}}>
                    {u.disabledBy || u.disabledAt || u.disabledReason
                      ? [u.disabledBy,u.disabledAt && companyStamp(u.disabledAt,zone),u.disabledReason].filter(Boolean).join(' · ')
                      : 'История отключения не сохранилась'}
                  </p>}
                  <p style={{color:C.textSec,margin:'2px 0',fontSize:'12px'}}>{u.email+' · '+(ROLE_LABELS[u.role]||u.role)}{u.projectName?' · '+u.projectName:''}</p>
                  <div style={{display:'flex',gap:'5px',flexWrap:'wrap'}}>
                    {(() => {
                      const maxAccount = maxAccountByUserId.get(Number(u.id));
                      if (maxAccount) {
                        return <span style={{...badge(maxAccount.enabled===false?C.warning:C.success,maxAccount.enabled===false?C.warningLight:C.successLight,maxAccount.enabled===false?C.warningBorder:C.successBorder),fontSize:'10px'}}>MAX {maxAccount.enabled===false?'отключён':'связан'}</span>;
                      }
                      return <span style={{...badge(C.textMuted,C.bg,C.border),fontSize:'10px'}}>MAX не связан</span>;
                    })()}
                    {u.active===false&&<span style={{...badge(C.danger,C.dangerLight,C.dangerBorder),fontSize:'10px'}}>Доступ отключён</span>}
                    {u.twoFactorRequired&&<span style={{...badge(u.twoFactorEnabled?C.success:C.warning,u.twoFactorEnabled?C.successLight:C.warningLight,u.twoFactorEnabled?C.successBorder:C.warningBorder),fontSize:'10px'}}>{u.twoFactorEnabled?'2FA включена':'Нужна 2FA'}</span>}
                  </div>
                </div>
              </div>
              <div style={{alignItems:'center',flexWrap:'wrap',display:'flex',gap:'8px'}}>
                <button onClick={()=>openMaxBinding(u)} title={messengerLoading?'Связки загружаются':'Привязать MAX'} style={{...btnG,padding:'5px 10px',fontSize:'11px'}}>MAX</button>
                <button aria-label="Редактировать" title="Редактировать" onClick={()=>editUser(u)} style={{...btnG,padding:'5px 10px',fontSize:'11px'}}><Edit2 size={11}/></button>
                {u.twoFactorEnabled&&<button onClick={()=>resetUserTwoFactor?.(u)} title="Сбросить 2FA" style={{...btnG,padding:'5px 8px',fontSize:'11px'}}>2FA</button>}
                {accessBusy(u) && <span role="status">Сохраняем…</span>}
                {u.active===false?<button  title={"Включить доступ " + u.name} disabled={accessBusy(u)} aria-label={"Включить доступ " + u.name} onClick={()=>{setPendingEnable(u); loadAccessPreview(u);}} style={{...btnGr,padding:'5px 8px',fontSize:'11px'}}><Check size={11}/></button>:u.id!==user.id&&<button disabled={accessBusy(u)} aria-label={"Отключить доступ " + u.name} title="Отключить вход. История останется в системе." onClick={()=>requestDisable(u)} style={{...btnR,padding:'5px 8px',fontSize:'11px'}}><X size={11}/> Отключить доступ</button>}
              </div>
            </div>))}
          </div>)}
        </div>);
      })}
    </div>
  );
}

export default UsersPage;
