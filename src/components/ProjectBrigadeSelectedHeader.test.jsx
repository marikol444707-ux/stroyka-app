import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ProjectBrigadeSelectedHeader from './ProjectBrigadeSelectedHeader';


const styles = {display: 'inline-flex'};
const contract = {
  id: 71, projectId: 17, projectName: 'Лицей 4', brigadeName: 'Иванов Иван',
  contractorType: 'ИП', contractorId: 41, status: 'Черновик', totalAmount: 1000,
};

function props(changes = {}) {
  return {
    projectName: 'Лицей 4', projectId: 17, selectedBrigadeContract: contract,
    setSelectedBrigadeContract: jest.fn(), brigadeContractItems: [],
    setBrigadeContractItems: jest.fn(), setBrigadeContracts: jest.fn(),
    setBrigadePayments: jest.fn(), showPreview: jest.fn(), companyRequisites: {},
    companyName: 'ООО Альянс', staff: [], masterProfiles: [], users: [],
    uploadPhoto: jest.fn().mockResolvedValue('/tenant-files/77/content'),
    C: {text: '#111', textSec: '#555', accent: '#f60', accentLight: '#fee', border: '#ddd', card: '#fff'},
    btnG: styles, btnO: styles, btnB: styles, ...changes,
  };
}

beforeEach(() => {
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ok: true, status: 'Подписан', signedAt: '2026-10-01',
      contractScanUrl: '/tenant-files/77/content', partySnapshot: {contractor: {fullName: 'Иванов Иван'}}}),
  });
});

test('uploads the protected original before signing and stores the server snapshot', async () => {
  const p = props();
  const {container} = render(<ProjectBrigadeSelectedHeader {...p}/>);
  fireEvent.click(screen.getByRole('button', {name: /Загрузить подписанный договор/i}));
  const file = new File(['contract'], 'signed.pdf', {type: 'application/pdf'});
  fireEvent.change(container.querySelector('input[type="file"]'), {target: {files: [file]}});
  await waitFor(() => expect(p.uploadPhoto).toHaveBeenCalledWith(file, {
    projectId: 17, projectName: 'Лицей 4', context: 'brigade-contracts',
  }));
  await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining('/brigade-contracts/71/signature'),
    expect.objectContaining({method: 'POST', body: JSON.stringify({scanUrl: '/tenant-files/77/content'})})));
  expect(p.setSelectedBrigadeContract).toHaveBeenCalledWith(expect.objectContaining({
    status: 'Подписан', contractScanUrl: '/tenant-files/77/content',
  }));
});

test('shows that frozen parties and original are retained', () => {
  render(<ProjectBrigadeSelectedHeader {...props({selectedBrigadeContract: {
    ...contract, status: 'Подписан', contractScanUrl: '/tenant-files/77/content',
    partySnapshot: {customer: {fullName: 'ООО Альянс'}, contractor: {fullName: 'Иванов Иван'}},
  }})}/>);
  expect(screen.getByText('Стороны зафиксированы')).toBeInTheDocument();
  expect(screen.getByText(/оригинал сохранён в документах компании/i)).toBeInTheDocument();
  expect(screen.queryByRole('button', {name: /Загрузить подписанный договор/i})).not.toBeInTheDocument();
});

test('lets an old signed contract freeze its original before a new act', () => {
  render(<ProjectBrigadeSelectedHeader {...props({selectedBrigadeContract: {
    ...contract, status: 'Подписан', partySnapshot: null,
  }})}/>);
  expect(screen.getByRole('button', {name: /Проверить подписанный договор/i})).toBeInTheDocument();
});

test('puts the contract status and current work settlement at the top', () => {
  render(<ProjectBrigadeSelectedHeader {...props({
    selectedBrigadeContract: {...contract, status: 'Подписан', contractScanUrl: '/file'},
    brigadeContractItems: [
      {id: 1, quantity: 10, doneQuantity: 4, priceBrigade: 100, priceSmeta: 150},
    ],
    brigadePayments: [{id: 9, amount: 150}],
    showFinance: true,
  })}/>);

  expect(screen.getByText(/Договор БР-71/)).toBeInTheDocument();
  expect(screen.getByText('Подписан')).toBeInTheDocument();
  expect(screen.getByText('1 000,00 ₽')).toBeInTheDocument();
  expect(screen.getByText('400,00 ₽')).toBeInTheDocument();
  expect(screen.getByText('150,00 ₽')).toBeInTheDocument();
  expect(screen.getByText('250,00 ₽')).toBeInTheDocument();
  expect(screen.getByText(/По смете заказчика:.*разница:/)).toBeInTheDocument();
  expect(screen.getByRole('region', {name: 'Сводка по исполнителю'})).toHaveTextContent('Следующий шаг: Загрузите подписанный акт');
});

