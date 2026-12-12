import React from 'react';
import { render, screen } from '@testing-library/react';
import ProjectCardHeader from './ProjectCardHeader';

test('object header money uses a comma and keeps kopecks', () => {
  render(
    <ProjectCardHeader
      C={{ text: '#111', textSec: '#333', textMuted: '#666' }}
      btnG={{}}
      badge={() => ({})}
      project={{ name: 'Объект', status: 'В работе', client: 'Заказчик', budget: 0 }}
      statusColors={{ 'В работе': ['#0a0', '#efe', '#9c9'] }}
      isOpen={false}
      total={700.63}
      canSeeFinance
      canManage={false}
      canArchive={false}
      onToggle={() => {}}
      onEdit={() => {}}
      onArchive={() => {}}
    />,
  );
  expect(screen.getByText(/700,63 ₽/)).toBeInTheDocument();
  expect(screen.getByText(/0,00 ₽/)).toBeInTheDocument();
  expect(screen.queryByText(/700\.63/)).not.toBeInTheDocument();
});
