import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import LegalTemplateConstructor from './LegalTemplateConstructor';

const catalog = {
  groups: [
    {id: 'contracts', label: 'Договоры', templates: [
      {id: '01_podryad_b2b', title: 'Договор строительного подряда', subtitle: 'B2B', modules: [], legalHint: 'Проверьте СРО'},
    ]},
    {id: 'letters', label: 'Письма и претензии', templates: [
      {id: '13_pretenziya', title: 'Досудебная претензия', subtitle: '3 модуля', modules: [
        {id: 'A', label: 'А. Задолженность и неустойка'},
        {id: 'B', label: 'Б. Просрочка выполнения работ'},
      ], legalHint: 'Выберите модуль'},
    ]},
  ],
};

beforeEach(() => {
  global.fetch = jest.fn(async (url, options = {}) => {
    const path = String(url);
    if (path.endsWith('/legal-templates')) {
      return {ok: true, json: async () => catalog};
    }
    if (path.endsWith('/legal-templates/01_podryad_b2b') || path.endsWith('/legal-templates/13_pretenziya')) {
      const claim = path.endsWith('13_pretenziya');
      return {ok: true, json: async () => ({
        id: claim ? '13_pretenziya' : '01_podryad_b2b',
        title: claim ? 'Досудебная претензия' : 'Договор строительного подряда',
        legalHint: claim ? 'Выберите модуль' : 'Проверьте СРО',
        modules: claim ? catalog.groups[1].templates[0].modules : [],
        fields: [
          {key: 'company_full_name', label: 'Сторона 1: полное наименование', type: 'string', group: 'company', groupLabel: 'Наша компания'},
          {key: 'doc_number', label: 'Номер документа', type: 'string', group: 'doc', groupLabel: 'Документ'},
        ],
      })};
    }
    if (path.includes('/autofill')) {
      return {ok: true, json: async () => ({values: {company_full_name: 'ООО Подрядчик'}, worksRows: [], scheduleRows: [], fields: []})};
    }
    if (path.includes('/preview')) {
      const body = JSON.parse(options.body || '{}');
      const html = body.modules && body.modules.includes('A') && !body.modules.includes('B')
        ? '<article><h1>Претензия</h1><p>Об оплате задолженности</p></article>'
        : '<article><h1>Договор</h1><p>ООО Подрядчик</p></article>';
      return {ok: true, json: async () => ({html})};
    }
    return {ok: false, json: async () => ({detail: 'unexpected ' + path})};
  });
});

test('shows grouped templates and autofills company name', async () => {
  render(<LegalTemplateConstructor user={{role: 'директор'}} projectId={17} C={{}} startOpen />);
  expect(await screen.findByText('Договоры')).toBeInTheDocument();
  expect(screen.getByText('Письма и претензии')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Договор строительного подряда'));
  expect(await screen.findByDisplayValue('ООО Подрядчик')).toBeInTheDocument();
  expect(screen.getByText('Юридическая памятка')).toBeInTheDocument();
  expect(screen.getByText('Проверьте СРО')).toBeInTheDocument();
});

test('lets the user keep only selected claim modules in preview', async () => {
  render(<LegalTemplateConstructor user={{role: 'бухгалтер'}} projectId={17} C={{}} startOpen />);
  fireEvent.click(await screen.findByText('Досудебная претензия'));
  const delay = await screen.findByLabelText('Б. Просрочка выполнения работ');
  fireEvent.click(delay);
  fireEvent.click(screen.getByText('Предпросмотр'));
  await waitFor(() => expect(screen.getByText('Об оплате задолженности')).toBeInTheDocument());
  expect(screen.queryByText('<!--')).not.toBeInTheDocument();
});

test('hides save for a read-only supply role', async () => {
  render(<LegalTemplateConstructor user={{role: 'снабженец'}} projectId={17} C={{}} startOpen />);
  fireEvent.click(await screen.findByText('Договор строительного подряда'));
  await screen.findByDisplayValue('ООО Подрядчик');
  expect(screen.queryByText('Сохранить в реестр')).not.toBeInTheDocument();
});
