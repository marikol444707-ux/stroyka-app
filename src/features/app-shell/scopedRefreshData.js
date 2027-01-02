export const scopedRefreshData = (refreshData, defaultPage) =>
  (page = defaultPage, options) => refreshData(page, options);
