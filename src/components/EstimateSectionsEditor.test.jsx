import { render, screen } from '@testing-library/react';
import EstimateSectionsEditor from './EstimateSectionsEditor';

describe('EstimateSectionsEditor', () => {
  it('keeps assignment fields out of the main estimate table', () => {
    render(
      <EstimateSectionsEditor
        selectedEstimate={{
          id: 25,
          projectName: 'Объект',
          sections: [{
            id: 1,
            name: 'Монтаж',
            items: [{
              id: 10,
              type: 'work',
              name: 'Монтаж шкафа',
              unit: 'шт',
              quantity: 5,
              priceWork: 2000,
              doneQuantity: 2,
              brigadeName: 'Старая бригада',
              executionPricePerUnit: 800,
            }],
          }],
        }}
        showEstimateIssuesOnly={false}
        mobileExpandedRenderLists={{}}
        setMobileExpandedRenderLists={jest.fn()}
        isMobile={false}
        estimateQualityRows={() => []}
        brigadeContracts={[]}
        userRole="директор"
        setSelectedEstimate={jest.fn()}
        setEstimatesList={jest.fn()}
        persistEstimate={jest.fn()}
        newEstimateItem={{sectionId: '', name: '', quantity: '', priceWork: '', priceMaterial: ''}}
        setNewEstimateItem={jest.fn()}
        estimateIssueFocusKey=""
      />
    );

    expect(screen.getByRole('columnheader', {name: 'Наименование'})).toBeInTheDocument();
    expect(screen.getByRole('columnheader', {name: 'План'})).toBeInTheDocument();
    expect(screen.getByRole('columnheader', {name: 'Цена'})).toBeInTheDocument();
    expect(screen.getByRole('columnheader', {name: 'Сумма'})).toBeInTheDocument();
    expect(screen.getByRole('columnheader', {name: 'Цена внутр.'})).toBeInTheDocument();
    expect(screen.getByRole('columnheader', {name: 'Сумма внутр.'})).toBeInTheDocument();
    expect(screen.getByLabelText('Договорная цена: Монтаж шкафа')).toHaveValue('2000');
    expect(screen.getByLabelText('Внутренняя цена: Монтаж шкафа')).toHaveValue('800');
    expect(screen.queryByRole('columnheader', {name: 'Кому'})).not.toBeInTheDocument();
    const completedValue = screen.getByLabelText('Выполнено: Монтаж шкафа');
    expect(completedValue.tagName).toBe('SPAN');
    expect(completedValue).toHaveTextContent('2 шт');
  });

  it('shows a plan of 100 m2 as 100 and lets a material unit be changed', () => {
    render(
      <EstimateSectionsEditor
        selectedEstimate={{
          id: 26,
          projectName: 'Объект',
          sections: [{
            id: 1,
            name: 'Отделка',
            items: [{
              id: 11,
              type: 'material',
              name: 'Штукатурка',
              unit: '100 м2',
              quantity: 100,
              priceMaterial: 400,
            }],
          }],
        }}
        showEstimateIssuesOnly={false}
        mobileExpandedRenderLists={{}}
        setMobileExpandedRenderLists={jest.fn()}
        isMobile={false}
        estimateQualityRows={() => []}
        brigadeContracts={[]}
        userRole="сметчик"
        setSelectedEstimate={jest.fn()}
        setEstimatesList={jest.fn()}
        persistEstimate={jest.fn()}
        newEstimateItem={{sectionId: '', name: '', quantity: '', priceWork: '', priceMaterial: ''}}
        setNewEstimateItem={jest.fn()}
        estimateIssueFocusKey=""
      />
    );
    expect(screen.getByLabelText('План: Штукатурка')).toHaveValue('100');
    expect(screen.getByLabelText('Единица: Штукатурка')).toHaveValue('100 м2');
    expect(screen.getByRole('option', {name: 'мешок'})).toBeInTheDocument();
  });

  it('lets a foreman report progress without editing the plan', () => {
    const estimate = {
      id: 27,
      sections: [{
        id: 1,
        name: 'Отделка',
        items: [{id: 3, type: 'work', name: 'Покраска', unit: 'м2', quantity: 10, priceWork: 450}],
      }],
    };
    const {rerender} = render(
      <EstimateSectionsEditor
        selectedEstimate={estimate}
        showEstimateIssuesOnly={false}
        mobileExpandedRenderLists={{}}
        setMobileExpandedRenderLists={jest.fn()}
        isMobile={false}
        estimateQualityRows={() => []}
        setSelectedEstimate={jest.fn()}
        setEstimatesList={jest.fn()}
        persistEstimate={jest.fn()}
        canDeleteEstimateRows={false}
        progressOnly
        newEstimateItem={{sectionId: '', name: '', quantity: '', priceWork: '', priceMaterial: ''}}
        setNewEstimateItem={jest.fn()}
        estimateIssueFocusKey=""
      />
    );
    expect(screen.queryByRole('button', {name: 'Удалить строку: Покраска'})).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', {name: 'Цена'})).toBeInTheDocument();
    expect(screen.getByLabelText('План: Покраска')).toBeDisabled();
    expect(screen.queryByPlaceholderText(/Добавить строку/)).toBeNull();
    expect(screen.getByLabelText('Сделано: Покраска')).toBeEnabled();
    rerender(
      <EstimateSectionsEditor
        selectedEstimate={estimate}
        showEstimateIssuesOnly={false}
        mobileExpandedRenderLists={{}}
        setMobileExpandedRenderLists={jest.fn()}
        isMobile={false}
        estimateQualityRows={() => []}
        setSelectedEstimate={jest.fn()}
        setEstimatesList={jest.fn()}
        persistEstimate={jest.fn()}
        canDeleteEstimateRows
        newEstimateItem={{sectionId: '', name: '', quantity: '', priceWork: '', priceMaterial: ''}}
        setNewEstimateItem={jest.fn()}
        estimateIssueFocusKey=""
      />
    );
    expect(screen.getByRole('button', {name: 'Удалить строку: Покраска'})).toBeInTheDocument();
  });
});

