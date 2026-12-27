import { buildM15DocContent } from './printDocumentBuilders';

const issue = {
  documentKind:'materialIssueM15',
  company:{companyId:3,fullName:'ООО Компания на дату выдачи',inn:'2611008712',legalAddress:'Старый адрес'},
  project:{id:17,name:'Лицей'},
  sender:{userId:5,name:'Петров П.П.',role:'прораб'},
  intendedReceiver:{userId:8,name:'Иванов И.И.',role:'мастер'},
  document:{transferId:41,date:'2026-10-01',fromLocation:'Лицей',workPackage:'Отделка',notes:'По заявке'},
  material:{name:'Краска',quantity:'5',unit:'кг'},
  source:{invoiceId:11,invoiceNumber:'77'},
};

test('M-15 prints frozen issue and receipt parties instead of current company profile', () => {
  const html=buildM15DocContent({id:41,signed:true,issuePartySnapshot:issue,
    receiptPartySnapshot:{receiver:{userId:8,name:'Иванов И.И.',role:'мастер'}},
    materialName:'Подменённый материал',quantity:999},
  {companyRequisites:{fullName:'Новое имя компании',inn:'0000000000'}});
  expect(html).toContain('ООО Компания на дату выдачи');
  expect(html).toContain('2611008712');
  expect(html).toContain('Петров П.П.');
  expect(html).toContain('Иванов И.И.');
  expect(html).toContain('Краска');
  expect(html).not.toContain('Новое имя компании');
  expect(html).not.toContain('Подменённый материал');
});

test('legacy signed M-15 does not impersonate current company requisites', () => {
  const html=buildM15DocContent({id:7,signed:true,toPerson:'Мастер'},
    {companyRequisites:{fullName:'Сегодняшняя компания'}});
  expect(html).toContain('Историческая запись');
  expect(html).toContain('Реквизиты не зафиксированы');
  expect(html).not.toContain('Сегодняшняя компания');
});

test('внутренняя выдача использует М-11, подписанта берёт только из подтверждения', () => {
  const internal = {...issue,documentKind:'materialIssueM11',company:{...issue.company,okpo:'01234567'},
    document:{...issue.document,notes:'<Грунт>'}};
  const transfer={id:41,companyId:3,projectId:17,toUserId:8,issuePartySnapshot:internal,
    issuePartySnapshotHash:'saved',materialName:'Замена',quantity:1234};
  const html=buildM15DocContent(transfer);
  expect(html).toContain('ТРЕБОВАНИЕ-НАКЛАДНАЯ № 41');
  for (const text of ['М-11','0315006','01234567','Петров П.П.','Иванов И.И.','Краска','Затребовано','Отпущено','&lt;Грунт&gt;']) {
    expect(html).toContain(text);
  }
  expect(html).not.toMatch(/М-15|на сторону|Замена|1234<|<Грунт>/);
  expect(html.match(/Иванов И.И./g)).toHaveLength(1);
  const receipt={companyId:3,projectId:17,transferId:41,issueSnapshotHash:'saved',
    receiver:{userId:8,name:'ФИО при приёмке',role:'мастер'}};
  expect(buildM15DocContent({...transfer,signed:true,receiptPartySnapshot:receipt})).toContain('ФИО при приёмке');
  for(const changed of [{companyId:9},{projectId:19},{id:17},{toUserId:99},
    {receiptPartySnapshot:{...receipt,issueSnapshotHash:'wrong'}}]){
    expect(buildM15DocContent({...transfer,...changed})).toContain('не совпадают');
  }
});

test('исходная М-15 не меняется по роли или данным редактируемой формы',()=>{
  const html=buildM15DocContent({id:41,issuePartySnapshot:issue,issueForm:'M11',toPersonRole:'мастер'});
  expect(html).toContain('на отпуск материалов на сторону');
  expect(html).not.toContain('М-11');
});
