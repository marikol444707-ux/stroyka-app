import {act,fireEvent, render, screen, waitFor} from '@testing-library/react';

import ProjectDocumentsRegistryPanel from './ProjectDocumentsRegistryPanel';
import {CompanyTimeZone} from '../utils/moscowTime';
import {RecordFocus} from '../features/navigation/RecordFocus';


const buildProps = (overrides = {}) => ({
  projectId: 17,
  projectName: 'Лицей',
  projectDocuments: [],
  newProjectDoc: {
    side: 'customer',
    docType: 'Договор',
    number: '',
    docDate: '',
    counterparty: '',
    signStatus: 'Не подписан',
    scanUrl: '',
    amount: '',
    notes: '',
    basisContractDocumentId: null,
  },
  setNewProjectDoc: jest.fn(),
  showDocForm: true,
  setShowDocForm: jest.fn(),
  uploadingDoc: false,
  setUploadingDoc: jest.fn(),
  uploadPhoto: jest.fn().mockResolvedValue('/tenant-files/41/content'),
  fileSrc: value => value,
  loadAll: jest.fn(),
  user: {name: 'Директор'},
  C: {
    accent: '#2563eb',
    accentBorder: '#bfdbfe',
    accentLight: '#eff6ff',
    border: '#e5e7eb',
    card: '#ffffff',
    success: '#15803d',
    successLight: '#f0fdf4',
    text: '#111827',
    textMuted: '#6b7280',
    textSec: '#4b5563',
    warning: '#b45309',
    warningBorder: '#fde68a',
    warningLight: '#fffbeb',
  },
  card: {},
  inp: {},
  btnO: {},
  btnG: {},
  btnB: {},
  btnR: {},
  ...overrides,
});


