import { actBelongsToMaster, masterEarnedAmount, resolveMasterContractDocument } from './MasterCabinetPage';

test('a brigade act stored on the staff card belongs to the brigadier account', () => {
  const user = { id: 8, staffId: 25, name: 'Бригадир' };
  expect(actBelongsToMaster({ id: 3, masterId: 25, masterName: 'Бригадир' }, user)).toBe(true);
  expect(actBelongsToMaster({ id: 9, masterId: 4, masterName: 'Другой' }, user)).toBe(false);
  expect(actBelongsToMaster(
    { id: 3, masterId: 25, masterName: 'QA Бригадир Бот', workJournalIds: [44] },
    { id: 8, role: 'бригадир', name: 'Другое имя входа' },
    [{ id: 44, masterId: 8, masterName: 'Другое имя входа' }],
  )).toBe(true);
  expect(masterEarnedAmount(0, 257)).toBe(257);
});

test('selects only the price rows of the master brigade contract', () => {
  const selected = resolveMasterContractDocument({
    user: {id: 17, name: 'Иванов Иван'},
    contracts: [],
    brigadeContracts: [
      {id: 91, contractorId: 17, brigadeName: 'Иванов Иван'},
      {id: 92, contractorId: 18, brigadeName: 'Петров Пётр'},
    ],
    brigadeContractItems: [
      {id: 1, contractId: '91', name: 'Штукатурка', priceBrigade: 500},
      {id: 2, contract_id: 92, name: 'Покраска', priceBrigade: 700},
    ],
  });

  expect(selected.contract).toEqual(expect.objectContaining({id: 91}));
  expect(selected.items).toEqual([
    expect.objectContaining({id: 1, priceBrigade: 500}),
  ]);
});

test('does not attach brigade price rows to a staff contract with the same id', () => {
  const staffContract = {id: 91, masterId: 17, masterName: 'Иванов Иван'};
  const selected = resolveMasterContractDocument({
    user: {id: 17, name: 'Иванов Иван'},
    contracts: [staffContract],
    brigadeContracts: [{id: 91, contractorId: 17, brigadeName: 'Иванов Иван'}],
    brigadeContractItems: [
      {id: 1, contractId: 91, name: 'Штукатурка', priceBrigade: 500},
    ],
  });

  expect(selected.contract).toBe(staffContract);
  expect(selected.items).toEqual([]);
});

test('does not use a matching name when the contract belongs to another positive user id', () => {
  const selected = resolveMasterContractDocument({
    user: {id: 17, name: 'Иванов Иван'},
    contracts: [],
    brigadeContracts: [
      {id: 91, contractorId: 18, brigadeName: 'Иванов Иван'},
    ],
    brigadeContractItems: [
      {id: 1, contractId: 91, name: 'Штукатурка', priceBrigade: 500},
    ],
  });

  expect(selected).toEqual({contract: null, items: []});
});

test('uses the legacy name fallback only when the brigade contract has no owner id', () => {
  const legacyContract = {id: 93, contractorId: 0, brigadeName: 'Иванов Иван'};
  const selected = resolveMasterContractDocument({
    user: {id: 17, name: 'Иванов Иван'},
    contracts: [],
    brigadeContracts: [legacyContract],
    brigadeContractItems: [
      {id: 3, contract_id: '93', name: 'Стяжка', priceBrigade: 800},
    ],
  });

  expect(selected.contract).toBe(legacyContract);
  expect(selected.items).toEqual([
    expect.objectContaining({id: 3, priceBrigade: 800}),
  ]);
});

test('документы берут договор выбранного объекта', () => {
  const {contract} = resolveMasterContractDocument({user: {id: 12}, selectedProject: {id: 22, name: 'B', companyId: 2},
    contracts: [{id: 1, masterId: 12, project: 'A'}, {id: 2, masterId: 12, project: 'B', companyId: 3},
                {id: 3, masterId: 12, project: 'B', companyId: 2}]});
  expect(contract?.id).toBe(3);
});

test('staff contract uses staff card identity and brigade contract uses account identity', () => {
  const user = {id: 3, staffId: 7};
  const contracts = [{masterId: 3}, {masterId: 7}];
  expect(resolveMasterContractDocument({user, contracts}).contract).toBe(contracts[1]);
  const brigadeContracts = [{contractorId: 3}];
  expect(resolveMasterContractDocument({user, brigadeContracts}).contract).toBe(brigadeContracts[0]);
});
