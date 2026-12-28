import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import ImagePreviewModal from './ImagePreviewModal';
import PreviewModal from './PreviewModal';

test('Escape closes the top preview',()=>{
 const onClose=jest.fn();
 render(<ImagePreviewModal src="/sample" onClose={onClose}/>);
 fireEvent.keyDown(window,{key:'Escape'});
 expect(onClose).toHaveBeenCalledTimes(1);
});
test('requisites warning appears before printing a draft',()=>{
 const onPrint=jest.fn();
 render(<PreviewModal content="<h2>Документ</h2>" title="Договор" companyRequisites={{}} onPrint={onPrint}/>);
 expect(screen.getByText(/Заполните реквизиты/)).toBeInTheDocument();
 expect(onPrint).not.toHaveBeenCalled();
});

test.each([360,390])('assistant close button is labelled and works at %i',width=>{
 const Drawer=require('./AiAssistantDrawer').default;
 const before=window.innerWidth;
 const close=jest.fn();
 try {
   window.innerWidth=width;
   render(<Drawer showAiAssistant C={{}} setShowAiAssistant={close} aiChat={[]} aiMessage=""/>);
   fireEvent.click(screen.getByRole('button',{name:'Закрыть ИИ-помощника'}));
   expect(close).toHaveBeenCalledWith(false);
 } finally {window.innerWidth=before;}
});

test('снимок складской формы не зависит от загруженности текущих реквизитов',()=>{
 render(<PreviewModal title="М-11" content='<section class="document-owned-requisites">Зафиксированная компания</section>'
   companyRequisites={{}}/>);
 expect(screen.queryByText(/Заполните реквизиты/)).not.toBeInTheDocument();
});

test('при пустом кэше реквизитов проверяется актуальная выбранная компания',async()=>{
 const fetch=jest.spyOn(global,'fetch').mockResolvedValue({ok:true,json:async()=>({companyId:5,fullName:'Компания',inn:'1234567890'})});
 try {
   render(<PreviewModal title="Договор" content="<h2>Документ</h2>" companyRequisites={{}}
     companyContext={{mode:'company',selectedCompanyId:5}}/>);
   expect(screen.queryByText(/Заполните реквизиты/)).not.toBeInTheDocument();
   await waitFor(()=>expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/company-requisites'),
     expect.objectContaining({headers:{'X-Company-Mode':'company','X-Company-Id':'5'}})));
   expect(screen.queryByText(/Заполните реквизиты/)).not.toBeInTheDocument();
 } finally {fetch.mockRestore();}
});

test('подтверждённое отсутствие реквизитов по-прежнему вызывает предупреждение',async()=>{
 const fetch=jest.spyOn(global,'fetch').mockResolvedValue({ok:true,json:async()=>({companyId:5})});
 try {
   render(<PreviewModal title="Договор" content="<h2>Документ</h2>" companyRequisites={{}}
     companyContext={{mode:'company',selectedCompanyId:5}}/>);
   expect(await screen.findByText(/Заполните реквизиты/)).toBeInTheDocument();
 } finally {fetch.mockRestore();}
});