describe('ProjectDocumentsRegistryPanel', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('requests a protected URL for a new project-document scan', async () => {
    const props = buildProps();
    const {container} = render(<ProjectDocumentsRegistryPanel {...props}/>);
    const file = new File(['scan'], 'contract.pdf', {type: 'application/pdf'});
    const fileInputs = container.querySelectorAll('input[type="file"]');

    fireEvent.change(fileInputs[0], {target: {files: [file]}});

    await waitFor(() => expect(props.uploadPhoto).toHaveBeenCalledWith(file, {
      projectId: 17,
      projectName: 'Лицей',
      context: 'project-documents',
      preferProtectedUrl: true,
    }));
    expect(props.setNewProjectDoc).toHaveBeenCalled();
    const updater=props.setNewProjectDoc.mock.calls.at(-1)[0];
    expect(updater(props.newProjectDoc)).toMatchObject({
      scanUrl:'/tenant-files/41/content',signStatus:'Не подписан',
    });
  });

  it('keeps archived documents out of the active registry', () => {
    const props = buildProps({
      showDocForm: false,
      user: {name: 'Директор', role: 'директор'},
      projectDocuments: [
        {id: 1, projectName: 'Лицей', side: 'customer', docType: 'Договор', number: '1', signStatus: 'Не подписан', archivedAt: ''},
        {id: 2, projectName: 'Лицей', side: 'customer', docType: 'Акт', number: '2', signStatus: 'Подписан', archivedAt: '2026-12-20'},
      ],
    });
    const {getByText, queryByText} = render(<ProjectDocumentsRegistryPanel {...props}/>);
    expect(getByText(/Договор № 1/)).toBeInTheDocument();
    expect(queryByText(/Акт № 2/)).toBeNull();
    fireEvent.click(getByText('Архив'));
    expect(getByText(/Акт № 2/)).toBeInTheDocument();
    expect(queryByText(/Договор № 1/)).toBeNull();
  });

  it('opens the archive tab when a notification focuses an archived document', async () => {
    const props = buildProps({
      showDocForm: false,
      user: {name: 'Директор', role: 'директор'},
      projectDocuments: [
        {id: 1, projectName: 'Лицей', side: 'customer', docType: 'Договор', number: '1', signStatus: 'Не подписан', archivedAt: ''},
        {id: 2, projectName: 'Лицей', side: 'customer', docType: 'Акт', number: '2', signStatus: 'Подписан', archivedAt: '2026-12-20'},
      ],
    });
    const {getByText, queryByText} = render(
      <RecordFocus.Provider value={[{recordType: 'document', id: 2}, jest.fn()]}>
        <ProjectDocumentsRegistryPanel {...props}/>
      </RecordFocus.Provider>,
    );
    await waitFor(() => expect(getByText(/Акт № 2/)).toBeInTheDocument());
    expect(queryByText(/Договор № 1/)).toBeNull();
    expect(document.getElementById('project-document-2')).not.toBeNull();
  });

  it('keeps archived KS-2 acts available for an active KS-3 review', () => {
    const props = buildProps({
      showDocForm: false,
      user: {name: 'Директор', role: 'директор'},
      projectDocuments: [
        {id: 40, companyId: 3, projectId: 17, projectName: 'Лицей', side: 'customer', docType: 'Договор',
          number: '15', signStatus: 'Подписан', partySnapshot: {schemaVersion: 1}, partySnapshotHash: 'a'.repeat(64)},
        {id: 41, companyId: 3, projectId: 17, projectName: 'Лицей', side: 'customer', docType: 'Акт КС-2',
          number: '2', signStatus: 'Подписан', amount: 600, scanUrl: '/tenant-files/41/content',
          basisContractDocumentId: 40, partySnapshotHash: 'b'.repeat(64), archivedAt: '2026-12-20',
          partySnapshot: {bothSignaturesVerified: true, frozenBy: {role: 'директор'}, source: {fileUrl: '/tenant-files/41/content', fileId: 41}}},
        {id: 42, companyId: 3, projectId: 17, projectName: 'Лицей', side: 'customer', docType: 'Акт КС-3',
          number: '3', signStatus: 'На подписи', amount: 600, scanUrl: '/tenant-files/42/content',
          basisContractDocumentId: 40},
      ],
      companyId: 3,
    });
    const {getByText} = render(<ProjectDocumentsRegistryPanel {...props}/>);
    expect(getByText(/КС-2 № 2/)).toBeInTheDocument();
  });

  it('does not offer scan replacement after the signed copy is fixed', () => {
    const props = buildProps({
      showDocForm: false,
      user: {name: 'Директор', role: 'директор'},
      projectDocuments: [{
        id: 9, projectName: 'Лицей', side: 'contractor', docType: 'Акт выполненных работ',
        number: '7', signStatus: 'Подписан', scanUrl: '/tenant-files/9/content', signedScanUrl: '/tenant-files/9/content',
      }],
    });
    const {container, queryByLabelText} = render(<ProjectDocumentsRegistryPanel {...props}/>);
    expect(container.querySelector('input[type="file"]')).toBeNull();
    expect(queryByLabelText('Удалить запись')).toBeNull();
  });

  it('starts a clean next version from a frozen customer contract', () => {
    const props=buildProps({
      showDocForm:false,
      projectDocuments:[{
        id:9,projectName:'Лицей',side:'customer',docType:'Договор',number:'1',
        docDate:'2026-10-01',counterparty:'ООО Заказчик',signStatus:'Подписан',
        scanUrl:'/tenant-files/9/content',contractVersion:1,
        partySnapshot:{schemaVersion:1},partySnapshotHash:'a'.repeat(64),notes:'',
      }],
    });
    const {getByRole}=render(<ProjectDocumentsRegistryPanel {...props}/>);
    fireEvent.click(getByRole('button',{name:/Новая версия/i}));
    expect(props.setNewProjectDoc).toHaveBeenCalledWith(expect.objectContaining({
      revisesDocumentId:9,number:'1',signStatus:'Не подписан',scanUrl:'',
    }));
    expect(props.setShowDocForm).toHaveBeenCalledWith(true);
  });

  it('prefills the exact project customer when opening a new document', () => {
    const props=buildProps({showDocForm:false,projectCustomerName:'ООО Заказчик'});
    const {getByRole}=render(<ProjectDocumentsRegistryPanel {...props}/>);
    fireEvent.click(getByRole('button',{name:/Добавить документ/i}));
    expect(props.setNewProjectDoc).toHaveBeenCalledWith(expect.objectContaining({
      counterparty:'ООО Заказчик',revisesDocumentId:null,scanUrl:'',
    }));
    expect(props.setShowDocForm).toHaveBeenCalledWith(true);
  });

  it('links an exact customer card before the customer KS flow', async () => {
    const fetchMock=jest.fn().mockImplementation(url => {
      if (String(url).endsWith('/clients')) {
        return Promise.resolve({ok:true,json:async()=>[
          {id:8,companyId:3,name:'Лицей №4',status:'Активен'},
        ]});
      }
      if (String(url).endsWith('/projects/17')) {
        return Promise.resolve({ok:true,json:async()=>({ok:true})});
      }
      return Promise.resolve({ok:true,json:async()=>[]});
    });
    global.fetch=fetchMock;
    const props=buildProps({
      user:{name:'Сметчик',role:'сметчик'},
      companyId:3,
      companyContext:{
        mode:'company',
        selectedCompanyId:3,
        selectedCompany:{companyId:3,readOnly:false,active:true,companyActive:true,role:'директор'},
      },
      refreshProjectList:jest.fn(),
      projectCustomerName:'Лицей №4',
      projectClientId:null,
    });
    render(<ProjectDocumentsRegistryPanel {...props}/>);
    const select=await screen.findByLabelText('Заказчик объекта');
    fireEvent.change(select,{target:{value:'8'}});
    await waitFor(() => expect(fetchMock.mock.calls.some(([url,options]) =>
      String(url).endsWith('/projects/17') && options?.method === 'PUT')).toBe(true));
    const update=fetchMock.mock.calls.find(([url,options]) =>
      String(url).endsWith('/projects/17') && options?.method === 'PUT');
    expect(JSON.parse(update[1].body)).toEqual({clientId:8});
    await waitFor(() => expect(props.refreshProjectList).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText('Сначала выберите карточку заказчика для объекта')).toBeNull());
  });

  it('keeps the recognition upload compatible while binding it to the exact project', async () => {
    const props = buildProps();
    const {container} = render(<ProjectDocumentsRegistryPanel {...props}/>);
    const file = new File(['scan'], 'recognition-source.pdf', {type: 'application/pdf'});
    const fileInputs = container.querySelectorAll('input[type="file"]');

    fireEvent.change(fileInputs[1], {target: {files: [file]}});

    await waitFor(() => expect(props.uploadPhoto).toHaveBeenCalledWith(file, {
      projectId: 17,
      projectName: 'Лицей',
      context: 'project-contract-documents',
    }));
  });

  it('requests a protected URL when adding a scan to an existing project document', async () => {
    global.fetch = jest.fn().mockResolvedValue({ok: true});
    const props = buildProps({
      showDocForm: false,
      projectDocuments: [{
        id: 9,
        projectName: 'Лицей',
        side: 'customer',
        docType: 'Договор',
        number: '1',
        docDate: '',
        counterparty: '',
        signStatus: 'Не подписан',
        scanUrl: '',
        notes: '',
      }],
    });
    const {container} = render(<ProjectDocumentsRegistryPanel {...props}/>);
    const file = new File(['scan'], 'signed-contract.pdf', {type: 'application/pdf'});
    const fileInputs = container.querySelectorAll('input[type="file"]');

    fireEvent.change(fileInputs[0], {target: {files: [file]}});

    await waitFor(() => expect(props.uploadPhoto).toHaveBeenCalledWith(file, {
      projectId: 17,
      projectName: 'Лицей',
      context: 'project-documents',
      preferProtectedUrl: true,
    }));
  });

  it('selects the only signed customer contract when KS-2 is chosen', () => {
    const contract={
      id:40,projectName:'Лицей',side:'customer',docType:'Договор',number:'15',
      contractVersion:2,partySnapshot:{schemaVersion:1},signStatus:'Подписан',
      scanUrl:'/tenant-files/40/content',
    };
    const props=buildProps({projectDocuments:[contract]});
    const {getByDisplayValue}=render(<ProjectDocumentsRegistryPanel {...props}/>);
    fireEvent.change(getByDisplayValue('Договор'),{target:{value:'Акт КС-2'}});
    expect(props.setNewProjectDoc).toHaveBeenCalledWith(expect.objectContaining({
      docType:'Акт КС-2',basisContractDocumentId:40,
    }));
  });

  it('does not save KS-2 without the remaining accepted volume', async () => {
    const props=buildProps({newProjectDoc:{...buildProps().newProjectDoc,
      docType:'Акт КС-2',signStatus:'На подписи',basisContractDocumentId:40,amount:'100.05',
    }});
    global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>[]});
    const {getByRole}=render(<ProjectDocumentsRegistryPanel {...props}/>);
    await waitFor(()=>expect(global.fetch).toHaveBeenCalled());
    await waitFor(()=>expect(document.body.textContent).toContain('Нет свободного принятого объёма'));
    fireEvent.click(getByRole('button',{name:/Сохранить/i}));
    expect(getByRole('alert')).toHaveTextContent('оставшийся принятый объём');
    expect(global.fetch.mock.calls.every(([url])=>String(url).includes('/work-journal'))).toBe(true);
  });

  it('shows remaining accepted volume after an earlier KS-2 occupied part of the journal row', async () => {
    global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>[
      {id:8,companyId:3,projectId:17,status:'Подтверждено',quantity:25,unit:'м',description:'Кладка'},
    ]});
    const props=buildProps({
      companyId:3,
      projectDocuments:[{id:44,companyId:3,projectId:17,side:'customer',docType:'Акт КС-2',
        signStatus:'На подписи',ks2Volumes:[{journalId:8,quantity:'20'}]}],
      newProjectDoc:{...buildProps().newProjectDoc,docType:'Акт КС-2',signStatus:'На подписи',
        basisContractDocumentId:40,amount:'50'},
    });
    const {findByText}=render(<ProjectDocumentsRegistryPanel {...props}/>);
    expect(await findByText(/принято 25 м · уже в КС-2 20 · доступно 5/)).toBeInTheDocument();
    expect(global.fetch.mock.calls[0][0]).toContain('/work-journal?project_id=17');
  });

  it('loads older accepted journal rows that are outside the paged screen journal', async () => {
    global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>[
      {id:99,companyId:3,projectId:17,status:'Подтверждено',quantity:12,unit:'м',description:'Старая кладка'},
    ]});
    const props=buildProps({
      companyId:3,
      workJournal:[],
      newProjectDoc:{...buildProps().newProjectDoc,docType:'Акт КС-2',signStatus:'На подписи',
        basisContractDocumentId:40,amount:'50'},
    });
    const {findByText}=render(<ProjectDocumentsRegistryPanel {...props}/>);
    expect(await findByText(/Старая кладка/)).toBeInTheDocument();
  });

  it('lets the user reserve only part of a selected journal row', async () => {
    global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>[
      {id:8,companyId:3,projectId:17,status:'Подтверждено',quantity:25,unit:'м',description:'Кладка'},
    ]});
    const props=buildProps({
      companyId:3,
      newProjectDoc:{...buildProps().newProjectDoc,docType:'Акт КС-2',signStatus:'На подписи',
        basisContractDocumentId:40,amount:'50'},
    });
    const {findByRole,getByLabelText,rerender}=render(<ProjectDocumentsRegistryPanel {...props}/>);
    fireEvent.click(await findByRole('checkbox'));
    expect(props.setNewProjectDoc).toHaveBeenCalledWith(expect.objectContaining({
      journalVolumes:[{journalId:8,quantity:25}],
    }));
    rerender(<ProjectDocumentsRegistryPanel {...props} newProjectDoc={{...props.newProjectDoc,
      journalVolumes:[{journalId:8,quantity:25}]}}/>);
    fireEvent.change(getByLabelText('Объём работы № 8'),{target:{value:'20'}});
    expect(props.setNewProjectDoc).toHaveBeenCalledWith(expect.objectContaining({
      journalVolumes:[{journalId:8,quantity:'20'}],
    }));
  });

  it('clears journal volumes when the document type leaves KS-2', () => {
    const props=buildProps({newProjectDoc:{...buildProps().newProjectDoc,
      docType:'Акт КС-2',signStatus:'На подписи',journalVolumes:[{journalId:8,quantity:20}],
    }});
    global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>[]});
    const {getByDisplayValue}=render(<ProjectDocumentsRegistryPanel {...props}/>);
    fireEvent.change(getByDisplayValue('Акт КС-2'),{target:{value:'Акт КС-3'}});
    expect(props.setNewProjectDoc).toHaveBeenCalledWith(expect.objectContaining({
      docType:'Акт КС-3',journalVolumes:undefined,
    }));
  });

  it('does not save a customer KS act without a contract basis', async () => {
    const props=buildProps({newProjectDoc:{...buildProps().newProjectDoc,
      docType:'Акт КС-2',signStatus:'Не подписан',
    }});
    global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>[]});
    const {getByRole}=render(<ProjectDocumentsRegistryPanel {...props}/>);
    await waitFor(()=>expect(global.fetch).toHaveBeenCalled());
    fireEvent.click(getByRole('button',{name:/Сохранить/i}));
    expect(getByRole('alert')).toHaveTextContent('договор-основание');
    expect(global.fetch.mock.calls.every(([url])=>String(url).includes('/work-journal'))).toBe(true);
  });

  it('shows the frozen KS contract basis without offering a contract revision', () => {
    const props=buildProps({showDocForm:false,projectDocuments:[{
      id:44,projectName:'Лицей',side:'customer',docType:'Акт КС-3',number:'3',
      signStatus:'Подписан',scanUrl:'/tenant-files/78/content',notes:'',
      partySnapshot:{documentKind:'customerWorkAct',contractBasis:{documentId:40,number:'15',version:2}},
    }]});
    const {getByText,queryByRole}=render(<ProjectDocumentsRegistryPanel {...props}/>);
    expect(getByText('Стороны и договор-основание зафиксированы')).toBeInTheDocument();
    expect(getByText('По договору № 15 · версия 2')).toBeInTheDocument();
    expect(queryByRole('button',{name:/Новая версия/i})).not.toBeInTheDocument();
  });
});

