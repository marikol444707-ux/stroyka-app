import React from 'react';
import { render, screen } from '@testing-library/react';
import WarehouseObjectsPanel from './WarehouseObjectsPanel';

test.each([
  ['прораб', undefined],
  ['главный_инженер', undefined],
  ['директор', 'прораб'],
])('materials by object hide money for account %s with membership %s', (role, selectedRole) => {
  render(
    <WarehouseObjectsPanel
      C={{ text: '#111', textSec: '#666', textMuted: '#999' }}
      card={{}}
      user={{ role }}
      companyContext={{ selectedCompany: { role: selectedRole } }}
      projects={[{ id: 1, companyId: 2, name: 'QA · Штукатурка' }]}
      visibleActiveProjects={rows => rows}
      materials={[{ id: 3, project: 'QA · Штукатурка', name: 'Гипс', quantity: 1, price: 200 }]}
      materialsPage={{}}
      newTransfer={{}}
      renderMaterialReconciliationPanel={() => null}
    />,
  );
  expect(screen.getByText('Материалы по объектам')).toBeInTheDocument();
  expect(screen.getByText(/1 загруж\. позиций/)).toBeInTheDocument();
  expect(screen.queryByText(/₽/)).toBeNull();
});

test('director materials by object keep the sum', () => {
  render(
    <WarehouseObjectsPanel
      C={{ text: '#111', textSec: '#666', textMuted: '#999' }}
      card={{}}
      user={{ role: 'директор' }}
      projects={[{ id: 1, companyId: 2, name: 'QA · Штукатурка' }]}
      visibleActiveProjects={rows => rows}
      materials={[{ id: 3, project: 'QA · Штукатурка', name: 'Гипс', quantity: 1, price: 200 }]}
      materialsPage={{}}
      newTransfer={{}}
      renderMaterialReconciliationPanel={() => null}
    />,
  );
  expect(screen.getByText(/200,00 ₽/)).toBeInTheDocument();
});
