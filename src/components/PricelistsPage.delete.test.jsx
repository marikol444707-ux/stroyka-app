import { render, screen } from '@testing-library/react';
import PricelistsPage from './PricelistsPage';

const colors = { accent: '#00f', border: '#ccc', bgWhite: '#fff', accentLight: '#eef', text: '#111', info: '#06c', textMuted: '#888' };
const style = {};

const renderPage = (canDeletePricelist) => render(
  <PricelistsPage
    API=""
    C={colors}
    PRICELISTS_DATA={[]}
    UNITS={['шт']}
    buildPricelistContent={jest.fn()}
    btnB={style}
    btnG={style}
    btnGr={style}
    btnO={style}
    btnR={style}
    card={style}
    copyPricelist={jest.fn()}
    deletePlItem={jest.fn()}
    deletePricelist={jest.fn()}
    canDeletePricelist={canDeletePricelist}
    editingPlItem={null}
    exportToExcel={jest.fn()}
    inlineEditPl={null}
    inlineEditPlData={{}}
    inp={style}
    listSearch=""
    loadAll={jest.fn()}
    loadPricelistItems={jest.fn()}
    matchSearch={() => true}
    newPlItem={{}}
    newPricelist={{ name: '', forWho: '', coefficient: 1 }}
    pricelistItems={[]}
    pricelists={[{ id: 3, name: 'Отделка', forWho: 'Отделочники', coefficient: 1 }]}
    saveInlinePlItem={jest.fn()}
    savePlItem={jest.fn()}
    savePricelist={jest.fn()}
    selectedPricelist={null}
    setEditingItem={jest.fn()}
    setEditingPlItem={jest.fn()}
    setFromEstimateForm={jest.fn()}
    setGeneratePricelistForm={jest.fn()}
    setInlineEditPlData={jest.fn()}
    setInlineEditPrice={jest.fn()}
    setListSearch={jest.fn()}
    setNewPlItem={jest.fn()}
    setNewPricelist={jest.fn()}
    setPricelistItems={jest.fn()}
    setSelectedPricelist={jest.fn()}
    setShowForm={jest.fn()}
    setShowFromEstimate={jest.fn()}
    setShowGeneratePricelist={jest.fn()}
    showForm={false}
    showPreview={jest.fn()}
    startInlinePlEdit={jest.fn()}
    cancelInlinePlEdit={jest.fn()}
    tbl={style}
    tblC={style}
    tblH={style}
  />
);

test('an estimator does not see the price-list delete button', () => {
  renderPage(false);
  expect(screen.queryByRole('button', { name: 'Удалить прайс-лист' })).not.toBeInTheDocument();
});

test('a director still sees the price-list delete button', () => {
  renderPage(true);
  expect(screen.getByRole('button', { name: 'Удалить прайс-лист' })).toBeInTheDocument();
});
