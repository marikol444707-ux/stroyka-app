import React from 'react';
import { render, screen } from '@testing-library/react';
import PersonnelPage from './PersonnelPage';

const C = { text: '#111', textSec: '#666', textMuted: '#999', success: 'green', border: '#ccc', bg: '#fff' };

function renderStaff(role) {
  render(
    <PersonnelPage
      C={C}
      btnG={{}}
      btnO={{}}
      btnB={{}}
      btnR={{}}
      calcSalary={() => 80000}
      card={{}}
      companyContext={{ mode: 'company', selectedCompanyId: 2, selectedCompany: { role } }}
      currentUser={{ role }}
      matchSearch={() => true}
      personnelTab="staff"
      setPersonnelTab={() => {}}
      setShowForm={() => {}}
      staff={[{ id: 5, name: 'Анна', role: 'мастер', payType: 'оклад', salary: 80000, project: 'Объект' }]}
      tbl={{}}
      tblC={{}}
      tblH={{}}
      users={[]}
      findUserForStaff={() => null}
    />,
  );
}

test('chief engineer does not see salary or payment type columns', () => {
  renderStaff('главный_инженер');
  expect(screen.queryByText('Тип оплаты')).toBeNull();
  expect(screen.queryByText('Зарплата')).toBeNull();
  expect(screen.queryByText(/80000|80 000/)).toBeNull();
});

test('director still sees salary columns', () => {
  renderStaff('директор');
  expect(screen.getByText('Тип оплаты')).toBeInTheDocument();
  expect(screen.getByText('Зарплата')).toBeInTheDocument();
});