test('a signed KS does not keep the draft review label next to the signed status', () => {
  const original=global.fetch;
  global.fetch=jest.fn(async()=>({ok:true,json:async()=>({companyId:3,projectId:17,contracts:[]})}));
  try {
    const props=buildProps({
      showDocForm:false,
      companyId:3,
      user:{id:7,role:'директор',name:'Директор'},
      projectDocuments:[{
        id:73,companyId:3,projectId:17,projectName:'Лицей',side:'customer',docType:'Акт КС-2',
        number:'73',signStatus:'Подписан',scanUrl:'/tenant-files/73/content',reviewStatus:'Черновик',
        amount:1200,docDate:'2027-01-31',
      }],
    });
    const {getByRole,queryByText}=render(<ProjectDocumentsRegistryPanel {...props}/>);
    expect(getByRole('group',{name:'Сведения о документе'})).toHaveTextContent('КС-2 № 73');
    expect(queryByText(/Черновик/)).toBeNull();
    expect(getByRole('group',{name:'Сведения о документе'}).parentElement).toHaveTextContent('Подписан');
  } finally {global.fetch=original;}
});

test('director settlement reloads after the document registry refreshes', async () => {
  const original=global.fetch;
  const settlement={companyId:3,projectId:17,projectName:'Лицей',contractAmount:'1200.00',
    acceptedAmount:'0.00',paidAmount:'0.00',advanceCredited:'0.00',retentionAmount:'0.00',
    remainingDebt:'0.00',cashReceived:'0.00',unlinkedAmount:'0.00',reconciled:true,issues:[],contracts:[]};
  let settlementReads=0;
  global.fetch=jest.fn(async url=>{
    if (!String(url).includes('/customer-settlement')) return {ok:true,json:async()=>[]};
    settlementReads += 1;
    const amount = settlementReads>1 ? '1200.00' : '0.00';
    return {ok:true,json:async()=>({...settlement,acceptedAmount:amount,remainingDebt:amount})};
  });
  try {
    const props=buildProps({
      showDocForm:false,companyId:3,user:{id:7,role:'директор',name:'Директор'},
      projectDocuments:[{id:73,companyId:3,projectId:17,projectName:'Лицей',side:'customer',
        docType:'Акт КС-3',number:'3',signStatus:'На подписи',scanUrl:'/scan',reviewStatus:'Черновик'}],
    });
    const view=render(<ProjectDocumentsRegistryPanel {...props}/>);
    expect(await screen.findByLabelText('Окончательный расчёт по договору')).toHaveTextContent('0,00 ₽');
    view.rerender(<ProjectDocumentsRegistryPanel {...props} projectDocuments={[{
      ...props.projectDocuments[0],signStatus:'Подписан',reviewStatus:'Черновик',
    }]}/>);
    await waitFor(()=>expect(screen.getByLabelText('Окончательный расчёт по договору')).toHaveTextContent('1 200,00 ₽'));
    expect(global.fetch.mock.calls.filter(([url])=>String(url).includes('/customer-settlement')).length).toBeGreaterThan(1);
  } finally {global.fetch=original;}
});

