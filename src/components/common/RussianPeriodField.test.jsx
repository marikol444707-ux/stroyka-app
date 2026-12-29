import React,{useState} from 'react';
import {render,screen,fireEvent} from '@testing-library/react';
import RussianPeriodField,{parseRussianPeriod,isDocumentDate} from './RussianPeriodField';

test.each([
 ['29.02.2024','date','2024-02-29'],['29.02.2026','date',null],['31.04.2026','date',null],
 ['29022024','date','2024-02-29'],['2026-12-29','date','2026-12-29'],
 ['12.2026','month','2026-12'],['122026','month','2026-12'],['2026-12','month','2026-12'],
 ['13.2026','month',null],['00.2026','month',null],['01.0000','month',null],['12.20','month',null],['','date','']
])('parses %s (%s)',(input,kind,expected)=>expect(parseRussianPeriod(input,kind)).toBe(expected));

function Harness({kind='date',initial='2026-12-29',onApply=()=>{}}) {
 const [value,setValue]=useState(initial);
 return <><RussianPeriodField kind={kind} label="Период" value={value} onChange={v=>{setValue(v);onApply(v);}}/><output aria-label="ISO">{value}</output></>;
}
test('visible date is Russian, invalid partial input preserves the last applied ISO value, clear removes filter',()=>{
 const onApply=jest.fn();
 render(<Harness onApply={onApply}/>);
 const field=screen.getByLabelText('Период');
 expect(field).toHaveValue('29.12.2026');
 fireEvent.change(field,{target:{value:'31.02.2026'}});
 expect(onApply).not.toHaveBeenCalled();
 expect(screen.getByText(/Применённый период: 29.12.2026/)).toBeInTheDocument();
 fireEvent.change(field,{target:{value:'01012027'}});
 expect(field).toHaveValue('01.01.2027');
 expect(onApply).toHaveBeenLastCalledWith('2027-01-01');
 fireEvent.change(field,{target:{value:''}});
 expect(onApply).toHaveBeenLastCalledWith('');
});
test('month edits preserve YYYY-MM values without relying on browser locale',()=>{
 const onApply=jest.fn();
 render(<Harness kind="month" initial="2026-12" onApply={onApply}/>);
 const field=screen.getByLabelText('Период');
 expect(field).toHaveValue('12.2026');
 fireEvent.change(field,{target:{value:''}});
 expect(onApply).not.toHaveBeenCalled();
 expect(screen.getByText(/Применённый период: 12.2026/)).toBeInTheDocument();
 fireEvent.change(field,{target:{value:'01.2027'}});
 expect(onApply).toHaveBeenLastCalledWith('2027-01');
});
test('native calendar choice is synchronised when available',()=>{
 const saved=HTMLInputElement.prototype.showPicker;
 HTMLInputElement.prototype.showPicker=jest.fn();
 try {
  const onApply=jest.fn();
  const {container}=render(<Harness onApply={onApply}/>);
  fireEvent.click(screen.getByRole('button',{name:'Период — календарь'}));
  expect(HTMLInputElement.prototype.showPicker).toHaveBeenCalledTimes(1);
  fireEvent.change(container.querySelector('input[type=date]'),{target:{value:'2027-01-05'}});
  expect(onApply).toHaveBeenLastCalledWith('2027-01-05');
  expect(screen.getByLabelText('Период')).toHaveValue('05.01.2027');
 } finally { if(saved) HTMLInputElement.prototype.showPicker=saved; else delete HTMLInputElement.prototype.showPicker; }
});


test('document date accepts only a complete canonical and real ISO day',()=>{
 expect(isDocumentDate('2028-02-29')).toBe(true);
 for (const invalid of ['',null,'29.02.2028','2026-02-29','2026-12-29T00:00:00Z','2026-1-2',' 2026-12-29']) expect(isDocumentDate(invalid)).toBe(false);
});
