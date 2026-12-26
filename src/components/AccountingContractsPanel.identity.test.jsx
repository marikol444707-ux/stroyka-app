import {render, screen} from '@testing-library/react';
import AccountingContractsPanel from './AccountingContractsPanel';
import AccountingPerformerClosingPanel from './AccountingPerformerClosingPanel';

const contract = {id:7, companyId:4, masterId:1, masterName:'Мастер', project:'Цех', contractNumber:'Д-7'};
const act = {id:11, contractId:7, companyId:4, masterId:1, masterName:'Мастер', project:'Цех',
  totalAmount:50000, paidAmount:5000, status:'Подписан', periodStart:'2026-01-01', scanUrl:'signed.pdf'};
function show(acts, contracts=[contract]) {
  render(<AccountingContractsPanel C={{}} card={{}} inp={{}} contracts={contracts} interimActs={acts}/>);
}

test.each([{masterId:2}, {contractId:8}, {companyId:5}, {project:'Гараж'}])(
  'FIN-12: a conflicting key never adds a namesake’s 20000 to this contract (%j)', fields => {
    show([act, {...act,id:12,totalAmount:20000,paidAmount:20000,...fields}]);
    expect(screen.getByText(/50 000,00 ₽ начислено/)).toBeInTheDocument();
    expect(screen.getByText(/к выплате: 45 000,00 ₽/)).toBeInTheDocument();
    expect(screen.queryByText(/70 000/)).toBeNull();
  });

test.each(['id','contractId','companyId','masterId'])('missing %s leaves the legacy act for reconciliation', field => {
  show([{...act,[field]:null}]);
  expect(screen.queryByText(/50 000/)).toBeNull();
  expect(screen.getByText(/Требуется сверка актов/)).toBeInTheDocument();
});

test('two contracts of one performer at the same site count each act once', () => {
  show([act,{...act,id:12,contractId:8,totalAmount:20000}],
    [contract,{...contract,id:8,contractNumber:'Д-8'}]);
  expect(screen.getByText(/70 000,00 ₽ начислено/)).toBeInTheDocument();
  expect(screen.getByText(/к выплате: 60 000,00 ₽/)).toBeInTheDocument();
});

test('an ambiguous act id does not turn into two payments', () => {
  show([act,{...act,totalAmount:20000}]);
  expect(screen.queryByText(/₽ начислено/)).toBeNull();
  expect(screen.getByText(/Требуется сверка актов/)).toBeInTheDocument();
});

test('identical local numbers in two companies keep their own amounts', () => {
  show([act,{...act,companyId:5,totalAmount:20000}],[contract,{...contract,companyId:5}]);
  expect(screen.getByText(/50 000,00 ₽ начислено/)).toBeInTheDocument();
  expect(screen.getByText(/20 000,00 ₽ начислено/)).toBeInTheDocument();
});

test('legacy closing never credits a different staff card with the same name, site and month', () => {
  const month = new Date().toISOString().slice(0,7);
  render(<AccountingPerformerClosingPanel C={{}} card={{}} inp={{}} projects={[]} listSearch="" staff={[]}
    workJournal={[{id:11,status:'Подтверждено',companyId:4,masterId:1,masterStaffId:1,masterName:'Мастер',
      project:'Цех',workPackage:'Основная',date:month+'-01',executionTotal:50000,quantity:1}]}
    projectPayments={[{id:12,companyId:4,staffId:2,projectName:'Цех',amount:-20000,workPackage:'Основная',
      note:'Выплата исполнителю: Мастер · '+month+' · Основная'}]}/>);
  expect(screen.getByText('Выплачено / остаток').parentElement).toHaveTextContent('0,00 ₽ / 50 000,00 ₽');
});

test('two missing company ids never establish a common company', () => {
  show([{...act,companyId:null}], [{...contract,companyId:null}]);
  expect(screen.queryByText(/₽ начислено/)).toBeNull();
  expect(screen.getByText(/Требуется сверка актов/)).toBeInTheDocument();
  expect(screen.queryByText(/документы в порядке/)).toBeNull();
});

test('draft and cancelled acts are not an additional obligation', () => {
  show([act, {...act,id:12,status:'Новый'}, {...act,id:13,status:'Аннулирован'}]);
  expect(screen.getByText(/50 000,00 ₽ начислено/)).toBeInTheDocument();
  expect(screen.getByText(/к выплате: 45 000,00 ₽/)).toBeInTheDocument();
});