test('registry binds same-name documents and related records to the exact company and project',()=>{
  const props=buildProps({showDocForm:false,companyId:3,projectDocuments:[
    {id:1,companyId:3,projectId:17,projectName:'Старое название',side:'customer',docType:'Договор',number:'DOC-17'},
    {id:2,companyId:2,projectId:18,projectName:'Лицей',side:'customer',docType:'Договор',number:'OTHER-18'}
  ], relatedDocuments:[
    {id:11,companyId:3,projectId:17,kind:'Акт',number:'ACT-11'},
    {id:12,companyId:2,projectId:17,kind:'Акт',number:'OTHER-12'}
  ]});
  const {container}=render(<ProjectDocumentsRegistryPanel {...props}/>);
  expect(container.textContent).toContain('DOC-17');
  expect(container.textContent).toContain('ACT-11');
  expect(container.textContent).not.toContain('OTHER-');
});

test('only director can verify both signatures on the displayed KS file',async()=>{
  const prior=global.fetch;
  const writes=jest.fn().mockResolvedValue({ok:true,json:async()=>({ok:true})});
  global.fetch=(url,options)=>String(url).includes('/control-originals/')
    ? Promise.resolve({ok:true,json:async()=>[]}) : writes(url,options);
  const prompt=jest.spyOn(window,'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  try {
    const doc={id:44,projectId:17,projectName:'Лицей',side:'customer',docType:'Акт КС-2',
      number:'3',amount:120,scanUrl:'/tenant-files/41/content',signStatus:'На подписи'};
    const props=buildProps({projectDocuments:[doc],showDocForm:false});
    const ui=role=><ProjectDocumentsRegistryPanel {...props} user={{role,name:role}}/>;
    const {rerender,queryByRole,getByRole}=render(ui('бухгалтер'));
    const button={name:'Подтвердить обе подписи'};
    expect(queryByRole('button',button)).toBeNull();
    rerender(ui('зам_директора'));
    expect(queryByRole('button',button)).toBeNull();
    rerender(ui('директор'));
    await act(async()=>{fireEvent.click(getByRole('button',button));});
    expect(writes).not.toHaveBeenCalled();
    fireEvent.click(getByRole('button',button));
    await waitFor(()=>expect(props.loadAll).toHaveBeenCalled());
    expect(writes).toHaveBeenCalledTimes(1);
    expect(JSON.parse(writes.mock.calls[0][1].body)).toEqual({
      signStatus:'Подписан',bothSignaturesVerified:true,verifiedScanUrl:doc.scanUrl});
  } finally {prompt.mockRestore(); global.fetch=prior;}
});

