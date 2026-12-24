import {
  canActivateEstimateForContext,
  canManageEstimateForContext,
  canSeeEstimateContractMoney,
  canSeeEstimateInternalMoney,
  estimateRoleForContext,
} from './estimateAccess';

describe('estimate company access', () => {
  it('uses the role from the selected company for a multi-company account', () => {
    const user = { role: 'client_account_owner' };
    const companyContext = {
      mode: 'company',
      selectedCompany: { companyId: 1, role: 'директор' },
    };

    expect(estimateRoleForContext(user, companyContext)).toBe('директор');
    expect(canManageEstimateForContext(user, companyContext)).toBe(true);
  });

  it('does not inherit leadership from another company', () => {
    const user = { role: 'директор' };
    const companyContext = {
      mode: 'company',
      selectedCompany: { companyId: 2, role: 'сметчик' },
    };

    expect(estimateRoleForContext(user, companyContext)).toBe('сметчик');
    expect(canManageEstimateForContext(user, companyContext)).toBe(false);
  });

  it('keeps mutation controls hidden in all-companies mode', () => {
    expect(canManageEstimateForContext(
      { role: 'директор' },
      { mode: 'all_companies', selectedCompany: null },
    )).toBe(false);
  });

  it('falls back to the authenticated role before company context loads', () => {
    expect(estimateRoleForContext({ role: 'зам_директора' }, null)).toBe('зам_директора');
    expect(canManageEstimateForContext({ role: 'зам_директора' }, null)).toBe(true);
  });

  it('lets an estimator activate an estimate without leadership controls', () => {
    const user = { role: 'сметчик' };
    expect(canActivateEstimateForContext(user, null)).toBe(true);
    expect(canManageEstimateForContext(user, null)).toBe(false);
  });

  it('keeps activation inside the selected company', () => {
    const user = { role: 'директор' };
    const companyContext = {
      mode: 'company',
      selectedCompany: { companyId: 2, role: 'сметчик' },
    };
    expect(canActivateEstimateForContext(user, companyContext)).toBe(true);
    expect(canActivateEstimateForContext(user, { mode: 'all_companies' })).toBe(false);
    expect(canActivateEstimateForContext({ role: 'прораб' }, null)).toBe(false);
  });

  it('hides contractual and internal money from operational roles', () => {
    for (const role of ['прораб', 'снабженец', 'кладовщик', 'мастер', 'бригадир', 'субподрядчик', 'технадзор', 'стройконтроль']) {
      expect(canSeeEstimateContractMoney(role)).toBe(false);
      expect(canSeeEstimateInternalMoney(role)).toBe(false);
    }
  });

  it('lets estimate authors see contractual and internal indicators separately', () => {
    for (const role of ['директор', 'зам_директора', 'сметчик']) {
      expect(canSeeEstimateContractMoney(role)).toBe(true);
      expect(canSeeEstimateInternalMoney(role)).toBe(true);
    }
    expect(canSeeEstimateContractMoney('заказчик')).toBe(true);
    expect(canSeeEstimateInternalMoney('заказчик')).toBe(false);
    expect(canSeeEstimateContractMoney('главный_инженер')).toBe(true);
    expect(canSeeEstimateInternalMoney('главный_инженер')).toBe(false);
    expect(canSeeEstimateContractMoney('бухгалтер')).toBe(true);
    expect(canSeeEstimateInternalMoney('бухгалтер')).toBe(false);
  });
});
