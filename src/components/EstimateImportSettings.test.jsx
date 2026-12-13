import {render,screen} from '@testing-library/react';
import EstimateImportSettings from './EstimateImportSettings';

test.each([true, false])('показывает режим ИИ при импорте %s', async enabled => {
  const original = global.fetch;
  global.fetch = jest.fn().mockResolvedValue({ok:true, json:async()=>({enabled})});
  try {
    render(<EstimateImportSettings API="/api" companyId={2} newEstimate={{}} projects={[]} estimatePackages={[]} />);
    expect(await screen.findByText(enabled ? /ИИ включён/ : /ИИ выключен/)).toBeInTheDocument();
  } finally { global.fetch = original; }
});
