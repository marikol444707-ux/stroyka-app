import { displayedProjectBudget } from './projectBudgetDisplay';

const project = { id: 11, companyId: 4, name: 'Штукатурка', budget: 0 };
const estimate = {
  id: 103,
  companyId: 4,
  projectId: 11,
  status: 'Активная',
  smetaType: 'Заказчик',
  sections: [{
    name: 'Отделка',
    items: [
      { name: 'Штукатурка стен', type: 'work', quantity: 100, priceWork: 15432.64 },
      { name: 'Смесь', type: 'material', quantity: 40, priceMaterial: 25961.025 },
    ],
  }],
};

test('an empty contract budget shows the active customer estimate total', () => {
  expect(displayedProjectBudget(project, [estimate])).toBeCloseTo(2581705);
});

test('a filled contract budget stays as entered', () => {
  expect(displayedProjectBudget({ ...project, budget: 3000000 }, [estimate])).toBe(3000000);
});

test('another company estimate does not fill the budget', () => {
  expect(displayedProjectBudget(project, [{ ...estimate, companyId: 9 }])).toBe(0);
});

test('two active estimates in one package are not added together', () => {
  expect(displayedProjectBudget(project, [estimate, { ...estimate, id: 104 }])).toBe(0);
});
