import {
  isProjectSitePublicationReady,
  projectSitePublicationDraft,
  projectSitePublicationPayload,
  projectSitePublicationPreview,
} from './projectSitePublicationUtils';

test('does not copy an internal project name into public fields', () => {
  const project = { id: 7, name: 'ул. Частная, заказчик Иванов' };
  const draft = projectSitePublicationDraft(project, {});
  const payload = projectSitePublicationPayload(project, draft);

  expect(draft.publicTitle).toBe('');
  expect(payload.publicTitle).toBe('');
});

test('requires a public title and at least one public image', () => {
  expect(isProjectSitePublicationReady({ publicTitle: '', publicMainImageUrl: '' })).toEqual({
    ready: false,
    missing: ['публичное название', 'фото'],
  });
  expect(isProjectSitePublicationReady({
    publicTitle: 'Дом с террасой',
    publicOriginalImagesText: 'https://cdn.example.test/house.webp',
  })).toEqual({ ready: true, missing: [] });
});

test('republishing restores an approved public status after the card was hidden', () => {
  const payload = projectSitePublicationPayload({}, {
    publicShowOnSite: true,
    publicStatus: 'Снят с публикации',
    publicTitle: 'Дом с террасой',
  });
  expect(payload.publicStatus).toBe('Опубликован');
  expect(projectSitePublicationPayload({}, {
    publicShowOnSite: true,
    publicStatus: 'Одобрен',
  }).publicStatus).toBe('Одобрен');
});

test('preview lists the photos, data and prices that would become public', () => {
  expect(projectSitePublicationPreview({
    publicTitle: 'Дом с террасой',
    publicMainImageUrl: 'https://cdn.example.test/house.webp',
    publicPriceLabel: 'от 9 млн ₽',
    publicLocation: 'Ставрополь',
    publicSummary: 'Тёплый контур',
  })).toEqual({
    title: 'Дом с террасой',
    photos: ['https://cdn.example.test/house.webp'],
    price: 'от 9 млн ₽',
    location: 'Ставрополь',
    summary: 'Тёплый контур',
  });
});
