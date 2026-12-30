import {roundKopecks} from '../../utils/formatMoney';
import {estimateUnitScaleInfo} from '../../utils/estimateUtils';

export const columnLabels = ['Раздел','Код','Наименование','Единица','Количество','Цена','Сумма','Тип'];
const headers = [/^раздел/, /^(код|обоснование|шифр)/, /^(наименование|название|работа|позиция)/,
  /^(ед\b|единиц|ед\.|ед$)/, /^(колич|кол-во|объ[её]м)/, /^(цена|стоимость за единицу)/, /^(сумма|всего|итого|общая стоимость)/, /^тип/];

export function initialMapping(rows) {
  for (let i=0; i<Math.min(rows.length,20); i++) {
    const columns = headers.map(pattern=>rows[i].findIndex(label=>pattern.test(label.toLowerCase())));
    if (columns[2]>=0 && columns[4]>=0) return {columns, start:i+2};
  }
  // Unlabelled PDF tables need an explicit choice. Show all candidate columns.
  return {columns:headers.map(()=>-1),start:1};
}

function decimal(cell) {
  if (!/^-?(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:[.,]\d+)?(?:[eE][+-]?\d+)?$/.test(cell)) return null;
  const value = Number(cell.replace(/\s/g,'').replace(',','.'));
  return Number.isFinite(value) ? value : null;
}

export function mappedEstimate({rows, source}, {columns, start}) {
  const assigned = columns.filter(i=>i>=0);
  if (new Set(assigned).size !== assigned.length) throw new Error('Для каждого поля нужна отдельная колонка.');
  if ([2,3,4].some(i=>columns[i]<0)) throw new Error('Выберите наименование, единицу и количество.');
  if (!Number.isInteger(start) || start<1 || start>rows.length) throw new Error('Проверьте номер первой позиции.');
  const items=[], skipped=[], unpriced=[], conflicts=[];
  rows.slice(start-1).forEach((row,index)=>{
    const sourceRow=start+index;
    const [section,sourceCode,name,rawUnit,volume,rate,amount,kind] = columns.map(i=>row[i]||'');
    const rawQuantity=decimal(volume), price=decimal(rate), explicit=decimal(amount);
    const {factor,unit}=estimateUnitScaleInfo(rawUnit);
    const quantity=rawQuantity*factor;
    const product=(price || 0)*rawQuantity;
    const total=explicit ?? roundKopecks(product);
    if (!name || /^(итого|всего|ндс)(?:\s|:|$)/i.test(name) || !unit || !rawQuantity ||
        !Number.isFinite(quantity) || !Number.isFinite(product) || !Number.isFinite(total) || (rate && price===null) || (amount && explicit===null)) {
      skipped.push(sourceRow);
      return;
    }
    if (!total) unpriced.push(sourceRow);
    if (explicit!==null && price!==null && roundKopecks(product)!==roundKopecks(explicit)) conflicts.push(sourceRow);
    const type = /^(материал|material)/i.test(kind) ? 'material' : /^(работ|work)/i.test(kind) ? 'work' : '';
    items.push({section:section||'Смета',sourceCode,name,unit,quantity,rawQuantity,rawUnit,unitFactor:factor,
      type,total,lineTotal:total,sourceRow,importKind:source});
  });
  if (!items.length) throw new Error('Нет позиций с названием, единицей и ненулевым объёмом. Сверьте колонки.');
  const warnings = ['Сверьте с оригиналом объёмы, типы, цены, индексы и НДС.'];
  if (skipped.length) warnings.push('Пропущены строки (итоги или некорректные поля) '+skipped.join(', ')+'.');
  if (unpriced.length) warnings.push('Нулевая стоимость в строках '+unpriced.join(', ')+'.');
  if (conflicts.length) warnings.push('Цена × объём расходится с суммой. Использована сумма в строках '+conflicts.join(', ')+'.');
  return {items,count:items.length,meta:{requiresReview:true,warning:warnings.join(' ')}};
}

export function companyHeaders(companyId) {
  return companyId ? {'X-Company-Mode':'company', 'X-Company-Id':String(companyId)} : {};
}

export async function readEstimateFile(API,companyId,file,mode) {
  if (file.size>15*1024*1024) throw new Error('Разделите файл на части до 15 МБ.');
  const body=new FormData();
  body.append('file',file);
  const response=await fetch(API+'/parse-smeta?preview='+mode,{method:'POST',body,headers:companyHeaders(companyId)});
  const data=await response.json();
  if (!response.ok || data.error || !(mode==='source' ? data.text?.trim() : data.rows?.length)) {
    throw new Error(data.error || data.detail || 'Не удалось прочитать файл.');
  }
  return data;
}
