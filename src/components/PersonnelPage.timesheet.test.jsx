import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import PersonnelPage from './PersonnelPage';

const C = { text: '#111', textSec: '#666', textMuted: '#999', success: 'green', border: '#ccc' };

function renderTimesheet(companyContext,extra={}) {
  const toggleDay = jest.fn();
  render(
    <PersonnelPage
      C={C}
      btnG={{}}
      btnO={{}}
      calcSalary={() => 0}
      companyContext={companyContext}
      daysInMonth={['2026-07-01']}
      matchSearch={() => true}
      personnelTab="timesheet"
      setPersonnelTab={() => {}}
      setShowForm={() => {}}
      staff={[{ id: 5, name: 'Анна', role: 'мастер' }]}
      tbl={{}}
      tblC={{}}
      tblH={{}}
      timesheet={{}}
      toggleDay={toggleDay}
      workedDays={() => 0}
      {...extra}
    />
  );
  return toggleDay;
}

describe('timesheet grid follows the selected company', () => {
  it('keeps day cells read-only while every company is selected', () => {
    const toggleDay = renderTimesheet({ mode: 'all_companies', selectedCompanyId: null });
    expect(screen.getByText(/табель только для просмотра/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Анна').closest('tr').querySelector('td:nth-child(2)'));
    expect(toggleDay).not.toHaveBeenCalled();
  });

  it('lets a single selected company mark a day', () => {
    const toggleDay = renderTimesheet({ mode: 'company', selectedCompanyId: 10 });
    expect(screen.queryByText(/табель только для просмотра/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Анна').closest('tr').querySelector('td:nth-child(2)'));
    expect(toggleDay).toHaveBeenCalledWith(5, '2026-07-01');
  });
});

test('personnel print follows the chosen month instead of the visible grid or search',async()=>{
  const oldFetch=global.fetch;
  global.fetch=jest.fn(async url=>({ok:true,json:async()=>url.endsWith('/staff')
    ?[{id:5,companyId:10,name:'Анна',role:'Рабочий'}]
    :url.includes('/timesheet?')?[{staffId:5,day:'2026-02-28',month:'2026-02'}]
    :{companyId:10,fullName:'ООО Учебное'}}));
  try{
    const preview=jest.fn();
    renderTimesheet({mode:'company',selectedCompanyId:10,selectedCompany:{role:'директор'}},
      {currentUser:{id:3},showPreview:preview,API:'/api'});
    fireEvent.change(screen.getByLabelText('Месяц табеля'),{target:{value:'2026-02'}});
    fireEvent.click(screen.getByRole('button',{name:'Черновик Т-12'}));
    await waitFor(()=>expect(preview).toHaveBeenCalledWith(expect.stringContaining('2026-02-28'),'Т-12 — табель · 2026-02'));
    expect(global.fetch).toHaveBeenCalledWith('/api/timesheet?month=2026-02',expect.objectContaining({cache:'no-store'}));
  }finally{global.fetch=oldFetch;}
});
