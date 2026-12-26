import React from 'react';
import {render,screen} from '@testing-library/react';
import * as XLSX from 'xlsx';
import { estimateItemTotal } from './estimateUtils';
import { exportWorkbook } from './exportUtils';
import {roomDimensions,getRoomNetWall} from './roomMeasurementUtils';
import {estimateMeasurementComparisonSummaryFor} from './estimateMeasurementComparisonUtils';
import EstimateMeasurementComparisonPanel from '../components/EstimateMeasurementComparisonPanel';

test('manual decimal comma and invalid signs',()=>{
  expect(estimateItemTotal({type:'work',quantity:'2,5',priceWork:'333,33'})).toBe(833.33);
  expect(estimateItemTotal({type:'work',quantity:-1,priceWork:-1})).toBe(0);
});
test('real XLSX keeps zeroes, quantities, kopecks and literal names',()=>{
 const book=exportWorkbook(XLSX,[{'Название':'=A1','Количество':2.5,'Сумма':2.5*333.33,'Цена':0}]);
 const data=XLSX.read(XLSX.write(book,{bookType:'xlsx',type:'array'}),{type:'array',cellNF:true});
 const sheet=data.Sheets[data.SheetNames[0]];
 expect(sheet.A2).toMatchObject({t:'s',v:'=A1'});
 expect(sheet.B2.v).toBe(2.5);
 expect(sheet.C2).toMatchObject({t:'n',v:833.33,z:'0.00'});
 expect(sheet.D2.v).toBe(0);
});
test('room areas subtract openings once',()=>{
 const room=roomDimensions({id:1,length:4,width:5,height:'2,7'});
 expect(room).toMatchObject({floorArea:20,ceilingArea:20,perimeter:18,wallArea:48.6});
 expect(getRoomNetWall(room,[],[{room_id:1,width:1,height:2}])).toEqual(46.6);
});
test('active summary is distinguished from absent estimate',()=>{
 const summary=estimateMeasurementComparisonSummaryFor({id:1},{activeEstimates:[{id:2,status:'Активная',sectionsLoaded:false,sections:[]}]});
 render(<EstimateMeasurementComparisonPanel summary={summary}/>);
 expect(screen.queryByText(/Нет активной сметы/)).toBeNull();
 expect(screen.getByText(/загрузить строки/i)).toBeInTheDocument();
});

test('decimal input accepts a comma and rejects pasted negatives',()=>{
 const {EstimateNumber}=require('../components/EstimateSectionsEditor');
 const {fireEvent}=require('@testing-library/react');
 const update=jest.fn();
 render(<EstimateNumber value="" positive onChange={update} onBlur={jest.fn()}/>);
 const field=screen.getByRole('textbox');
 fireEvent.change(field,{target:{value:'2,5'}});
 fireEvent.change(field,{target:{value:'-1'}});
 expect(update.mock.calls).toEqual([['2.5']]);
});

test('estimate quantity hides binary float tails in Russian format',()=>{
 const {EstimateNumber}=require('../components/EstimateSectionsEditor');
 render(<EstimateNumber value={358.40000000000003} formatDisplay onChange={jest.fn()} onBlur={jest.fn()}/>);
 expect(screen.getByRole('textbox')).toHaveValue('358,4');
});