test('director submits only eligible KS-2 snapshots matching the period on this KS-3', async()=>{
  const prior=global.fetch;
  const writes=jest.fn().mockResolvedValue({ok:true,json:async()=>({ok:true})});
  global.fetch=(url,options)=>String(url).includes('/control-originals/')
    ? Promise.resolve({ok:true,json:async()=>[]}) : writes(url,options);
  const prompt=jest.spyOn(window,'confirm').mockReturnValueOnce(true);
  try {
    const form={id:54,companyId:3,projectId:17,projectName:'Лицей',side:'customer',docType:'Акт КС-3',
      number:'4',amount:300,scanUrl:'/tenant-files/54/content',signStatus:'На подписи',basisContractDocumentId:27};
    const act=(id,amount,changes={})=>{
      const scanUrl='/tenant-files/'+id+'/content';
      return {...form,id,number:id,docType:'Акт КС-2',amount,scanUrl,signStatus:'Подписан',partySnapshotHash:'hash-'+id,
        partySnapshot:{bothSignaturesVerified:true,frozenBy:{role:'директор'},source:{fileId:id,fileUrl:scanUrl}},...changes};
    };
    const props=buildProps({companyId:3,showDocForm:false,user:{role:'директор'},projectDocuments:[
      form,act(61,100.05),act(62,199.95),act(63,300,{basisContractDocumentId:28}),act(64,300,{companyId:9}),
      act(65,300,{partySnapshot:null}),act(66,300),act(67,300,{projectId:18}),
      {...form,id:55,signStatus:'Подписан',partySnapshot:{includedKs2:[{documentId:66,fileId:66,amount:'300.00'}]}}
    ]});
    const {getAllByRole,getByRole}=render(<ProjectDocumentsRegistryPanel {...props}/>);
    const inputs=getAllByRole('checkbox');
    expect(inputs).toHaveLength(2);
    const submit=getByRole('button',{name:'Подтвердить обе подписи и состав КС-3'});
    expect(submit).toBeDisabled();
    fireEvent.click(inputs[0]);
    expect(submit).toBeDisabled();
    fireEvent.click(inputs[1]);
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    await waitFor(()=>expect(props.loadAll).toHaveBeenCalled());
    const write=writes.mock.calls.find(([,options])=>options?.body);
    expect(JSON.parse(write[1].body)).toEqual({
      signStatus:'Подписан',bothSignaturesVerified:true,verifiedScanUrl:form.scanUrl,
      ks2Documents:[{documentId:61,partySnapshotHash:'hash-61'},{documentId:62,partySnapshotHash:'hash-62'}]});
  } finally {prompt.mockRestore();global.fetch=prior;}
});

test('record the current period in kopecks, including a decimal comma',async()=>{
  const prior=global.fetch;
  global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>({ok:true})});
  try {
    const doc={...buildProps().newProjectDoc,docType:'Акт КС-3',basisContractDocumentId:27,amount:'300,001'};
    const props=buildProps({newProjectDoc:doc});
    const {getByRole,getByLabelText,rerender}=render(<ProjectDocumentsRegistryPanel {...props}/>);
    await act(async()=>{fireEvent.click(getByRole('button',{name:/Сохранить/i}));});
    expect(global.fetch).not.toHaveBeenCalled();
    fireEvent.change(getByLabelText('Сумма за отчётный период, ₽'),{target:{value:'300,05'}});
    expect(props.setNewProjectDoc).toHaveBeenCalledWith({...doc,amount:'300,05'});
    rerender(<ProjectDocumentsRegistryPanel {...props} newProjectDoc={{...doc,amount:'300,05'}}/>);
    await act(async()=>{fireEvent.click(getByRole('button',{name:/Сохранить/i}));});
    await waitFor(()=>expect(props.loadAll).toHaveBeenCalled());
    expect(JSON.parse(global.fetch.mock.calls[0][1].body).amount).toBe('300.05');
  } finally {global.fetch=prior;}
});

