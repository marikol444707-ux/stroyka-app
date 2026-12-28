import React from 'react';
import {render,screen,fireEvent,waitFor} from '@testing-library/react';
import SignedKsOriginalsPanel from './SignedKsOriginalsPanel';
import {signedKsOriginals} from './signedKsOriginals';
import {PREVIEW_INVALIDATED} from '../../hooks/usePreviewInvalidation';

jest.mock('../../api',()=>({API:'/api'}));

const project={id:7,companyId:2,name:'Учебный объект'};
const digest='a'.repeat(64);
function doc(kind='КС-2',id=11) {
  const fileId=id+100,fileUrl='/tenant-files/'+fileId+'/content',docType='Акт '+kind;
  return {id,companyId:2,projectId:7,side:'customer',docType,signStatus:'Подписан',
    scanUrl:fileUrl,amount:7440,basisContractDocumentId:8,customerClientId:9,partySnapshotHash:digest,
    partySnapshot:{documentKind:'customerWorkAct',bothSignaturesVerified:true,
      frozenBy:{role:'директор',userId:1},executor:{companyId:2},project:{id:7},customer:{clientId:9},
      document:{id,documentType:docType,number:'Т-'+id,date:'2026-12-28',amount:'7440.00'},
      contractBasis:{documentId:8,number:'Д-8',partySnapshotHash:digest},source:{fileId,fileUrl},
      includedKs2:kind==='КС-3'?[{documentId:11,amount:'7440.00'}]:undefined}};
}
const props={companyId:2,project,kind:'КС-2',card:{},button:{},fileSrc:url=>'/api'+url,onClose:jest.fn()};
let oldFetch;
beforeEach(()=>{oldFetch=global.fetch;});
afterEach(()=>{global.fetch=oldFetch;});

test('both already issued forms remain available independent of free KS-2 or performer acts',()=>{
  const rows=[doc(),doc('КС-3',12)];
  expect(signedKsOriginals(2,project,'КС-2',rows).rows.map(r=>r.id)).toEqual([11]);
  expect(signedKsOriginals(2,project,'КС-3',rows).rows.map(r=>r.id)).toEqual([12]);
});

test('only exact company, project and verified original; legacy signed rows stay unresolved',()=>{
  const valid=doc(),wrongFile={...doc('КС-2',12),scanUrl:'https://example.test/x.pdf'};
  const noSnapshot={...doc('КС-2',13),partySnapshot:null};
  const foreign={...doc('КС-2',14),companyId:3};
  const otherProject={...doc('КС-2',15),projectId:8};
  const unsigned={...doc('КС-2',16),signStatus:'Не подписан'};
  const performer={...doc('КС-2',17),side:'contractor'};
  expect(signedKsOriginals(2,project,'КС-2',[valid,wrongFile,noSnapshot,foreign,otherProject,unsigned,performer]))
    .toMatchObject({rows:[{id:11,fileUrl:'/tenant-files/111/content'}],unresolved:2});
  expect(signedKsOriginals(2,project,'КС-2',[valid,valid])).toEqual({rows:[],unresolved:2});
  expect(()=>signedKsOriginals(3,project,'КС-2',[valid])).toThrow('scope');
});

test('same document and file identity must match snapshot, archived originals stay printable',()=>{
  const valid={...doc(),archivedAt:'2026-12-28'};
  const wrongAmount={...doc('КС-2',12),amount:7000};
  const wrongContract={...doc('КС-2',13),basisContractDocumentId:99};
  const wrongCustomer={...doc('КС-2',14),customerClientId:99};
  expect(signedKsOriginals(2,project,'КС-2',[valid,wrongAmount,wrongContract,wrongCustomer]))
    .toMatchObject({rows:[{id:11,archived:true}],unresolved:3});
});

test('panel uses protected original and selected-company request, not draft calculation',async()=>{
  global.fetch=jest.fn(async()=>({ok:true,json:async()=>[doc('КС-3',12),doc(),{...doc('КС-3',13),partySnapshot:null}]}));
  render(<SignedKsOriginalsPanel {...props} kind="КС-3"/>);
  const link=await screen.findByRole('link',{name:'Открыть оригинал КС-3 № Т-12'});
  expect(link).toHaveAttribute('href','/api/tenant-files/112/content');
  expect(screen.queryByRole('link',{name:/Т-11|Т-13/})).not.toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('без проверенного оригинала: 1');
  expect(fetch).toHaveBeenCalledWith('/api/project-documents?'+new URLSearchParams({project_name:project.name}),
    expect.objectContaining({headers:{'X-Company-Mode':'company','X-Company-Id':'2'},cache:'no-store'}));
});

test('scope invalidation and unmount abort pending data and never display old originals',async()=>{
  let finish;
  global.fetch=jest.fn(()=>new Promise(resolve=>{finish=resolve;}));
  const view=render(<SignedKsOriginalsPanel {...props}/>);
  const signal=fetch.mock.calls[0][1].signal;
  fireEvent(window,new Event(PREVIEW_INVALIDATED));
  expect(signal.aborted).toBe(true);
  finish({ok:true,json:async()=>[doc()]});
  await waitFor(()=>expect(screen.getByRole('alert')).toBeInTheDocument());
  expect(screen.queryByRole('link')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Обновить список'}));
  const second=fetch.mock.calls[1][1].signal;
  view.unmount();
  expect(second.aborted).toBe(true);
});
