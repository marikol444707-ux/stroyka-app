import { scopedRefreshData } from './scopedRefreshData';

describe('scoped refresh callback', () => {
  it('keeps the personnel default and forwards an explicit accounting scope', () => {
    const refreshData = jest.fn();
    const refresh = scopedRefreshData(refreshData, 'personnel');

    refresh();
    refresh('accounting');
    refresh('accounting', {afterWrite: true});

    expect(refreshData.mock.calls).toEqual([
      ['personnel', undefined],
      ['accounting', undefined],
      ['accounting', {afterWrite: true}],
    ]);
  });
});
