import {render,screen} from '@testing-library/react';
import {auditActionLabel} from '../utils/auditActionLabels';
import {portfolioTotals} from '../utils/projectEconomyUtils';
import {buildSupplementaryAgreementDocContent,buildSupervisorMonthlyReportDocContent} from '../utils/print/regulatoryDocumentBuilders';
import Board from './CrmStageBoard';

test.each(['combine','confirm_prorab','access_enabled','unknown_code'])('translated %s',code=>{
 expect(auditActionLabel(code)).toMatch(/[А-Я]/);
});
test('profit uses performed work once without adding cash or acts',()=>{
 const project={id:1,estimateSummary:{source:'confirmed',done:122911.93,percent:5},signedActSummary:{total:0},received:1000};
 expect(portfolioTotals([project],[],()=>({works:400.63})).profit).toBe(122511.30);
});
test('rejected client cannot be converted',()=>{
 render(<Board C={{}} crmStages={['Отказ']} leads={[{id:2,stage:'Отказ',name:'Тест'}]} createProjectFromLead={()=>{}}/>);
 expect(screen.queryByText('В объект')).toBeNull();
});
test('invalid historic agreement cannot be printed',()=>{
 const html=buildSupplementaryAgreementDocContent({status:'Утверждено',price:0,total:0,agreementNumber:2});
 expect(html).toMatch(/укажите цену/i);
 expect(html).not.toContain('ДОПОЛНИТЕЛЬНОЕ СОГЛАШЕНИЕ');
});
test('report explains prescription period',()=>{
 expect(buildSupervisorMonthlyReportDocContent({name:'Тест'},'2026-12-01','2026-12-15',{})).toMatch(/со сроком исполнения за период/);
});
test('customer quantities do not expose binary tails',()=>{
 const {formatQuantity}=require('../utils/formatMoney');
 expect(formatQuantity(7.000000000000001)).toBe('7');
 expect(formatQuantity(0.000001)).toBe('0,000001');
});
test('measurement comparison hides money for restricted role',()=>{
 const Panel=require('./EstimateMeasurementComparisonPanel').default;
 render(<Panel showPrices={false} summary={{overSum:500}}/>);
 expect(screen.queryByText(/₽/)).toBeNull();
});