test.each([true,false])('foreman can open the customer estimate without price cells, mobile=%s', isMobile=>{
  render(<EstimateSectionsEditor selectedEstimate={{id:7,sections:[{items:[{name:'Монтаж',type:'work',quantity:3,unit:'шт',priceWork:102,executionPricePerUnit:40}]}]}}
    progressOnly userRole="прораб" isMobile={isMobile} estimateQualityRows={()=>[]} mobileExpandedRenderLists={{}} canDeleteEstimateRows={false}/>);
  expect(screen.getByLabelText('Сделано: Монтаж')).toBeEnabled();
  expect(screen.getByLabelText('План: Монтаж')).toBeDisabled();
  expect(screen.queryByRole('columnheader',{name:'Цена'})).toBeNull();
  expect(screen.queryByRole('columnheader',{name:'Цена внутр.'})).toBeNull();
  expect(screen.queryByText(/₽/)).toBeNull();
});

test.each(['снабженец', 'кладовщик', 'мастер', 'технадзор'])('%s does not see contractual or internal estimate money', role => {
  render(<EstimateSectionsEditor selectedEstimate={{id:8,sections:[{items:[
    {name:'Кирпич',type:'material',quantity:10,unit:'шт',priceMaterial:50,purchasePrice:20},
    {name:'Кладка',type:'work',quantity:2,unit:'м2',priceWork:300,executionPricePerUnit:90},
  ]}]}}
    progressOnly userRole={role} isMobile={false} estimateQualityRows={()=>[]} mobileExpandedRenderLists={{}} canDeleteEstimateRows={false}/>);
  expect(screen.queryByRole('columnheader',{name:'Цена'})).toBeNull();
  expect(screen.queryByRole('columnheader',{name:'Сумма'})).toBeNull();
  expect(screen.queryByRole('columnheader',{name:'Цена внутр.'})).toBeNull();
  expect(screen.queryByText(/₽/)).toBeNull();
});

test('estimator sees contractual and internal totals in separate columns', () => {
  render(<EstimateSectionsEditor selectedEstimate={{id:9,sections:[{name:'Отделка',items:[
    {name:'Штукатурка',type:'work',quantity:10,unit:'м2',priceWork:500,executionPricePerUnit:200},
  ]}]}}
    userRole="сметчик" isMobile={false} estimateQualityRows={()=>[]} mobileExpandedRenderLists={{}}
    setSelectedEstimate={jest.fn()} setEstimatesList={jest.fn()} persistEstimate={jest.fn()}
    newEstimateItem={{sectionId:'', name:'', quantity:'', priceWork:'', priceMaterial:''}} setNewEstimateItem={jest.fn()}/>);
  expect(screen.getByRole('columnheader', {name: 'Цена'})).toBeInTheDocument();
  expect(screen.getByRole('columnheader', {name: 'Сумма'})).toBeInTheDocument();
  expect(screen.getByRole('columnheader', {name: 'Цена внутр.'})).toBeInTheDocument();
  expect(screen.getByRole('columnheader', {name: 'Сумма внутр.'})).toBeInTheDocument();
  expect(screen.getByLabelText('Договорная цена: Штукатурка')).toHaveValue('500');
  expect(screen.getByLabelText('Внутренняя цена: Штукатурка')).toHaveValue('200');
  expect(screen.getAllByText(/Дог\./).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/Внутр\./).length).toBeGreaterThan(0);
});

test('estimator sees a coefficient-based internal rate instead of a zero', () => {
  render(<EstimateSectionsEditor selectedEstimate={{id:10,sections:[{name:'Отделка',items:[
    {name:'Штукатурка',type:'work',quantity:10,unit:'м2',priceWork:500,executionCoefficient:0.4},
  ]}]}}
    userRole="сметчик" isMobile={false} estimateQualityRows={()=>[]} mobileExpandedRenderLists={{}}
    setSelectedEstimate={jest.fn()} setEstimatesList={jest.fn()} persistEstimate={jest.fn()}
    newEstimateItem={{sectionId:'', name:'', quantity:'', priceWork:'', priceMaterial:''}} setNewEstimateItem={jest.fn()}/>);
  expect(screen.getByLabelText('Внутренняя цена: Штукатурка')).toHaveValue('200');
  expect(screen.getAllByText(/2[\s\u00a0]?000/).length).toBeGreaterThan(0);
});
