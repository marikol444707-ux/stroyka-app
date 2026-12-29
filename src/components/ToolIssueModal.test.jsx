import React from 'react';
import {render,screen,fireEvent,waitFor} from '@testing-library/react';
import ToolIssueModal from './ToolIssueModal';
const props={showIssueToolModal:{id:5,name:'Дрель'},setShowIssueToolModal:jest.fn(),C:{text:'#111'},card:{},inp:{},btnO:{},btnG:{},issueToolData:{masterName:'',project:'',issueType:'Временно'},setIssueToolData:jest.fn(),masterProfiles:[],projects:[],issueTool:jest.fn()};
test('empty master list explains the missing profiles and does not submit',()=>{
 render(<ToolIssueModal {...props}/>);
 expect(screen.getByRole('dialog')).toBeInTheDocument();
 expect(screen.getByLabelText('Мастер')).toBeInTheDocument();
 expect(screen.getByRole('status')).toHaveTextContent('Нет доступных профилей мастеров');
 expect(screen.getByRole('button',{name:'Выдать'})).toBeDisabled();
});
test('a selected existing profile preserves the legacy submit action',async()=>{
 const issueTool=jest.fn();
 render(<ToolIssueModal {...props} issueTool={issueTool} masterProfiles={[{id:7,fullName:'Мастер'}]} issueToolData={{...props.issueToolData,masterName:'Мастер'}}/>);
 fireEvent.click(screen.getByRole('button',{name:'Выдать'}));
 await waitFor(()=>expect(issueTool).toHaveBeenCalledWith(props.showIssueToolModal));
});
