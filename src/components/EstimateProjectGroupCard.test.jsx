import React from 'react';
import { render, screen } from '@testing-library/react';
import EstimateProjectGroupCard from './EstimateProjectGroupCard';

const estimate = {
  id: 1,
  name: 'Объектная смета',
  projectName: 'Тестовый объект',
  smetaType: 'Заказчик',
  workPackage: 'Основная',
  status: 'Активная',
  version: '1.0',
  sections: [],
};

describe('EstimateProjectGroupCard', () => {
  it('keeps the expanded estimate list compact without repeating active estimate details', () => {
    render(
      <EstimateProjectGroupCard
        C={{bg:'#111',bgWhite:'#222',bgGray:'#333',border:'#444',text:'#fff',textSec:'#bbb',textMuted:'#888',success:'#2d9',info:'#59f',infoLight:'#123',infoBorder:'#456',warning:'#fa0'}}
        card={{}}
        badge={() => ({})}
        projectName="Тестовый объект"
        groups={[["group", [estimate]]]}
        isOpen
        onToggle={jest.fn()}
        setSelectedEstimate={jest.fn()}
        estimateTypeIcon={() => 'S'}
        estimateKind={row => row.smetaType}
        estimatePackage={row => row.workPackage}
        estimateUpdatedTs={() => 1}
        estimateTotal={() => 1000}
        estimateStatusView={() => ({label:'Активная'})}
        estimateDisplayVersion={() => 'v1.0'}
        isArchivedEstimate={() => false}
        setEstimateStatusRemote={jest.fn()}
      />,
    );

    const estimateName = screen.getByTitle('Объектная смета');
    expect(estimateName).toBeInTheDocument();
    expect(estimateName).toHaveStyle({whiteSpace:'nowrap', textOverflow:'ellipsis'});
    expect(screen.getByText(/Текущая согласованная: Объектная смета/)).toBeInTheDocument();
    expect(screen.queryByText(/Сейчас в расчётах/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Цепочка:/)).not.toBeInTheDocument();
  });

  it('separates the current approved version from drafts and previous versions', () => {
    const draft = {...estimate, id: 2, name: 'Черновик отделки', status: 'Черновик'};
    const previous = {...estimate, id: 3, name: 'Прошлая редакция', status: 'Архив'};
    render(
      <EstimateProjectGroupCard
        C={{bg:'#111',bgWhite:'#222',bgGray:'#333',border:'#444',text:'#fff',textSec:'#bbb',textMuted:'#888',success:'#2d9',info:'#59f',infoLight:'#123',infoBorder:'#456',warning:'#fa0'}}
        card={{}}
        badge={() => ({})}
        projectName="Тестовый объект"
        groups={[["group", [draft, previous, estimate]]]}
        isOpen
        onToggle={jest.fn()}
        setSelectedEstimate={jest.fn()}
        estimateTypeIcon={() => 'S'}
        estimateKind={row => row.smetaType}
        estimatePackage={row => row.workPackage}
        estimateUpdatedTs={row => row.id}
        estimateTotal={() => 1000}
        estimateStatusView={row => ({label: row.status})}
        estimateDisplayVersion={() => 'v1.0'}
        isArchivedEstimate={row => row.status === 'Архив'}
        setEstimateStatusRemote={jest.fn()}
        canActivate
      />,
    );
    expect(screen.getByText(/Текущая согласованная: Объектная смета/)).toBeInTheDocument();
    expect(screen.getByTitle('Черновик отделки')).toBeInTheDocument();
    expect(screen.getByTitle('Прошлая редакция')).toBeInTheDocument();
    expect(screen.getByText(/черновиков 1 · предыдущих 1/)).toBeInTheDocument();
  });
});

test('foreman never sees customer totals or a price placeholder in an expanded group',()=>{
 const {container}=render(<EstimateProjectGroupCard hideMoney C={{}} badge={()=>({})} isOpen groups={[['group',[estimate]]]}
    estimateTypeIcon={()=>''} estimateKind={row=>row.smetaType} estimatePackage={()=>''} estimateUpdatedTs={()=>1}
    estimateTotal={()=>456} estimateStatusView={()=>({label:'Активная'})} estimateDisplayVersion={()=>''} isArchivedEstimate={()=>false}/>);
 expect(container.textContent).not.toContain('₽');
 expect(container.textContent).toContain(estimate.name);
});