test.each(['прораб','технадзор','стройконтроль'])('technical register for %s hides financial details, including earlier data', role => {
  const doc={id:54,companyId:3,projectId:17,projectName:'Лицей',side:'customer',docType:'Акт КС-3',number:'91',
    scanUrl:'/tenant-files/54/content',signStatus:'Подписан',amount:123.45,partySnapshot:{includedKs2:[{amount:123.45}]}};
  const props=buildProps({user:{role},companyId:3,projectDocuments:[doc]});
  const {container, queryByText, getByText} = render(<ProjectDocumentsRegistryPanel {...props}/>);
  expect(getByText(/КС-3 № 91/)).toBeInTheDocument();
  expect(container.textContent).not.toContain('₽');
  const direct=container.querySelector('a[href="/tenant-files/54/content"]');
  if (role!=='стройконтроль') expect(direct).toBeInTheDocument();
  if (role==='стройконтроль') {
    expect(direct).toBeNull();
    expect(getByText('Оригиналы документов')).toBeInTheDocument();
    expect(queryByText('Добавить документ')).toBeNull();
    expect(container.querySelector('input[type=file]')).toBeNull();
  }
});

test('site control can read a technical draft without file or deletion actions', () => {
  const doc={id:55,projectId:17,projectName:'Лицей',side:'customer',docType:'Схема',number:'42',signStatus:'Черновик'};
  const props=buildProps({user:{role:'стройконтроль'}, projectDocuments:[doc]});
  const {getByText, container} = render(<ProjectDocumentsRegistryPanel {...props}/>);
  expect(getByText(/Схема № 42/)).toBeInTheDocument();
  expect(container.querySelector('input,select')).toBeNull();
  expect(container.querySelector('button[aria-label="Удалить запись"]')).toBeNull();
  expect([...container.querySelectorAll('button')].every(button => ['Активные', 'Архив'].includes(button.textContent))).toBe(true);
});

jest.mock('../utils/actionDialogs', () => ({
  ...jest.requireActual('../utils/actionDialogs'),
  confirmAction: (...args) => globalThis.confirm(...args),
  askText: (...args) => globalThis.prompt(...args),
}));

test('return keeps the existing document and the originating employee, reason, due date and content version',async()=>{
  const originalFetch=global.fetch;
  global.fetch=jest.fn(async (_url,options)=>({ok:true,json:async()=>options?.method==='POST'?{id:21}:[]}));
  try {
    const doc={id:21,companyId:12,projectId:17,side:'customer',docType:'Письмо',number:'П-1',
      reviewStatus:'На согласовании',contentVersion:3,createdByUserId:9,signStatus:'Не подписан'};
    const props=buildProps({companyId:12,showDocForm:false,user:{id:7,role:'директор'},projectDocuments:[doc]});
    const focus={recordType:'document',id:21,projectId:17,companyId:12};
    const view=(rows, user=props.user)=><RecordFocus.Provider value={[focus,jest.fn()]}>
      <ProjectDocumentsRegistryPanel {...props} projectDocuments={rows} user={user}/>
    </RecordFocus.Provider>;
    const {container,getByRole,getByLabelText,getByText,queryByLabelText,queryByRole,rerender}=render(view([doc]));
    expect(document.activeElement).toBe(container.querySelector('#project-document-21'));
    fireEvent.click(getByRole('button',{name:'Вернуть'}));
    fireEvent.change(getByLabelText('Причина возврата'),{target:{value:'Уточнить объём'}});
    fireEvent.change(getByLabelText('Срок доработки'),{target:{value:'2026-12-30'}});
    await act(async()=>fireEvent.click(getByRole('button',{name:'Отправить возврат'})));
    await waitFor(()=>expect(props.loadAll).toHaveBeenCalledTimes(1));
    const writes=global.fetch.mock.calls.filter(([,options])=>options?.method==='POST');
    expect(writes).toHaveLength(1);
    expect(writes[0][0]).toMatch(/project-documents\/21\/review$/);
    expect(JSON.parse(writes[0][1].body)).toEqual({
      decision:'return',reason:'Уточнить объём',dueAt:'2026-12-30',assigneeId:9,contentVersion:3});
    rerender(view([{...doc,reviewStatus:'Возвращён',reviewReason:'Уточнить объём',reviewDueAt:'2026-12-30'}],{id:9,role:'прораб'}));
    expect(container.querySelectorAll('#project-document-21')).toHaveLength(1);
    expect(getByText(/Возврат: Уточнить объём · срок 30\.12\.2026/)).toBeInTheDocument();
    expect(getByRole('button',{name:'На согласование'})).toBeInTheDocument();
    expect(queryByRole('button',{name:'Согласовать'})).toBeNull();
    expect(queryByLabelText('Причина возврата')).toBeNull();
  } finally {
    global.fetch=originalFetch;
  }
});

test.each([
  ['2028-02-29', ' · срок 29.02.2028'],
  ['2027-02-29', ' · срок 2027-02-29'],
  ['по договорённости', ' · срок по договорённости'],
  ['', ''],
])('shows a calendar deadline without changing other stored values (%s)', (reviewDueAt, suffix) => {
  const doc = {id: 22, companyId: 12, projectId: 17, side: 'customer', docType: 'Письмо',
    reviewStatus: 'Возвращён', reviewReason: 'Уточнить дату', reviewDueAt};
  const props = buildProps({companyId: 12, showDocForm: false, user: {id: 7, role: 'директор'}, projectDocuments: [doc]});
  render(<ProjectDocumentsRegistryPanel {...props}/>);
  expect(screen.getByText('Возврат: Уточнить дату' + suffix)).toBeInTheDocument();
});

