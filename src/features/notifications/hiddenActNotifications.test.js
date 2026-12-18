import {hiddenActNotifications} from './hiddenActNotifications';
import {createNotificationActions} from './notificationActions';
import {markNotificationsRead} from '../../utils/notificationUtils';

const user = {id: 7, role: 'главный_инженер', companyId: 4};
const project = {id: 17, companyId: 4, name: 'Школа'};
const context = {selectedCompanyId: 4, mode: 'company', selectedCompany: {companyId: 4, role: user.role}};
const act = {id: 6, projectName: 'Школа', actNumber: 'А-6', workName: 'Монтаж',
  internalReview: {version: '6.1.hash', nextRole: user.role, companyId: 4, projectId: 17}};
const alerts = (changes = {}, ctx = context, projects = [project]) => hiddenActNotifications(
  [{...act, internalReview: {...act.internalReview, ...changes}}], projects, user, ctx);

test('review reaches the bell only at the assigned stage, read receipts do not hide a new revision', () => {
  const bell = reviewAlerts => createNotificationActions({user, reviewAlerts, notifications: []});
  const actions = bell(alerts());
  const rows = actions.myNotifications([]);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({projectId: 17, hiddenActId: 6, recipientUserId: 7, read: false});
  expect(actions.getNotifPage(rows[0].type)).toBe('projects');
  const saved = markNotificationsRead([], rows);
  expect(saved).toEqual([{id: rows[0].id, eventRead: true, read: true}]);
  expect(actions.myNotifications(saved)[0].read).toBe(true);
  expect(bell(alerts({version: '6.3.hash'})).myNotifications(saved)[0].read).toBe(false);
  expect(bell(alerts({nextRole: 'директор'})).myNotifications(saved)).toEqual([]);
  expect(alerts({complete: true})).toEqual([]);
});

test('a returned act gives the foreman its reason without sending it to the engineer', () => {
  const review = {nextRole: 'прораб', reason: 'Указать город'};
  const reviewAlerts = alerts(review, {...context, selectedCompany: {companyId: 4, role: 'прораб'}});
  const inbox = createNotificationActions({user: {...user, role: 'прораб'}, reviewAlerts});
  expect(inbox.myNotifications([])[0].text).toMatch(/Вернули АОСР.*А-6.*Указать город/);
  expect(alerts(review)).toEqual([]);
});

test('same name does not grant access to another company or project', () => {
  expect(alerts({companyId: 5})).toEqual([]);
  expect(alerts({projectId: 18})).toEqual([]);
  expect(alerts({}, context, [{...project, companyId: 5}])).toEqual([]);
  expect(alerts({}, context, [{...project, archived: true}])).toEqual([]);
  expect(alerts({}, {...context, mode: 'all_companies'})).toEqual([]);
  expect(alerts({}, {...context, selectedCompany: {...context.selectedCompany, readOnly: true}})).toEqual([]);
  expect(hiddenActNotifications([act], [project], {...user, supportDataSession: true}, context)).toEqual([]);
});
