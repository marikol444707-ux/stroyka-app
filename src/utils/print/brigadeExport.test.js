import * as XLSX from 'xlsx';
import {buildPerformerContractHtml} from '../contractTemplates';
import {buildBrigadeActDocContent} from './contractorActDocumentBuilders';
import {statementWorkbook, statementPdf} from './statementExport';

const contract={id:1,projectName:'Зал',brigadeName:'Исполнитель',totalAmount:123};
const items=[{contractId:1,name:'Штукатурка',quantity:2,doneQuantity:1,priceBrigade:61.50,unit:'м2'}];
test.each([
  [buildPerformerContractHtml({company:'Строитель',performer:{name:'Бригада'},contract,items}),'123,00'],
  [buildBrigadeActDocContent(contract,{allBrigadeItems:items}),'61,50'],
])('exports work and total from the preview %#',(content,total)=>{
  const html='<section class="brigade-export">'+content+'</section>';
  const pdf=statementPdf(html);
  const table=pdf.content.find(block=>block.table?.widths.length===6).table;
  expect(table.body.every(row=>row.length===6)).toBe(true);
  expect(table.body[1][1].text).toBe('Штукатурка');
  expect(table.body.at(-1)[5].text).toContain(total);
  const file=statementWorkbook(XLSX,html);
  const rows=XLSX.utils.sheet_to_json(file.Sheets['Документ'],{header:1});
  expect(rows.some(row=>row[1]==='Штукатурка')).toBe(true);
  const value=rows.find(row=>String(row[0]).includes('ИТОГО'))[5];
  if (typeof value==='number') expect(value).toBe(Number(total.replace(',','.')));
  else expect(value).toContain(total);
});