test('an already open return form does not remain actionable after a different revision or decision',()=>{
  const doc={id:22,companyId:12,projectId:17,side:'customer',docType:'Письмо',
    reviewStatus:'На согласовании',contentVersion:3,signStatus:'Не подписан'};
  const props=buildProps({companyId:12,showDocForm:false,user:{id:7,role:'директор'},projectDocuments:[doc]});
  const {getByRole,getByLabelText,queryByLabelText,queryByRole,rerender}=render(<ProjectDocumentsRegistryPanel {...props}/>);
  fireEvent.click(getByRole('button',{name:'Вернуть'}));
  fireEvent.change(getByLabelText('Причина возврата'),{target:{value:'Комментарий к ред. 3'}});
  rerender(<ProjectDocumentsRegistryPanel {...props} projectDocuments={[{...doc,contentVersion:4}]}/>);
  expect(queryByLabelText('Причина возврата')).toBeNull();
  fireEvent.click(getByRole('button',{name:'Вернуть'}));
  expect(getByLabelText('Причина возврата')).toHaveValue('');
  rerender(<ProjectDocumentsRegistryPanel {...props} projectDocuments={[{...doc,contentVersion:4,reviewStatus:'Согласован'}]}/>);
  expect(queryByRole('button',{name:'Отправить возврат'})).toBeNull();
});

test('approval sends the current revision and keeps the original record in the active registry',async()=>{
  const originalFetch=global.fetch;
  global.fetch=jest.fn(async (_url,options)=>({ok:true,json:async()=>options?.method==='POST'?{id:23}:[]}));
  try {
    const doc={id:23,companyId:12,projectId:17,side:'customer',docType:'Письмо',number:'П-2',
      reviewStatus:'На согласовании',contentVersion:4,createdByUserId:9,signStatus:'Не подписан'};
    const props=buildProps({companyId:12,showDocForm:false,user:{id:7,role:'зам_директора'},projectDocuments:[doc]});
    const {getByRole,queryByRole,getByText,container,rerender}=render(<ProjectDocumentsRegistryPanel {...props}/>);
    await act(async()=>fireEvent.click(getByRole('button',{name:'Согласовать'})));
    await waitFor(()=>expect(props.loadAll).toHaveBeenCalledTimes(1));
    const writes=global.fetch.mock.calls.filter(([,options])=>options?.method==='POST');
    expect(writes).toHaveLength(1);
    expect(writes[0][0]).toMatch(/project-documents\/23\/review$/);
    expect(JSON.parse(writes[0][1].body)).toEqual({decision:'approve',contentVersion:4});
    rerender(<ProjectDocumentsRegistryPanel {...props} projectDocuments={[{...doc,reviewStatus:'Согласован'}]}/>);
    expect(container.querySelectorAll('#project-document-23')).toHaveLength(1);
    expect(getByText('Согласован')).toBeInTheDocument();
    expect(queryByRole('button',{name:'Согласовать'})).toBeNull();
  } finally {
    global.fetch=originalFetch;
  }
});

test('history opens on demand on the existing document, shows stored decisions, and repeated opening is read-only', async () => {
  const original=global.fetch;
  const doc={id:11,companyId:4,projectId:17,side:'contractor',docType:'Акт',number:'1',
    signStatus:'Не подписан',contentVersion:3,reviewStatus:'Возвращён'};
  const response={available:true,companyId:4,projectId:17,documentId:11,events:[
    {id:2,contentVersion:3,actorId:7,actorRole:'директор',decision:'return',reason:'Уточнить объём',assigneeId:8,dueAt:'2026-12-30',createdAt:'2026-12-26T05:00:00+00:00'},
    {id:1,contentVersion:2,actorId:8,actorRole:'прораб',decision:'submit',reason:'',createdAt:'2026-12-25T05:00:00+00:00'}]};
  global.fetch=jest.fn(async()=>({ok:true,json:async()=>response}));
  try {
    const props=buildProps({showDocForm:false,companyId:4,companyContext:{mode:'company',selectedCompanyId:4,selectedCompany:{companyId:4,role:'прораб'}},user:{id:8,role:'прораб'},projectDocuments:[doc]});
    const {getByRole,findByText,queryByText,rerender}=render(<ProjectDocumentsRegistryPanel {...props}/>);
    expect(global.fetch).not.toHaveBeenCalled();
    fireEvent.click(getByRole('button',{name:'История согласования'}));
    expect(await findByText('Возвращено на доработку · ред. 3')).toBeInTheDocument();
    expect(await findByText('Направлено на согласование · ред. 2')).toBeInTheDocument();
    expect(await findByText('Ответственный: Вы')).toBeInTheDocument();
    expect(await findByText('Причина: Уточнить объём')).toBeInTheDocument();
    expect(await findByText('Срок: 30.12.2026')).toBeInTheDocument();
    fireEvent.click(getByRole('button',{name:'Скрыть историю'}));
    expect(queryByText('Возвращено на доработку · ред. 3')).toBeNull();
    fireEvent.click(getByRole('button',{name:'История согласования'}));
    expect(await findByText('Возвращено на доработку · ред. 3')).toBeInTheDocument();
    expect(global.fetch.mock.calls).toHaveLength(2);
    global.fetch.mock.calls.forEach(([url,options])=>{
      expect(url).toMatch(/\/project-documents\/11\/review-history$/);
      expect(options.method).toBeUndefined();
    });
    rerender(<ProjectDocumentsRegistryPanel {...props} user={{id:9,role:'прораб'}}/>);
    expect(queryByText('Возвращено на доработку · ред. 3')).toBeNull();
    rerender(<ProjectDocumentsRegistryPanel {...props} user={{id:8,role:'заказчик'}}/>);
    expect(queryByText('История согласования')).toBeNull();
  } finally { global.fetch=original; }
});

