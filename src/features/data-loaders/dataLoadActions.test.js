import {createDataLoadActions, projectChatCacheKey, projectChatFeed} from './dataLoadActions';

describe('project chat cache', () => {
  test('keeps the same project name separate for two companies', () => {
    const cache = {
      [projectChatCacheKey(7, 'Лицей')]: [{id: 1, text: 'компания A'}],
    };
    expect(projectChatFeed(cache, 7, 'Лицей').messages).toEqual([{id: 1, text: 'компания A'}]);
    expect(projectChatFeed(cache, 8, 'Лицей')).toEqual({
      key: '8:Лицей',
      messages: [],
      loaded: false,
    });
    expect(projectChatCacheKey(null, 'Лицей')).toBe('');
  });

  test('stores a loaded feed under the selected company', async () => {
    const saved = [];
    global.fetch = jest.fn().mockResolvedValue({
      json: async () => [{id: 4, text: 'компания B'}],
    });
    const {loadProjectChat} = createDataLoadActions({
      API: '',
      companyId: 8,
      setChecklistItems: jest.fn(),
      setMasterProfile: jest.fn(),
      setPricelistItems: jest.fn(),
      setProjectChatMessages: updater => saved.push(updater({})),
      setShowProfileForm: jest.fn(),
      user: {id: 1},
    });
    await loadProjectChat('Лицей');
    expect(saved[0]).toEqual({'8:Лицей': [{id: 4, text: 'компания B'}]});
    expect(saved[0]['Лицей']).toBeUndefined();
  });
});

test('incomplete master profile stays hidden after Позже until the choice is cleared', async () => {
  const original = global.fetch;
  const setShowProfileForm = jest.fn();
  const setMasterProfile = jest.fn();
  localStorage.setItem('stroyka.profileLater.4', '1');
  const { loadMasterProfile } = createDataLoadActions({
    API: '',
    setMasterProfile,
    setShowProfileForm,
    user: { id: 4 },
  });
  try {
    global.fetch = jest.fn().mockResolvedValue({ json: async () => ({ profileCompleted: false }) });
    await loadMasterProfile();
    expect(setMasterProfile).toHaveBeenCalledWith({ profileCompleted: false });
    expect(setShowProfileForm).not.toHaveBeenCalled();
    localStorage.removeItem('stroyka.profileLater.4');
    await loadMasterProfile();
    expect(setShowProfileForm).toHaveBeenCalledWith(true);
  } finally {
    localStorage.removeItem('stroyka.profileLater.4');
    global.fetch = original;
  }
});

test('clearing a project never fetches null or stores a price directory error as rows', async () => {
  const old = global.fetch;
  const setPricelistItems = jest.fn();
  const {loadPricelistItems} = createDataLoadActions({API:'',setPricelistItems});
  try {
    global.fetch = jest.fn().mockResolvedValueOnce({ok:false}).mockResolvedValueOnce({ok:true,json:async()=>({detail:'error'})});
    await loadPricelistItems(null);
    expect(global.fetch).not.toHaveBeenCalled();
    await loadPricelistItems(4);
    await loadPricelistItems(5);
    expect(setPricelistItems.mock.calls).toEqual([[[]],[[]],[[]]]);
  } finally { global.fetch = old; }
});

test('loading checklist details refreshes the summary, failed reads never invent an empty list', async () => {
  const original = global.fetch;
  let lists = [{ id: 7, itemCount: 2, checkedCount: 0 }, { id: 8 }];
  let cache = {};
  const { loadChecklistItems } = createDataLoadActions({
    API: '', setChecklists: fn => { lists = fn(lists); }, setChecklistItems: fn => { cache = fn(cache); },
  });
  const items = [{ id: 5, checked: true }, { id: 6, checked: false }];
  try {
    global.fetch = jest.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => items })
      .mockResolvedValueOnce({ ok: false, json: async () => [] })
      .mockResolvedValueOnce({ ok: true, json: async () => [] });
    await loadChecklistItems(7);
    expect(cache[7]).toEqual(items);
    expect(lists).toEqual([{ id: 7, itemCount: 2, checkedCount: 1 }, { id: 8 }]);
    await loadChecklistItems(7);
    expect(cache[7]).toBeNull();
    expect(lists[0].checkedCount).toBe(1);
    await loadChecklistItems(7);
    expect(cache[7]).toEqual([]);
    expect(lists[0]).toEqual({ id: 7, itemCount: 0, checkedCount: 0 });
  } finally { global.fetch = original; }
});
