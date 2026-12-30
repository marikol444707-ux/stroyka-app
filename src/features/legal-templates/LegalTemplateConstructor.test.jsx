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
    if (path.endsWith('/legal-templates/counterparties')) {
      return {ok: true, json: async () => ({
        clients: [{id: 8, name: 'ООО Заказчик', inn: '2632000000', kind: 'client'}],
        suppliers: [{id: 4, name: 'ООО Поставщик', inn: '2632000001', kind: 'supplier'}],
        executors: [{id: 21, name: 'Иванов Иван', role: 'мастер', kind: 'executor'}],
      })};
    }
    if (path.endsWith('/company-requisites/parse')) {
      return {ok: true, json: async () => ({
        ok: true,
        form: {name: 'ООО Из карточки', inn: '2632111111'},
        extracted: {counterpartyName: 'ООО Из карточки', inn: '2632111111'},
        warnings: [],
      })};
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

test('hides the constructor for a customer role', () => {
  const {container} = render(<LegalTemplateConstructor user={{role: 'заказчик'}} projectId={17} C={{}} startOpen />);
  expect(container).toBeEmptyDOMElement();
  expect(global.fetch).not.toHaveBeenCalled();
});

test('shows the counterparty picker and fills fields from a company card', async () => {
  render(<LegalTemplateConstructor user={{role: 'директор'}} projectId={17} C={{}} startOpen uploadPhoto={jest.fn()} />);
  fireEvent.click(await screen.findByText('Договор строительного подряда'));
  expect(await screen.findByLabelText('Тип контрагента')).toBeInTheDocument();
  expect(screen.getByText('Загрузить карточку предприятия')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Текст карточки предприятия'), {target: {value: 'ООО Из карточки'}});
  fireEvent.click(screen.getByText('Распознать карточку'));
  await waitFor(() => expect(global.fetch.mock.calls.some(call => String(call[0]).endsWith('/company-requisites/parse'))).toBe(true));
});

test('subcontract keeps the selected executor in the contract and registry after a change', async () => {
  const reply = data => ({ok:true, json:async () => data});
  const template = {id:'03_subpodryad', title:'Субподряд', defaultCounterpartyKind:'executor', silentProjectClient:false};
  const saved = jest.fn();
  global.fetch = jest.fn(async (url, options={}) => {
    const body = JSON.parse(options.body || '{}');
    if (url.endsWith('/legal-templates')) return reply({groups:[{id:'contracts', templates:[template]}]});
    if (url.endsWith('/counterparties')) return reply({executors:[
      {id:1,kind:'executor',name:'Первая'}, {id:2,kind:'executor',name:'Вторая'},
    ]});
    if (url.endsWith('/03_subpodryad')) return reply({fields:[
      {key:'counterparty_full_name',label:'Наименование стороны 2',type:'string'},
      {key:'counterparty_legal_address',label:'Адрес стороны 2',type:'string'},
      {key:'doc_number',label:'Документ',type:'string'},
    ]});
    if (url.endsWith('/autofill')) {
      const name = body.personUserId === 1 ? 'Первая' : 'Вторая';
      return reply({values:body.personUserId ? {
        counterparty_full_name:name, counterparty_name:name,
        counterparty_inn:body.personUserId === 1 ? '123' : '',
      } : {doc_number:'С-1'}});
    }
    if (url.endsWith('/save')) saved(body);
    return reply({html:'Документ',id:42});
  });
  render(<LegalTemplateConstructor user={{role:'директор'}} projectId={17} C={{}} startOpen />);
  fireEvent.click(await screen.findByText('Субподряд'));
  const picker = await screen.findByLabelText('Контрагент компании');
  const address = screen.getByLabelText(/Адрес стороны 2/);
  fireEvent.change(address, {target:{value:'Адрес из договора'}});
  fireEvent.change(picker, {target:{value:'1'}});
  await waitFor(() => expect(screen.getByLabelText(/Наименование стороны 2/)).toHaveValue('Первая'));
  expect(address).toHaveValue('Адрес из договора');
  fireEvent.change(picker, {target:{value:'2'}});
  await waitFor(() => expect(screen.getByLabelText(/Наименование стороны 2/)).toHaveValue('Вторая'));
  fireEvent.click(screen.getByText('Сохранить в реестр'));
  await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
  expect(saved.mock.calls[0][0]).toMatchObject({
    personUserId:2, projectId:17, values:{doc_number:'С-1',counterparty_name:'Вторая',counterparty_full_name:'Вторая'},
  });
  expect(saved.mock.calls[0][0].values.counterparty_inn).toBeFalsy();
  expect(saved.mock.calls[0][0].values.counterparty_legal_address).toBeFalsy();
});
