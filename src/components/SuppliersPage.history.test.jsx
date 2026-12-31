import React from 'react';
import { render, screen } from '@testing-library/react';
import SuppliersPage from './SuppliersPage';
import { C, card, inp, btnO, btnG, btnGr, btnR, btnB, badge } from '../constants/uiTheme';

test('история поставщика показывает фактический склад назначения', () => {
  render(<SuppliersPage
    C={C} card={card} inp={inp} btnO={btnO} btnG={btnG} btnGr={btnGr} btnR={btnR} btnB={btnB} badge={badge}
    suppliersTab="history" setSuppliersTab={jest.fn()} showForm={false} setShowForm={jest.fn()}
    editingItem={null} setEditingItem={jest.fn()} newSupplier={{}} setNewSupplier={jest.fn()}
    supplierCategories={[]} suppliers={[]} saveSupplier={jest.fn()} deleteSupplier={jest.fn()} loadAll={jest.fn()}
    listSearch="" setListSearch={jest.fn()} matchSearch={() => true}
    setSupplierInviteForm={jest.fn()} setGeneratedInviteLink={jest.fn()} setShowSupplierInviteModal={jest.fn()}
    newRequest={{project:'',selectedSuppliers:[],items:[]}} setNewRequest={jest.fn()} projects={[]}
    getProjectWorkPackageOptions={() => []} units={[]} saveRequest={jest.fn()} supplyRequests={[]}
    parseSupplyItems={() => []} renderSupplyRequestOrigin={() => null} supplyRequestOrigin={() => null}
    showOffers={null} setShowOffers={jest.fn()} cancelRequest={jest.fn()} newOffer={{}}
    setNewOffer={jest.fn()} saveOffer={jest.fn()} supplierOffers={[]} isLeadership={false}
    approveOffer={jest.fn()} compareResultByReq={{}} compareLoadingReqId={null} runCompareKp={jest.fn()}
    fileSrc={jest.fn()} parseOfferItems={() => []} selectSupplierOffer={jest.fn()}
    rejectSupplierOffer={jest.fn()} withdrawSupplierOffer={jest.fn()}
    supplyDeliveries={[{id: 40, materialName:'Цемент', receivedQuantity:15, unit:'мешок', project:'Основной склад', warehouseTarget:'main', waybillNumber:'УПД-ОС-338', totalPrice:7800, status:'Принято'}]}
    supplyHistory={[]}
  />);
  expect(screen.getByText(/Основной склад/)).toBeInTheDocument();
  expect(screen.queryByText(/мешок · Основной склад · накл/)).toBeInTheDocument();
});
