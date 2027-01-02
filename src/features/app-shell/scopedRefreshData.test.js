import { scopedRefreshData } from './scopedRefreshData';

describe('scoped refresh callback', () => {
  it('keeps the personnel default and forwards an explicit accounting scope', () => {
    const refreshData = jest.fn();
    const refresh = scopedRefreshData(refreshData, 'personnel');

    refresh();
    refresh('accounting');

    expect(refreshData.mock.calls).toEqual([['personnel'], ['accounting']]);
  });
});
