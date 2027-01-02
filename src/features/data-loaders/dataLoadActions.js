import { profileLaterRemembered } from '../master-cabinet/profileLater';

export function projectChatCacheKey(companyId, projectName) {
  const id = Number(companyId);
  const name = String(projectName || '').trim();
  if (!Number.isInteger(id) || id <= 0 || !name) return '';
  return `${id}:${name}`;
}

export function projectChatFeed(cache, companyId, projectName) {
  const key = projectChatCacheKey(companyId, projectName);
  if (!key || !Array.isArray(cache?.[key])) {
    return {key, messages: [], loaded: false};
  }
  return {key, messages: cache[key], loaded: true};
}

export const createDataLoadActions = ({
  API,
  companyId,
  setChecklistItems,
  setChecklists,
  setMasterProfile,
  setPricelistItems,
  setProjectChatMessages,
  setShowProfileForm,
  user,
}) => {
  const loadMasterProfile = async () => {
    try {
      const profile = await fetch(API + '/master-profile/' + user.id).then(r => r.json());
      setMasterProfile(profile);
      if (!profile.profileCompleted && !profileLaterRemembered(user.id)) setShowProfileForm(true);
    } catch (e) {}
  };

  const loadPricelistItems = async (plId) => {
    setPricelistItems([]);
    if (!Number.isSafeInteger(Number(plId)) || Number(plId) <= 0) return;
    try {
      const response = await fetch(API + '/pricelists/' + plId + '/items');
      if (!response.ok) return;
      const items = await response.json();
      if (Array.isArray(items)) setPricelistItems(items);
    } catch {
      // Keep the selection empty if the directory is unavailable.
    }
  };

  const loadProjectChat = async (projectName) => {
    const key = projectChatCacheKey(companyId, projectName);
    if (!key) return [];
    try {
      const msgs = await fetch(API + '/project-chat/' + encodeURIComponent(projectName)).then(r => r.json()).catch(() => []);
      const list = Array.isArray(msgs) ? msgs : [];
      setProjectChatMessages(prev => ({ ...prev, [key]: list }));
      return list;
    } catch (e) {
      return [];
    }
  };

  const loadChecklistItems = async (checklistId) => {
    let items;
    try {
      const response = await fetch(API + '/checklist-items/' + checklistId);
      if (response.ok) items = await response.json();
    } catch {
      // A failed read must not overwrite the saved summary with zeroes.
    }
    if (!Array.isArray(items)) {
      setChecklistItems(prev => ({ ...prev, [checklistId]: null }));
      return;
    }
    setChecklistItems(prev => ({ ...prev, [checklistId]: items }));
    const checkedCount = items.filter(item => item.checked).length;
    setChecklists(prev => prev.map(row => row.id === checklistId
      ? { ...row, itemCount: items.length, checkedCount }
      : row));
  };

  return {
    loadChecklistItems,
    loadMasterProfile,
    loadPricelistItems,
    loadProjectChat,
  };
};