test('history reports unavailable and failed loads separately from a record with no decisions',async()=>{
  const original=global.fetch;
  const doc={id:11,companyId:4,projectId:17,side:'contractor',docType:'Акт',signStatus:'Не подписан'};
  const data={companyId:4,projectId:17,documentId:11,events:[]};
  global.fetch=jest.fn()
    .mockResolvedValueOnce({ok:true,json:async()=>({...data,available:false})})
    .mockResolvedValueOnce({ok:false})
    .mockResolvedValueOnce({ok:true,json:async()=>({...data,available:true})});
  try {
    const {getByRole,findByText}=render(<ProjectDocumentsRegistryPanel {...buildProps({
      showDocForm:false,companyId:4,companyContext:{mode:'company',selectedCompanyId:4,selectedCompany:{companyId:4,role:'прораб'}},user:{id:8,role:'прораб'},projectDocuments:[doc]})}/>);
    fireEvent.click(getByRole('button',{name:'История согласования'}));
    expect(await findByText('История пока недоступна.')).toBeInTheDocument();
    fireEvent.click(getByRole('button',{name:'Скрыть историю'}));
    fireEvent.click(getByRole('button',{name:'История согласования'}));
    expect(await findByText(/Не удалось загрузить историю/)).toBeInTheDocument();
    fireEvent.click(getByRole('button',{name:'Скрыть историю'}));
    fireEvent.click(getByRole('button',{name:'История согласования'}));
    expect(await findByText('Сохранённых решений пока нет.')).toBeInTheDocument();
  } finally {global.fetch=original;}
});

test.each([['директор',7,'Europe/Moscow','01.01.2027 00:09:33'],['прораб',8,'Asia/Yekaterinburg','01.01.2027 02:09:33']])(
  'история документа у роли %s показывает местное время и имена участников решения', async (role,id,zone,localTime) => {
    const doc={id:11,companyId:4,projectId:17,side:'contractor',docType:'Акт',number:'1',
      docDate:'2026-12-31',signStatus:'Не подписан',contentVersion:3,reviewStatus:'Возвращён'};
    const response={available:true,companyId:4,projectId:17,documentId:11,events:[
      {id:3,actorId:7,actorName:'Тест Директор',actorRole:'директор',decision:'return',contentVersion:3,
        createdAt:'2026-12-31T21:09:33.025698+00:00',assigneeId:8,dueAt:'2027-01-05'},
      {id:2,actorId:8,actorName:'Тест Прораб',actorRole:'прораб',decision:'submit',contentVersion:3},
      {id:1,actorId:9,actorName:null,actorRole:'сметчик',decision:'submit',contentVersion:1}]};
    const original=global.fetch;
    const historyPath = '/project-documents/11/review-history';
    const settlementPath = '/projects/17/customer-settlement';
    const clientsPath = '/clients';
    global.fetch=jest.fn(async url=>({
      ok:true, json:async()=>String(url).endsWith(settlementPath) ? {companyId:4,projectId:17} : response,
    }));
    try {
      const props=buildProps({showDocForm:false,companyId:4,user:{id,role},projectDocuments:[doc],
        companyContext:{mode:'company',selectedCompanyId:4,selectedCompany:{companyId:4,role}}});
      render(<CompanyTimeZone.Provider value={zone}><ProjectDocumentsRegistryPanel {...props}/></CompanyTimeZone.Provider>);
      const details = screen.getByRole('group', {name:'Сведения о документе'});
      expect(details).toHaveTextContent('Акт № 1');
      expect(details).toHaveTextContent('31.12.2026 · Возвращён');
      expect(details).toHaveStyle({flexBasis:'24rem', flexGrow:'1', overflowWrap:'anywhere'});
      fireEvent.click(screen.getByRole('button',{name:'История согласования'}));
      const history=await screen.findByRole('region',{name:'История согласования'});
      await waitFor(()=>expect(history).toHaveTextContent(localTime));
      expect(history).toHaveTextContent((id===7?'Вы':'Тест Директор')+' · директор · '+localTime);
      expect(history).toHaveTextContent('Ответственный: '+(id===8?'Вы':'Тест Прораб'));
      expect(history).toHaveTextContent('Сотрудник № 9');
      expect(history).toHaveTextContent('Срок: 05.01.2027');
      expect(history).not.toHaveTextContent('025698');
      const calls = global.fetch.mock.calls;
      const reads = path => calls.filter(([url]) => String(url).endsWith(path));
      expect(reads(historyPath)).toHaveLength(1);
      expect(reads(settlementPath)).toHaveLength(role === 'директор' ? 1 : 0);
      expect(reads(clientsPath)).toHaveLength(role === 'директор' ? 1 : 0);
      expect(calls).toHaveLength(role === 'директор' ? 3 : 1);
      expect(calls.every(([, options]) => (options?.method || 'GET') === 'GET')).toBe(true);
    } finally {global.fetch=original;}
  }
);
