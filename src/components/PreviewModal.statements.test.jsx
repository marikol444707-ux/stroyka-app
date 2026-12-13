import {render,screen} from '@testing-library/react';
import PreviewModal from './PreviewModal';
import {signedStatement} from '../utils/print/signedStatements';
const content = signedStatement('КС-3',{companyId:2,id:3,name:'Корпус'}, {
  interimActs:[{id:1,companyId:2,project:'Корпус',status:'Подписан',totalAmount:400.63}],
});
test('statement preview offers real PDF and XLSX downloads, ordinary preview does not',()=>{
  const view=render(<PreviewModal title="КС-3" content={content}/>);
  for (const extension of ['PDF','XLSX']) expect(screen.getByRole('button',{name:'Скачать '+extension})).toBeEnabled();
  view.rerender(<PreviewModal title="Другой документ" content="<p>Текст</p>"/>);
  expect(screen.queryByRole('button',{name:/Скачать/})).toBeNull();
});
