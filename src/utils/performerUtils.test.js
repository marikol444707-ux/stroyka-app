import { findUserForStaff, performerMissingRequisites, resolveContractPerformer } from './performerUtils';
import { buildPerformerContractHtml } from './contractTemplates';

describe('findUserForStaff', () => {
  it('prefers the exact company membership link over legacy name matching', () => {
    const result = findUserForStaff(
      {
        id: 5,
        name: 'Директор',
        accessUserId: 42,
        accessEmail: 'director@example.test',
        accessRole: 'директор',
      },
      [
        { id: 9, name: 'Директор', email: 'wrong@example.test' },
        { id: 42, name: 'Основной аккаунт', email: 'director@example.test' },
      ],
    );

    expect(result.id).toBe(42);
    expect(result.email).toBe('director@example.test');
  });

  it('returns exact access data even when the global users list is unavailable', () => {
    expect(findUserForStaff({
      id: 5,
      accessUserId: 42,
      accessEmail: 'director@example.test',
      accessRole: 'директор',
      accessAssignedProjects: ['Объект'],
      accessAssignedPackages: ['Раздел'],
    }, [])).toEqual({
      id: 42,
      email: 'director@example.test',
      role: 'директор',
      assignedProjects: ['Объект'],
      assignedPackages: ['Раздел'],
    });
  });

  it('does not infer an account from a namesake', () => {
    expect(findUserForStaff({id: 5, name: 'Волков Андрей'}, [
      {id: 1672, name: 'Андрей Волков', email: 'worker@example.test'},
    ])).toBeNull();
  });
});

describe('legal entity contractor requisites', () => {
  const companyPerformer = {
    fullName: 'ООО Исполнитель', inn: '1234567890', kpp: '123456789',
    ogrn: '1234567890123', legalAddress: 'Ставрополь', bankAccount: '40702',
    bankName: 'Банк', signatoryName: 'Иванов И.И.', signatoryPosition: 'Директор',
    signatoryBasis: 'Устава', contractType: 'ООО',
  };

  it('requires the legal identity and signer of an ООО', () => {
    expect(performerMissingRequisites({...companyPerformer, signatoryName: ''}, 'ООО'))
      .toContain('ФИО подписанта');
  });

  it('prints the legal signer and registration details', () => {
    const result = buildPerformerContractHtml({
      company: 'ООО Заказчик', performer: companyPerformer,
      contract: {id: 71, contractorType: 'ООО', projectName: 'Лицей'},
    });
    expect(result).toContain('в лице <b>Иванов И.И.</b>');
    expect(result).toContain('<td>КПП</td><td>123456789</td>');
    expect(result).toContain('_____________/Иванов И.И.');
  });
});


test('a generated contract names the missing profile fields', () => {
  const html = buildPerformerContractHtml({
    company: 'ООО Заказчик',
    performer: { fullName: 'Иван Петров', phone: '+7 900', contractType: 'ГПХ' },
    contract: { id: 4, contractType: 'ГПХ', project: 'Лицей' },
  });
  expect(html).toContain('Для договора не хватает:');
  expect(html).toContain('ИНН');
  expect(html).toContain('паспорт');
  expect(html).toContain('расчётный счёт');
});

test('master contract preview tolerates an own profile without passport and unavailable staff directory', () => {
  const performer = resolveContractPerformer({
    contract: {id: 91, contractorId: 11, brigadeName: 'Мастер'},
    preferredProfile: {userId: 11, fullName: 'Мастер', passport: ''},
    staffRows: [],
  });
  expect(performer.fullName).toBe('Мастер');
  expect(performer.passport).toBe('');
});

test('contract prints city and dates and adds kopecks by line',()=>{
 const doc=buildPerformerContractHtml({company:{fullName:'Тест-заказчик',city:'Тестоград'},
   performer:{fullName:'Тест-мастер'},contract:{contractDate:'2026-08-02',startDate:'2026-08-03',endDate:'2026-09-01'},
   items:[1,2].map(id=>({name:'Позиция '+id,quantity:0.5,price:2.01}))});
 for (const text of ['г. Тестоград','2026-08-02','2026-08-03','2026-09-01','2,02 ₽','Тест-заказчик','Тест-мастер']) expect(doc).toContain(text);
});