test('keeps customer estimate and difference out of the non-finance overview', () => {
  render(<ProjectBrigadeSelectedHeader {...props({
    brigadeContractItems: [{id: 1, quantity: 2, priceBrigade: 100, priceSmeta: 150}],
    showFinance: false,
  })}/>);

  expect(screen.queryByText(/По смете заказчика:/)).not.toBeInTheDocument();
  expect(screen.getByText('200,00 ₽')).toBeInTheDocument();
});

test('uses server settlement totals for the newer settlement flow', () => {
  render(<ProjectBrigadeSelectedHeader {...props({
    selectedBrigadeContract: {
      ...contract, status: 'Подписан', contractScanUrl: '/file', settlementVersion: 2,
      planAmount: 5000, doneAmount: 3000, paidAmount: 1000,
      settlementSummary: {grossAmount: 3000, fineAmount: 0, netAmount: 3000, paidAmount: 1000, remainingAmount: 2000},
    },
  })}/>);

  expect(screen.getByText('5 000,00 ₽')).toBeInTheDocument();
  expect(screen.getByText('Выполнено').parentElement).toHaveTextContent('3 000,00 ₽');
  expect(screen.getByText('2 000,00 ₽')).toBeInTheDocument();
  expect(screen.getByRole('region', {name: 'Сводка по исполнителю'})).toHaveTextContent('Следующий шаг: Проверьте расчёты и оплату');
});

test('только директор завершает подписанный договор с причиной', async () => {
  const p = props({selectedBrigadeContract:{id:17,status:'Подписан',brigadeName:'Группа'}});
  const {rerender}=render(<ProjectBrigadeSelectedHeader {...p} user={{role:'зам_директора'}}/>);
  expect(screen.queryByText('Расторгнуть')).toBeNull();
  rerender(<ProjectBrigadeSelectedHeader {...p} user={{role:'директор'}}/>);
  fireEvent.click(screen.getByText('Завершить'));
  expect(global.fetch).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Причина'),{target:{value:'Выполнено'}});
  fireEvent.click(screen.getByText('Завершить'));
  await waitFor(()=>expect(p.setSelectedBrigadeContract).toHaveBeenCalledWith(expect.objectContaining({status:'Завершён'})));
  expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({status:'Завершён',reason:'Выполнено'});
});

function preview(changes) {
  const p = props({user: {role:'сметчик'}, ...changes});
  render(<ProjectBrigadeSelectedHeader {...p}/>);
  fireEvent.click(screen.getByRole('button', {name:'Договор'}));
  expect(p.showPreview).toHaveBeenCalledTimes(1);
  expect(global.fetch).not.toHaveBeenCalled();
  return p.showPreview.mock.calls[0][0];
}

test('legacy signed contract without a performer card prints a clearly labelled reference copy', () => {
  const html = preview({selectedBrigadeContract: {...contract, contractorId:null, status:'Подписан'}});
  expect(html).toContain('Справочная копия');
  expect(html).toContain('Иванов Иван');
  expect(html).toContain('не хватает');
});

test('does not take details by matching the brigade name, an unrelated staff number or empty email', () => {
  const html = preview({
    selectedBrigadeContract: {...contract, companyId:2},
    staff:[{id:41, name:'Иванов Иван', inn:'999999999999'}],
    users:[{id:51, name:'Иванов Иван'}],
    masterProfiles:[{userId:51,fullName:'Иванов Иван',inn:'888888888888'},
      {userId:41,companyId:3,fullName:'Чужая фирма',inn:'777777777777'}],
  });
  expect(html).not.toMatch(/999999999999|888888888888|777777777777|Чужая фирма/);
});

test('uses only the exact performer of a draft', () => {
  const html = preview({
    selectedBrigadeContract:{...contract,companyId:2},
    masterProfiles:[{userId:41,companyId:2,fullName:'Исполнитель черновика',inn:'555555555555'}],
  });
  expect(html).toContain('Исполнитель черновика');
  expect(html).toContain('555555555555');
});

test('a current profile cannot replace saved requisites on reprint', () => {
  const html = preview({
    selectedBrigadeContract:{...contract,status:'Подписан',partySnapshot:{
      contractor:{fullName:'Сохранённое имя',inn:'444444444444',type:'ИП'}, customer:{fullName:'Компания'},
    }},
    masterProfiles:[{userId:41,fullName:'Изменённое имя',inn:'555555555555'}],
  });
  expect(html).toContain('444444444444');
  expect(html).not.toMatch(/555555555555|Изменённое имя|Справочная копия/);
});

test('a legacy reprint does not insert later passport or bank data even for the same performer', () => {
  const html = preview({
    selectedBrigadeContract:{...contract,status:'Подписан',companyId:2},
    masterProfiles:[{userId:41,companyId:2,fullName:'Новый профиль',inn:'555555555555'}],
    staff:[{id:101,userId:41,inn:'666666666666'}],
  });
  expect(html).toContain('Справочная копия');
  expect(html).not.toMatch(/Новый профиль|555555555555|666666666666/);
});
