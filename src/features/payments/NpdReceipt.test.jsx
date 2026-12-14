import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import NpdReceipt from './NpdReceipt';

test('receipt is tied to selected company, uploads only an owned file reference',async()=>{
 const upload=jest.fn(async()=>'/tenant-files/58/content'),save=jest.fn();
 render(<NpdReceipt companyId={3} upload={upload} onChange={save} value={{number:'QA-9',date:'2026-01-01'}}/>);
 fireEvent.change(screen.getByLabelText('Файл чека'),{target:{files:[new File(['x'],'sample.pdf')]}});
 await waitFor(()=>expect(save).toHaveBeenCalledWith({number:'QA-9',date:'2026-01-01',fileId:58}));
 expect(upload.mock.calls[0][1]).toMatchObject({context:'npd',companyId:3});
});

test('receipt download uses selected company, handles stale access without a public link',async()=>{
 const Download=require('./ReceiptDownload').default;
 const old=global.fetch;
 global.fetch=jest.fn(async()=>({ok:false,status:403}));
 try {
   render(<Download companyId={3} receipt={{fileId:58}}/>);
   fireEvent.click(screen.getByRole('button',{name:'Скачать чек'}));
   expect(await screen.findByText('Не удалось скачать чек')).toBeInTheDocument();
   expect(global.fetch).toHaveBeenCalledWith(expect.stringMatching(/\/tenant-files\/58\/content$/),
     {headers:{'X-Company-Id':'3','X-Company-Mode':'company'}});
   expect(screen.queryByRole('link')).toBeNull();
 } finally {global.fetch=old;}
});
