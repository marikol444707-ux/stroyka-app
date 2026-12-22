import {
  clearPrivateBrowserStorage,
  hydratePrivateSetters,
  privateStorageKey,
  readPrivateJson,
  writePrivateJson,
} from './privateBrowserStorage';

const user = (id) => ({ id, role: 'директор', email: `user${id}@example.test`, name: `User ${id}` });

const selectCompany = (id, companyId) => {
  localStorage.setItem('user', JSON.stringify(user(id)));
  localStorage.setItem(`stroyka.companyContext.v1.${id}`, JSON.stringify({ mode: 'company', companyId }));
};

describe('private browser storage', () => {
  afterEach(() => localStorage.clear());

  test('two users and companies do not read each other or the old shared keys', () => {
    localStorage.setItem('weatherLog', JSON.stringify([{ projectName: 'Чужой объект из общего ключа' }]));
    localStorage.setItem('activityLog', JSON.stringify([{ action: 'Чужое действие', user: 'Директор QA-02' }]));
    selectCompany(7, 2);
    writePrivateJson('notifications', [{ projectName: 'Объект компании 2' }]);
    localStorage.setItem('user', JSON.stringify(user(8)));
    localStorage.setItem('stroyka.companyContext.v1.8', JSON.stringify({ mode: 'company', companyId: 3 }));
    writePrivateJson('notifications', [{ projectName: 'Объект компании 3' }]);

    selectCompany(7, 2);
    expect(readPrivateJson('notifications', { userId: 7, companyId: 2, companyMode: 'company' }, [])).toEqual([
      { projectName: 'Объект компании 2' },
    ]);
    expect(readPrivateJson('notifications', { userId: 8, companyId: 3, companyMode: 'company' }, [])).toEqual([
      { projectName: 'Объект компании 3' },
    ]);
    expect(readPrivateJson('activityLog', { userId: 7, companyId: 2, companyMode: 'company' }, [])).toEqual([]);
    expect(localStorage.getItem('weatherLog')).toContain('общего ключа');
    expect(privateStorageKey('activityLog', { userId: 7, companyId: 2, companyMode: 'company' })).toBeNull();
  });

  test('hydration ignores legacy blobs and another company key', () => {
    localStorage.setItem('masterRatings', JSON.stringify({ 1: 5 }));
    localStorage.setItem('signedDocs', JSON.stringify({ contract: 'чужой' }));
    localStorage.setItem('stroyka.private.v1.2.7.actPayments', JSON.stringify([{ actId: 4, amount: 10 }]));
    localStorage.setItem('stroyka.private.v1.9.7.actPayments', JSON.stringify([{ actId: 99, amount: 500 }]));
    const setActPayments = jest.fn();
    const setMasterRatings = jest.fn();
    const setSignedDocs = jest.fn();
    const setActivityLog = jest.fn();
    const setTbJournal = jest.fn();
    hydratePrivateSetters({
      actPayments: setActPayments,
      masterRatings: setMasterRatings,
      signedDocs: setSignedDocs,
      activityLog: setActivityLog,
      tbJournal: setTbJournal,
      privateCache: jest.fn(),
    }, { userId: 7, companyId: 2, companyMode: 'company' });
    expect(setActPayments).toHaveBeenCalledWith([{ actId: 4, amount: 10 }]);
    expect(setMasterRatings).toHaveBeenCalledWith({});
    expect(setSignedDocs).toHaveBeenCalledWith({});
    expect(setActivityLog).toHaveBeenCalledWith([]);
    expect(setTbJournal).toHaveBeenCalledWith([]);
  });

  test('logout clears this user and legacy keys and keeps the theme and the other user', () => {
    localStorage.setItem('darkMode', '1');
    localStorage.setItem('activityLog', '[]');
    localStorage.setItem('tbJournal', '[]');
    localStorage.setItem('companyName', 'Чужая фирма');
    localStorage.setItem('leads', '[{"name":"Чужой лид"}]');
    selectCompany(7, 2);
    localStorage.setItem('stroyka.private.v1.2.7.notifications', '[{"text":"своё"}]');
    localStorage.setItem('stroyka.private.v1.3.8.notifications', '[{"text":"чужое"}]');
    localStorage.setItem('stroyka.companyContext.v1.7', JSON.stringify({ mode: 'company', companyId: 2 }));
    clearPrivateBrowserStorage();
    expect(localStorage.getItem('darkMode')).toBe('1');
    expect(localStorage.getItem('activityLog')).toBeNull();
    expect(localStorage.getItem('tbJournal')).toBeNull();
    expect(localStorage.getItem('companyName')).toBeNull();
    expect(localStorage.getItem('leads')).toBeNull();
    expect(localStorage.getItem('stroyka.private.v1.2.7.notifications')).toBeNull();
    expect(localStorage.getItem('stroyka.private.v1.3.8.notifications')).toContain('чужое');
    expect(localStorage.getItem('stroyka.companyContext.v1.7')).toContain('company');
    expect(localStorage.getItem('user')).toContain('"id":7');
  });
});
