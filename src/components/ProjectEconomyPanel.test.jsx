import React from 'react';
import { render, screen } from '@testing-library/react';
import ProjectEconomyPanel from './ProjectEconomyPanel';

const economy = {
  customerPlan: 1000.5,
  customerClosed: 667.72,
  customerProgress: 66.7,
  executionConfirmed: 400.63,
  executionPending: 0,
  confirmedWorks: 1,
  activeEstimates: 1,
  materialPlan: 10.1,
  materialRows: 1,
  materialCost: 10.1,
  otherCost: 0,
  legacyWorkCost: 0,
  marginClosed: 256.99,
  marginClosedPct: 10,
  marginForecast: 1,
  packages: [],
};

test('object economy keeps kopecks instead of rounding to rubles', () => {
  render(
    <ProjectEconomyPanel
      C={{ text: '#111', textSec: '#333', textMuted: '#666', bg: '#fff', bgWhite: '#fff', border: '#ddd', accentBorder: '#ccc', success: '#0a0', warning: '#a80', info: '#08a', danger: '#a00', successLight: '#efe', successBorder: '#9c9' }}
      card={{}}
      btnB={{}}
      btnG={{}}
      btnO={{}}
      project={{ name: 'Объект' }}
      economy={economy}
      isMobile={false}
    />,
  );
  expect(screen.getByText('667,72 ₽')).toBeInTheDocument();
  expect(screen.getByText('400,63 ₽')).toBeInTheDocument();
  expect(screen.queryByText('668,00 ₽')).not.toBeInTheDocument();
  expect(screen.queryByText('401,00 ₽')).not.toBeInTheDocument();
});
