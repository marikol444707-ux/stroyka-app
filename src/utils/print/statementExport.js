// Read text only, from the sanitized preview. No external URLs, HTML or
// formula strings are evaluated by either exporter.
function documentBlocks(html) {
  const doc=new DOMParser().parseFromString(html,'text/html');
  const root=doc.querySelector('section.brigade-export,section.signed-statement,section.local-estimate-draft');
  if (root?.classList.contains('brigade-export')) {
    root.querySelectorAll('.contract-work-scroll').forEach(box=>box.replaceWith(...box.childNodes));
    root.querySelectorAll('br,.sig').forEach(node=>node.before('\n'));
    root.querySelectorAll('td table').forEach(table=>{
      table.replaceWith(Array.from(table.rows,tr=>Array.from(tr.cells,cell=>cell.textContent).join('  ')).join('\n'));
    });
  }
  if (!root) throw new Error('Откройте подготовленный документ');
  const localEstimate = root.classList.contains('local-estimate-draft');
  const blocks = Array.from(root.children,element=>{
    if (element.tagName!=='TABLE') return {text:element.textContent,heading:element.tagName.startsWith('H')};
    return {rows:Array.from(element.rows,tr=>Array.from(tr.cells).flatMap(cell=>[
      cell.textContent,...Array(Math.min(cell.colSpan,8)-1).fill('')
    ])),
      ...(localEstimate ? {spans:Array.from(element.rows,tr=>Array.from(tr.cells).flatMap(cell=>[
        Math.min(cell.colSpan,8),...Array(Math.min(cell.colSpan,8)-1).fill(0)
      ]))} : {}),
      header:!!element.querySelector('th')};
  });
  return {blocks, localEstimate};
}

export function statementWorkbook(XLSX, html) {
  const rows=[], merges=[], money=[];
  const {blocks, localEstimate}=documentBlocks(html);
  const wide=blocks.some(block=>block.rows?.[0]?.length===8);
  const ksForm=wide || blocks.some(block=>block.rows?.[0]?.[3]==='С начала работ, руб.');
  for (const block of blocks) {
    if (!block.rows) {
      merges.push({s:{r:rows.length,c:0},e:{r:rows.length,c:wide?7:5}});
      rows.push([block.text]);
      continue;
    }
    for (const [sourceIndex,source] of block.rows.entries()) {
      const row=[...source];
      if (localEstimate) block.spans[sourceIndex].forEach((span,c)=>{
        if (span>1) merges.push({s:{r:rows.length,c},e:{r:rows.length,c:c+span-1}});
      });
      if(row.length===2 && ksForm) {
        const last=wide?7:5;
        merges.push({s:{r:rows.length,c:0},e:{r:rows.length,c:last-1}});
        row.splice(1,0,...Array(last-1).fill(''));
      }
      const values=row.map((cell,c)=>{
        const currency = (localEstimate ? row.length===8 && c>=5 : (c===row.length-1 || (row.length===8 && c===6) || (row.length===6 && c>=3))) && /^-?[\d ]+,\d{2} ₽$/.test(cell);
        if (currency) money.push({r:rows.length,c});
        if (currency || (c===(localEstimate?4:row.length===8?5:3) && (localEstimate ? /^-?\d[\d\s]*(,\d+)?$/ : /^\d[\d\s]*(,\d+)?$/).test(cell))) {
          return Number(cell.replace(/[\s₽]/g,'').replace(',','.'));
        }
        return cell;
      });
      rows.push(values);
    }
  }
  const sheet=XLSX.utils.aoa_to_sheet(rows);
  for (const cell of money) sheet[XLSX.utils.encode_cell(cell)].z='#,##0.00';
  sheet['!merges']=merges;
  sheet['!cols']=(localEstimate?[8,22,50,12,16,23,23,23]:wide?[12,23,48,25,14,18,21,23]:[32,52,24,21,21,21]).map(wch=>({wch}));
  const workbook=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook,sheet,'Документ');
  return workbook;
}

export function statementPdf(html) {
  const {blocks, localEstimate}=documentBlocks(html);
  const wide=blocks.some(block=>block.rows?.[0]?.length===8);
  const content = blocks.map(block=>{
    if (!block.rows) return {text:block.text,bold:block.heading,fontSize:block.heading?13:10,
      color:block.heading?'#153865':'#172332',margin:[0,block.heading?10:3,0,3]};
    return {table:{
      headerRows:block.header?1:0,
      widths:localEstimate && block.rows[0].length===8?[29,72,'*',35,50,80,80,90]:block.rows[0].length===8?[29,62,'*',86,42,67,86,99]:
        block.rows[0].length===6?[36,'*',54,78,78,78]:['*',110],
      body:block.rows.map((row,i)=>row.map((text,c)=>({
        text,...(localEstimate && block.spans[i][c]>1 ? {colSpan:block.spans[i][c]} : {}),
        bold:(i===0 && block.header) || Boolean(localEstimate && block.spans[i][c]>1),alignment:c>=row.length-2 && c>0?'right':'left',
        fillColor:i===0 && block.header?'#e2ecf5':null,
      }))),
    },layout:'lightHorizontalLines',margin:[0,4,0,4]};
  });
  return {pageSize:'A4',pageOrientation:wide?'landscape':'portrait',pageMargins:[32,32,32,44],defaultStyle:{fontSize:9},content,
    footer:(page,total)=>({text:page+' / '+total,alignment:'right',margin:[0,12,32,0]})};
}

export async function statementFile(html, format) {
  if (format==='xlsx') {
    const XLSX=await import('xlsx');
    return new Blob([XLSX.write(statementWorkbook(XLSX, html), {type:'array',bookType:'xlsx',compression:true})],
      {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  }
  const [pdf,fonts]=await Promise.all([import('pdfmake/build/pdfmake'),import('pdfmake/build/vfs_fonts')]);
  const printer=pdf.default || pdf;
  printer.addVirtualFileSystem(fonts.default || fonts);
  return new Promise(resolve=>printer.createPdf(statementPdf(html)).getBlob(resolve));
}
