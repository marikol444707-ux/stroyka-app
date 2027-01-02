export const scopedRefreshData = (refreshData, defaultPage) =>
  (page = defaultPage) => refreshData(page);
