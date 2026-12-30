import { businessDate } from '../../utils/moscowTime';

export const createSupplyRequestForm = (overrides = {}) => ({
  items: [{materialName: '', quantity: '', unit: 'шт', workPackage: ''}],
  project: '',
  urgency: 'обычная',
  notes: '',
  category: '',
  ...overrides,
});

export const createKpResponseForm = (overrides = {}) => ({
  pricePerUnit: '',
  deliveryDays: '',
  paymentTerms: 'Постоплата',
  vatIncluded: true,
  validUntil: '',
  supplierMessage: '',
  pdfUrl: '',
  ...overrides,
});

export const createOfferInvoiceForm = (overrides = {}, zone) => ({
  invoiceNumber: '',
  invoiceDate: businessDate(new Date(), zone),
  amount: '',
  vatAmount: '',
  description: '',
  fileUrl: '',
  ...overrides,
});

export const createShipmentForm = (overrides = {}, zone) => ({
  shippedQuantity: '',
  waybillNumber: '',
  waybillDate: businessDate(new Date(), zone),
  vehicleNumber: '',
  driverName: '',
  documentUrl: '',
  photoUrl: '',
  ...overrides,
});

export const createReceiveForm = (overrides = {}) => ({
  receivedQuantity: '',
  qualityStatus: 'Принято',
  qualityNotes: '',
  photoUrl: '',
  claimDescription: '',
  ...overrides,
});

export const createSupplierInviteForm = (overrides = {}) => ({
  presetName: '',
  presetCategory: 'Сыпучие и бетон',
  supplierId: null,
  expiresInDays: 14,
  ...overrides,
});

export const createSupplierForm = (overrides = {}) => ({
  name: '',
  phone: '',
  email: '',
  specialization: '',
  category: 'Сыпучие и бетон',
  rating: 5.0,
  status: 'Активный',
  ...overrides,
});

export const createSupplierOfferForm = (overrides = {}) => ({
  supplierId: '',
  pricePerUnit: '',
  deliveryDays: '',
  notes: '',
  ...overrides,
});

export const createRequestForm = (overrides = {}) => ({
  items: [{materialName: '', quantity: '', unit: 'шт', workPackage: ''}],
  project: '',
  deliveryAddress: '',
  notes: '',
  selectedSuppliers: [],
  category: '',
  ...overrides,
});

export const createSupplierInvoiceForm = (overrides = {}) => ({
  supplierName: '',
  projectName: '',
  workPackage: '',
  invoiceNumber: '',
  invoiceDate: '',
  amount: '',
  vatAmount: '',
  description: '',
  ...overrides,
});
