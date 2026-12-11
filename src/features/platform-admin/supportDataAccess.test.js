import { directorUserForSupportView, startSupportDataView, supportSessionHeaderValue, SUPPORT_DATA_VIEW_KEY } from './supportDataAccess';

describe('support data view', () => {
  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  test('turns a platform employee into the director of the chosen company', () => {
    const user = {id: 15, role: 'platform_support', name: 'Ирина', companyId: 1};
    startSupportDataView(user, {
      id: 8,
      companyId: 2,
      companyName: 'Ромашка',
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      accessMode: 'read',
      actorUserId: 15,
      actorName: 'Ирина',
    });
    const viewed = directorUserForSupportView(user);
    expect(viewed.role).toBe('директор');
    expect(viewed.companyId).toBe(2);
    expect(viewed.platformRole).toBe('platform_support');
    expect(viewed.supportView).toBe(true);
    expect(supportSessionHeaderValue()).toBe('8');
  });

  test('treats company 1 the same and ignores another employee', () => {
    const owner = {id: 1, role: 'system_owner', name: 'Владелец'};
    startSupportDataView(owner, {
      id: 3,
      companyId: 1,
      companyName: 'АльянсСтрой',
      expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      accessMode: 'write',
      actorUserId: 1,
    });
    expect(startSupportDataView(owner, {
      id: 4,
      companyId: 2,
      expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      actorUserId: 99,
    })).toBe(false);
    expect(directorUserForSupportView(owner).companyId).toBe(1);
    expect(directorUserForSupportView({id: 9, role: 'platform_admin', name: 'Другой'})).toBeNull();
    expect(sessionStorage.getItem(SUPPORT_DATA_VIEW_KEY)).toBeNull();
  });
});
