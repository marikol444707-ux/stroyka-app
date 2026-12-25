import React from 'react';
import { render, screen } from '@testing-library/react';
import { buildAppShellProps } from './buildAppShellProps';
import WorkAssignmentModal from '../work-assignment/WorkAssignmentModal';

describe('buildAppShellProps work assignment modal', () => {
  test('forwards the selected company context to backoffice pages', () => {
    const companyContext = {
      mode: 'company',
      selectedCompanyId: 4,
      selectedCompany: { companyId: 4, role: 'бухгалтер' },
    };
    const props = buildAppShellProps({ companyContext, ui: {} });

    expect(props.appBackofficePagesProps.state.companyContext).toBe(companyContext);
    expect(props.appWorkflowModalsProps.state.companyContext).toBe(companyContext);
  });

  test('forwards the selected company context to secondary pages', () => {
    const companyContext = {
      mode: 'company',
      selectedCompanyId: 1,
      selectedCompany: { companyId: 1, role: 'директор' },
    };
    const props = buildAppShellProps({ companyContext, ui: {} });

    expect(props.appSecondaryPagesProps.state.companyContext).toBe(companyContext);
  });

  test('passes the selected estimate from app state to the modal', () => {
    const user={id:9,role:'директор'};
    const companyContext={mode:'company',selectedCompanyId:4};
    const selectedEstimate = {
      id: 25,
      name: 'Электрика',
      projectName: 'Объект',
      sections: [],
    };
    const brigadeContracts = [{id: 70, brigadeName: 'Бригада'}];
    const brigadeContractItems = [{id: 701, contractId: 70}];

    const props = buildAppShellProps({
      user,companyContext,
      API: '/api',
      appMainState: {
        selectedEstimate,
        brigadeContracts,
        allBrigadeItems: brigadeContractItems,
        staff: [],
        users: [],
      },
      estimateWorkflowState: {
        showWorkAssignment: true,
        setShowWorkAssignment: jest.fn(),
      },
      ui: {},
    });

    expect(props.workAssignmentProps.show).toBe(true);
    expect(props.workAssignmentProps.user.id).toBe(user.id);
    expect(props.workAssignmentProps.companyContext).toBe(companyContext);
    expect(props.workAssignmentProps.selectedEstimate).toBe(selectedEstimate);
    expect(props.workAssignmentProps.brigadeContracts).toBe(brigadeContracts);
    expect(props.workAssignmentProps.brigadeContractItems).toBe(brigadeContractItems);
  });

  test('renders the work assignment modal for the selected estimate', () => {
    const props = buildAppShellProps({
      API: '/api',
      appMainState: {
        selectedEstimate: {
          id: 25,
          name: 'Электрика',
          projectName: 'Объект',
          sections: [],
        },
        staff: [],
        users: [],
      },
      estimateWorkflowState: {
        showWorkAssignment: true,
        setShowWorkAssignment: jest.fn(),
      },
      ui: { C: {} },
    });

    render(<WorkAssignmentModal {...props.workAssignmentProps} />);

    expect(screen.getByText('Назначить работы исполнителю')).toBeInTheDocument();
  });
});

test('all shell navigation surfaces receive the selected company context', () => {
  const companyContext = { selectedCompany:{role:'бухгалтер'} };
  const props=buildAppShellProps({companyContext,user:{role:'директор'},ui:{}});
  expect(props.headerProps.companyContext).toBe(companyContext);
  expect(props.sidebarProps.companyContext).toBe(companyContext);
  expect(props.overlayProps.companyContext).toBe(companyContext);
});
