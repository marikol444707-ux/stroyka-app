export const sitePublicationListText = (value) => (
  Array.isArray(value) ? value.join('\n') : String(value || '')
);

export const projectSitePublicationDraft = (project = {}, draftByProjectId = {}) => {
  if (project.id && draftByProjectId[project.id]) return draftByProjectId[project.id];
  return {
    publicShowOnSite: !!project.publicShowOnSite,
    publicIsLive: !!project.publicIsLive,
    publicStatus: project.publicStatus || 'Черновик',
    publicTitle: project.publicTitle || '',
    publicCategory: project.publicCategory || 'house',
    publicLocation: project.publicLocation || '',
    publicArea: project.publicArea || '',
    publicYear: project.publicYear || String(new Date().getFullYear()),
    publicStage: project.publicStage || project.status || '',
    publicProgress: project.publicProgress ?? project.progress ?? 0,
    publicPriceLabel: project.publicPriceLabel || '',
    publicTerm: project.publicTerm || project.deadline || '',
    publicSummary: project.publicSummary || '',
    publicResult: project.publicResult || '',
    publicPassport: project.publicPassport || '',
    publicTagsText: sitePublicationListText(project.publicTags),
    publicImagesText: sitePublicationListText(project.publicImages),
    publicOriginalImagesText: sitePublicationListText(project.publicOriginalImages),
    publicEnhancedImagesText: sitePublicationListText(project.publicEnhancedImages),
    publicMainImageUrl: project.publicMainImageUrl || '',
    publicAiStatus: project.publicAiStatus || 'Не обработано',
    publicAiNotes: project.publicAiNotes || '',
  };
};

export const projectSitePublicationPreview = (draft = {}) => ({
  title: String(draft.publicTitle || '').trim(),
  photos: [
    draft.publicMainImageUrl,
    draft.publicEnhancedImagesText,
    draft.publicImagesText,
    draft.publicOriginalImagesText,
  ].flatMap(value => String(value || '').split(/\n|,/).map(item => item.trim()).filter(Boolean)),
  price: String(draft.publicPriceLabel || '').trim(),
  location: String(draft.publicLocation || '').trim(),
  summary: String(draft.publicSummary || '').trim(),
});

const unpublishedPublicStatuses = new Set(['', 'Черновик', 'Снят с публикации']);

export const projectSitePublicationPayload = (project = {}, draft = {}) => ({
  publicShowOnSite: !!draft.publicShowOnSite,
  publicIsLive: !!draft.publicIsLive,
  publicStatus: draft.publicShowOnSite
    ? (unpublishedPublicStatuses.has(String(draft.publicStatus || '').trim()) ? 'Опубликован' : draft.publicStatus)
    : (draft.publicShowOnSite === false ? 'Снят с публикации' : (draft.publicStatus || 'Черновик')),
  previewConfirmed: !!draft.previewConfirmed,
  publicTitle: String(draft.publicTitle || '').trim(),
  publicCategory: draft.publicCategory || 'house',
  publicLocation: draft.publicLocation || '',
  publicArea: draft.publicArea || '',
  publicYear: draft.publicYear || '',
  publicStage: draft.publicStage || '',
  publicProgress: Number(draft.publicProgress || 0),
  publicPriceLabel: draft.publicPriceLabel || '',
  publicTerm: draft.publicTerm || '',
  publicSummary: draft.publicSummary || '',
  publicResult: draft.publicResult || '',
  publicPassport: draft.publicPassport || '',
  publicTags: draft.publicTagsText || '',
  publicImages: draft.publicImagesText || '',
  publicOriginalImages: draft.publicOriginalImagesText || '',
  publicEnhancedImages: draft.publicEnhancedImagesText || '',
  publicMainImageUrl: draft.publicMainImageUrl || '',
  publicAiStatus: draft.publicAiStatus || 'Не обработано',
  publicAiNotes: draft.publicAiNotes || '',
});

export const isProjectSitePublicationReady = (draft = {}) => {
  const hasTitle = Boolean(String(draft.publicTitle || '').trim());
  const hasImage = [
    draft.publicMainImageUrl,
    draft.publicImagesText,
    draft.publicOriginalImagesText,
    draft.publicEnhancedImagesText,
  ].some((value) => Boolean(String(value || '').trim()));
  const missing = [];
  if (!hasTitle) missing.push('публичное название');
  if (!hasImage) missing.push('фото');
  return { ready: missing.length === 0, missing };
};
