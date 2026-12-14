import {fireEvent,render,screen} from '@testing-library/react';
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
